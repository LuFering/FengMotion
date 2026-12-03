package com.fengmotion.server.fx.service.preview;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import jakarta.annotation.PreDestroy;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.ProcessOutput;
import com.fengmotion.server.fx.service.preview.FxPreviewRuntime.Scene;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * 特效卡片预览视频的后台渲染：一个常驻渲染进程，一次只渲染一条。
 *
 * <p><strong>两条队列</strong>：悬停 / 详情页单条请求进 urgent，排在最前；批量进 batch。
 * 暂停只停批量（当前这条渲染完就停），用户悬停的照样渲染。不抢占正在渲染的那条：
 * 中途换场景要重开页面，省不了时间。</p>
 *
 * <p><strong>资源</strong>：单并发、进程降优先级，实测峰值约 1.8GB；队列空闲 2 分钟后退出渲染进程把内存还回去。
 * 3 分钟没有任何进度视为卡住，杀掉进程，这一条记失败，下一条换新进程。</p>
 *
 * <p><strong>不重复渲染</strong>：视频按指纹存（见 {@link FxPreviewStore}），指纹一致直接跳过。
 * 源码改了以后旧视频照常可播，状态为 stale，批量「渲染未生成」会把它们一起补上。</p>
 *
 * <p>队列只在内存里：服务重启后已完成的视频都在，没做完的需要重新点批量或再次悬停。</p>
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class FxPreviewRenderJobs {
    static final int URGENT_LIMIT = 8;
    private static final long IDLE_EXIT_MS = 120_000;
    private static final long STALL_MS = 180_000;
    private static final long ITEM_LIMIT_MS = 600_000;
    /** 首次可能要下载浏览器（本机实测约 165 秒），打包约 7 秒。 */
    private static final long READY_LIMIT_MS = 600_000;
    private static final long CATALOG_TTL_MS = 30_000;

    private final FxPreviewRuntime runtime;
    private final FxPreviewStore store;
    private final ObjectMapper json;

    private final Deque<String> urgent = new ArrayDeque<>();
    private final Deque<String> batch = new ArrayDeque<>();
    private final Map<String, String> failures = new HashMap<>();
    private Map<String, Scene> catalog = Map.of();
    private long catalogAt;
    private String catalogError;
    private Current current;
    private boolean paused;
    private int batchTotal;
    private int batchDone;
    private int batchFailed;
    private boolean closed;
    private long sequence;
    private Thread dispatcher;
    private volatile Worker worker;
    private volatile String workerState = "stopped";

    /* ── 对外接口 ─────────────────────────────────────────── */

    public record Item(String project, String path, String state, String file, Integer percent, Integer position, String error) { }
    public record Batch(boolean active, boolean paused, int total, int done, int failed, int remaining) { }
    public record Snapshot(boolean available, String unavailableReason, String worker, Batch batch,
                           Item current, int queued, int total, long cachedCount, long cachedBytes, List<Item> items) { }

    public synchronized Snapshot snapshot() {
        refreshCatalog(false);
        Map<String, Integer> positions = positions();
        List<Item> items = new ArrayList<>();
        Item currentItem = null;
        for (Scene scene : catalog.values()) {
            Item item = item(scene, positions);
            if (item == null) continue;
            items.add(item);
            if ("rendering".equals(item.state())) currentItem = item;
        }
        long[] usage = store.usage();
        int remaining = batch.size() + (current != null && current.batch ? 1 : 0);
        return new Snapshot(catalogError == null, catalogError, workerState,
                new Batch(remaining > 0, paused, batchTotal, batchDone, batchFailed, remaining),
                currentItem, urgent.size() + batch.size(), catalog.size(), usage[0], usage[1], items);
    }

    /** 悬停或详情页「生成预览」：排到最前。已有当前版本时什么都不做。 */
    public synchronized Item request(String project, String path) {
        Scene scene = scene(project, path);
        if (!ready(scene) && (current == null || !current.scene.key().equals(scene.key()))) {
            urgent.remove(scene.key());
            batch.remove(scene.key());
            urgent.addFirst(scene.key());
            while (urgent.size() > URGENT_LIMIT) urgent.pollLast();
            failures.remove(scene.key());
            wake();
        }
        return item(scene, positions());
    }

    /** 批量：refs 为空时渲染全部未生成 / 待更新的；失败过的也重试。 */
    public synchronized Batch startBatch(List<Scene> refs) {
        refreshCatalog(true);
        List<Scene> targets = refs == null || refs.isEmpty() ? List.copyOf(catalog.values())
                : refs.stream().map(ref -> catalog.get(ref.key())).filter(java.util.Objects::nonNull).toList();
        boolean idle = batch.isEmpty() && (current == null || !current.batch);
        if (idle) { batchTotal = 0; batchDone = 0; batchFailed = 0; }
        for (Scene scene : targets) {
            String key = scene.key();
            if (ready(scene) || batch.contains(key) || urgent.contains(key)) continue;
            if (current != null && current.scene.key().equals(key)) continue;
            failures.remove(key);
            batch.addLast(key);
            batchTotal++;
        }
        paused = false;
        wake();
        return snapshot().batch();
    }

    public synchronized Batch pause() { paused = true; return snapshot().batch(); }

    public synchronized Batch resume() { paused = false; wake(); return snapshot().batch(); }

    /** 取消批量：清空批量队列；正在渲染的若是批量那条，立即中止。悬停请求不受影响。 */
    public synchronized Batch cancelBatch() {
        batch.clear();
        paused = false;
        if (current != null && current.batch) current.cancelRequested = true;
        batchTotal = 0; batchDone = 0; batchFailed = 0;
        notifyAll();
        return snapshot().batch();
    }

    /** 只在用户点「清除全部缓存」时调用：先停掉所有渲染再删文件。 */
    public synchronized int clearCache() throws IOException {
        urgent.clear();
        batch.clear();
        failures.clear();
        paused = false;
        batchTotal = 0; batchDone = 0; batchFailed = 0;
        if (current != null) current.cancelRequested = true;
        notifyAll();
        return store.clear();
    }

    @PreDestroy
    public void close() {
        Thread thread;
        synchronized (this) {
            closed = true;
            if (current != null) current.cancelRequested = true;
            thread = dispatcher;
            notifyAll();
        }
        stopWorker();
        if (thread != null) {
            thread.interrupt();
            try { thread.join(5000); } catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
        }
    }

    /* ── 状态 ─────────────────────────────────────────────── */

    private Scene scene(String project, String path) {
        if (project == null || project.isBlank() || path == null || path.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "缺少 project 或 path");
        }
        String key = FxPreviewStore.key(project, path);
        refreshCatalog(false);
        if (!catalog.containsKey(key)) refreshCatalog(true);
        if (catalogError != null) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "fx_preview_unavailable", catalogError);
        Scene scene = catalog.get(key);
        if (scene == null) throw new ApiException(HttpStatus.NOT_FOUND, "fx_preview_unsupported", "这条特效没有可渲染的原始源码");
        return scene;
    }

    private void refreshCatalog(boolean force) {
        long now = System.currentTimeMillis();
        if (!force && catalogAt > 0 && now - catalogAt < CATALOG_TTL_MS) return;
        catalogAt = now;
        try {
            Map<String, Scene> next = new LinkedHashMap<>();
            for (Scene scene : runtime.list()) next.put(scene.key(), scene);
            catalog = next;
            catalogError = null;
        } catch (ApiException failure) {
            catalogError = failure.getMessage();
            log.warn("预览场景清单不可用：{}", failure.getMessage());
        }
    }

    private boolean ready(Scene scene) {
        return store.find(scene.key()).map(entry -> entry.fingerprint().equals(scene.fingerprint())).orElse(false);
    }

    private Map<String, Integer> positions() {
        Map<String, Integer> positions = new HashMap<>();
        int position = current != null ? 1 : 0;
        for (String key : urgent) positions.putIfAbsent(key, ++position);
        for (String key : batch) positions.putIfAbsent(key, ++position);
        return positions;
    }

    /** 没生成过、也不在队列里的场景返回 null（前端按「未生成」处理），响应只带有状态的条目。 */
    private Item item(Scene scene, Map<String, Integer> positions) {
        String file = store.find(scene.key()).map(FxPreviewStore.Entry::file).orElse(null);
        if (current != null && current.scene.key().equals(scene.key())) {
            return new Item(scene.project(), scene.path(), "rendering", file, current.percent, 0, null);
        }
        Integer position = positions.get(scene.key());
        if (position != null) return new Item(scene.project(), scene.path(), "queued", file, null, position, null);
        if (ready(scene)) return new Item(scene.project(), scene.path(), "ready", file, null, null, null);
        String error = failures.get(scene.key());
        if (error != null) return new Item(scene.project(), scene.path(), "failed", file, null, null, error);
        if (file != null) return new Item(scene.project(), scene.path(), "stale", file, null, null, null);
        return null;
    }

    /* ── 调度线程 ─────────────────────────────────────────── */

    private static final class Current {
        final Scene scene;
        final boolean batch;
        final long startedAt = System.currentTimeMillis();
        volatile long lastSignal = startedAt;
        volatile Integer percent = 0;
        volatile boolean cancelRequested;
        boolean cancelSent;
        Current(Scene scene, boolean batch) { this.scene = scene; this.batch = batch; }
    }

    private void wake() {
        if (closed) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "fx_preview_unavailable", "服务正在关闭");
        if (dispatcher == null || !dispatcher.isAlive()) {
            dispatcher = new Thread(this::loop, "fx-preview-dispatcher");
            dispatcher.setDaemon(true);
            dispatcher.setPriority(Thread.MIN_PRIORITY);
            dispatcher.start();
        }
        notifyAll();
    }

    private void loop() {
        try {
            while (true) {
                Current job = awaitJob();
                if (job == null) {
                    synchronized (this) { if (closed) return; }
                    stopWorker();
                    continue;
                }
                run(job);
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (RuntimeException unexpected) {
            log.error("预览调度线程异常退出", unexpected);
        } finally {
            stopWorker();
            synchronized (this) { current = null; if (dispatcher == Thread.currentThread()) dispatcher = null; }
        }
    }

    /** 等下一条；渲染进程在跑且空闲满 2 分钟时返回 null，让调用方退出进程。 */
    private synchronized Current awaitJob() throws InterruptedException {
        long deadline = System.currentTimeMillis() + IDLE_EXIT_MS;
        while (!closed) {
            Current job = take();
            if (job != null) return current = job;
            long left = deadline - System.currentTimeMillis();
            if (worker == null) wait();
            else if (left <= 0) return null;
            else wait(left);
        }
        return null;
    }

    private Current take() {
        List<Deque<String>> queues = paused ? List.of(urgent) : List.of(urgent, batch);
        for (Deque<String> queue : queues) {
            boolean fromBatch = queue == batch;
            while (!queue.isEmpty()) {
                Scene scene = catalog.get(queue.pollFirst());
                if (scene == null) { if (fromBatch) batchFailed++; continue; }
                if (ready(scene)) { if (fromBatch) batchDone++; continue; }
                return new Current(scene, fromBatch);
            }
        }
        return null;
    }

    private void run(Current job) {
        String error = null;
        boolean cancelled = false;
        try {
            Worker active = ensureWorker(job);
            if (active == null) { cancelled = true; return; }
            String id = job.scene.key() + "-" + (++sequence);
            Path out = store.target(job.scene.key(), job.scene.fingerprint());
            ObjectNode command = json.createObjectNode().put("cmd", "render").put("id", id)
                    .put("project", job.scene.project()).put("path", job.scene.path()).put("out", out.toString());
            active.send(command);
            while (true) {
                if (job.cancelRequested && !job.cancelSent) {
                    active.send(json.createObjectNode().put("cmd", "cancel").put("id", id));
                    job.cancelSent = true;
                }
                JsonNode event = active.events.poll(1, TimeUnit.SECONDS);
                long now = System.currentTimeMillis();
                if (event == null) {
                    if (now - job.lastSignal > STALL_MS || now - job.startedAt > ITEM_LIMIT_MS) {
                        stopWorker();
                        error = "渲染超时：超过 " + (STALL_MS / 60_000) + " 分钟没有进度，已重启渲染进程";
                        return;
                    }
                    continue;
                }
                if ("eof".equals(event.path("type").asText())) {
                    stopWorker();
                    if (job.cancelRequested) { cancelled = true; return; }
                    error = "渲染进程意外退出：" + active.logTail();
                    return;
                }
                if (!id.equals(event.path("id").asText())) continue;
                job.lastSignal = now;
                if ("progress".equals(event.path("type").asText())) {
                    job.percent = Math.max(0, Math.min(99, event.path("percent").asInt()));
                    continue;
                }
                if (!"done".equals(event.path("type").asText())) continue;
                if (!event.path("ok").asBoolean(false)) {
                    if (job.cancelRequested || event.path("cancelled").asBoolean(false)) { cancelled = true; return; }
                    error = ProcessOutput.redact(event.path("error").asText("渲染失败"));
                    return;
                }
                if (job.cancelRequested) { Files.deleteIfExists(out); cancelled = true; return; }
                store(job, event, out);
                return;
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            cancelled = true;
        } catch (IOException | RuntimeException failure) {
            error = ProcessOutput.redact(String.valueOf(failure.getMessage()));
            log.warn("预览渲染失败 {}：{}", job.scene.path(), error);
        } finally {
            synchronized (this) {
                current = null;
                if (error != null) failures.put(job.scene.key(), error);
                if (job.batch && !cancelled) { if (error == null) batchDone++; else batchFailed++; }
                notifyAll();
            }
        }
    }

    /** 渲染进程按启动时的源码打包；期间源码改过时回报的指纹与清单不同，按实际指纹落盘并换新进程。 */
    private void store(Current job, JsonNode event, Path out) throws IOException {
        String fingerprint = event.path("fingerprint").asText();
        Path file = out;
        if (fingerprint.matches("[a-f0-9]{64}") && !fingerprint.equals(job.scene.fingerprint())) {
            file = store.target(job.scene.key(), fingerprint);
            Files.move(out, file, StandardCopyOption.REPLACE_EXISTING);
            stopWorker();
        } else fingerprint = job.scene.fingerprint();
        store.put(job.scene.key(), job.scene.project(), job.scene.path(), fingerprint, file,
                event.path("frames").asInt(), event.path("width").asInt(), event.path("height").asInt());
    }

    /* ── 渲染进程 ─────────────────────────────────────────── */

    /** 返回 null 表示等待启动期间这一条被取消了。 */
    private Worker ensureWorker(Current job) throws IOException, InterruptedException {
        Worker existing = worker;
        if (existing != null && existing.process.isAlive()) return existing;
        stopWorker();
        workerState = "starting";
        Worker started = new Worker(runtime.startWorker(store.root().resolve("worker.log")), store.root().resolve("worker.log"));
        synchronized (this) {
            if (closed) {
                ProcessOutput.terminate(started.process);
                return null;
            }
            worker = started;
        }
        long deadline = System.currentTimeMillis() + READY_LIMIT_MS;
        while (System.currentTimeMillis() < deadline) {
            if (job.cancelRequested) return null;
            JsonNode event = started.events.poll(1, TimeUnit.SECONDS);
            if (event == null) continue;
            String type = event.path("type").asText();
            if ("ready".equals(type)) {
                workerState = "ready";
                log.info("预览渲染进程就绪：{} 条场景，打包 {}，浏览器 {}，{} ms", event.path("scenes").asInt(),
                        event.path("bundle").asText(), event.path("browser").asText(), event.path("ms").asLong());
                return started;
            }
            if ("fatal".equals(type) || "eof".equals(type)) {
                String reason = "fatal".equals(type) ? event.path("error").asText() : started.logTail();
                stopWorker();
                throw new IOException("渲染进程启动失败：" + ProcessOutput.redact(reason));
            }
        }
        stopWorker();
        throw new IOException("渲染进程启动超时（" + READY_LIMIT_MS / 60_000 + " 分钟）");
    }

    private void stopWorker() {
        Worker stopping = worker;
        worker = null;
        workerState = "stopped";
        if (stopping == null) return;
        try {
            stopping.send(json.createObjectNode().put("cmd", "quit"));
            stopping.process.getOutputStream().close();
            stopping.process.waitFor(5, TimeUnit.SECONDS);
        } catch (IOException ignored) {
            /* 管道已断 */
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } finally {
            ProcessOutput.terminate(stopping.process);
        }
    }

    private final class Worker {
        final Process process;
        final Path log;
        final BufferedWriter stdin;
        final LinkedBlockingQueue<JsonNode> events = new LinkedBlockingQueue<>();

        Worker(Process process, Path log) {
            this.process = process;
            this.log = log;
            this.stdin = new BufferedWriter(new OutputStreamWriter(process.getOutputStream(), StandardCharsets.UTF_8));
            Thread reader = new Thread(this::read, "fx-preview-worker-out");
            reader.setDaemon(true);
            reader.start();
        }

        private void read() {
            try (BufferedReader lines = new BufferedReader(new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
                for (String line; (line = lines.readLine()) != null; ) {
                    try { events.add(json.readTree(line)); }
                    catch (IOException malformed) { FxPreviewRenderJobs.log.debug("忽略非 JSON 输出：{}", line); }
                }
            } catch (IOException ignored) {
                /* 进程已退出 */
            } finally {
                events.add(json.createObjectNode().put("type", "eof"));
            }
        }

        synchronized void send(JsonNode command) throws IOException {
            stdin.write(command.toString());
            stdin.newLine();
            stdin.flush();
        }

        String logTail() {
            try { return ProcessOutput.tail(log, 1200).trim(); } catch (IOException missing) { return ""; }
        }
    }
}
