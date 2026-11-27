package com.fengmotion.server.fx.service.preview;

import java.io.IOException;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;
import jakarta.annotation.PreDestroy;
import org.springframework.stereotype.Service;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fengmotion.server.fx.store.FxTechniqueRepository;
import lombok.extern.slf4j.Slf4j;

/**
 * 导入的 TSX 只出静帧，不出视频（默认不主动渲染）：导入接口返回后在后台出，出好后写回条目封面。
 *
 * <p>为什么不在导入请求里同步出：前端导入请求默认 15 秒超时，实测 5 条静帧（含打包）约 14 秒。
 * 单线程、队列有上限；依赖不全的条目由脚本判定并跳过，原因存在 {@code stills/notes.json}（重启后仍在），
 * 经响应的 {@code previewNote} 字段带给前端，卡片如实显示「暂无预览」和原因。</p>
 *
 * <p>静帧存 {@code <data-dir>/fx-previews/stills/<条目 id 哈希>-<源码哈希前 12 位>.jpg}，
 * 封面地址写成 {@code /fx-techniques/previews/stills/<文件名>}，前端按 API base 解析。</p>
 */
@Service
@Slf4j
public class FxImportStills {
    static final Pattern FILE = Pattern.compile("[a-f0-9]{20}-[a-f0-9]{12}\\.jpg");
    public static final String URL_PREFIX = "/fx-techniques/previews/stills/";

    private final FxPreviewRuntime runtime;
    private final FxTechniqueRepository techniques;
    private final ObjectMapper json;
    private final Path root;
    private final Path notes;
    /** 最近一次的失败原因（条目 id → 原因）；落在 notes.json，启动时读回 */
    private final Map<String, String> skipped = new ConcurrentHashMap<>();
    /** 单条原因上限，防止脚本把整段堆栈写进来 */
    static final int MAX_REASON = 300;
    private final ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 30, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(8), runnable -> {
                Thread thread = new Thread(runnable, "fx-import-stills");
                thread.setDaemon(true);
                thread.setPriority(Thread.MIN_PRIORITY);
                return thread;
            }, new ThreadPoolExecutor.AbortPolicy());

    public FxImportStills(FxPreviewRuntime runtime, FxTechniqueRepository techniques, ObjectMapper json, FxPreviewStore store) {
        this.runtime = runtime;
        this.techniques = techniques;
        this.json = json;
        this.root = store.root().resolve("stills");
        this.notes = root.resolve("notes.json");
        loadNotes();
    }

    /** 一条要出静帧的导入组件：条目 id、组件名（按名取导出）、落盘的源码文件。 */
    public record Item(String techniqueId, String componentName, Path source) { }

    /** 排进后台；队列满时只记日志（卡片保持「暂无预览」，下次导入同一条会再排）。 */
    public void submit(List<Item> items) {
        if (items == null || items.isEmpty()) return;
        List<Item> copy = List.copyOf(items);
        try { executor.execute(() -> run(copy)); }
        catch (RejectedExecutionException full) {
            log.warn("静帧队列已满，{} 条导入组件暂不出静帧", copy.size());
            for (Item item : copy) skipped.put(item.techniqueId(), "静帧队列已满，重新导入这一条即可再出");
            saveNotes();
        }
    }

    public Optional<String> skippedReason(String techniqueId) { return Optional.ofNullable(skipped.get(techniqueId)); }

    /** 不排静帧、直接记下没有预览的原因（如打包失败）；reason 为空表示清掉旧原因。 */
    public void note(String techniqueId, String reason) {
        if (techniqueId == null) return;
        if (reason == null || reason.isBlank()) skipped.remove(techniqueId);
        else skipped.put(techniqueId, clip(reason));
        saveNotes();
    }

    /** 只认本目录下合规文件名，防止路径穿越。 */
    public Optional<Path> file(String name) {
        if (name == null || !FILE.matcher(name).matches()) return Optional.empty();
        Path file = root.resolve(name);
        return Files.isRegularFile(file) ? Optional.of(file) : Optional.empty();
    }

    private void run(List<Item> items) {
        Path manifest = null;
        try {
            Files.createDirectories(root);
            ArrayNode list = json.createArrayNode();
            Map<String, String> names = new ConcurrentHashMap<>();
            for (Item item : items) {
                String name = FxPreviewStore.key("import", item.techniqueId()) + "-" + digest(item.source()).substring(0, 12) + ".jpg";
                names.put(item.techniqueId(), name);
                list.addObject().put("id", item.techniqueId()).put("name", item.componentName())
                        .put("file", item.source().toAbsolutePath().toString()).put("out", root.resolve(name).toString());
            }
            manifest = Files.createTempFile("fx-stills-manifest-", ".json");
            json.writeValue(manifest.toFile(), list);
            for (JsonNode result : runtime.stills(manifest, 300)) {
                String id = result.path("id").asText();
                String name = names.get(id);
                if (name == null) continue;
                if (result.path("ok").asBoolean(false) && Files.isRegularFile(root.resolve(name))) {
                    skipped.remove(id);
                    techniques.updatePreviewImage(id, URL_PREFIX + name);
                } else {
                    String reason = clip(result.path("error").asText(""));
                    skipped.put(id, reason);
                    log.info("导入组件未出静帧 {}：{}", id, reason);
                }
            }
        } catch (IOException | RuntimeException failure) {
            log.warn("导入组件出静帧失败：{}", failure.getMessage());
            String reason = clip("出静帧失败：" + (failure.getMessage() == null ? failure.getClass().getSimpleName() : failure.getMessage()));
            for (Item item : items) skipped.put(item.techniqueId(), reason);
        } finally {
            if (manifest != null) {
                try { Files.deleteIfExists(manifest); } catch (IOException ignored) { /* 临时文件 */ }
            }
            saveNotes();
        }
    }

    /** 去掉首尾空白并截断；空原因统一成「出静帧失败」。 */
    static String clip(String reason) {
        String text = reason == null ? "" : reason.strip();
        if (text.isEmpty()) return "出静帧失败";
        return text.length() <= MAX_REASON ? text : text.substring(0, MAX_REASON) + "…";
    }

    /** 读回上次的失败原因；文件缺失或损坏时从空开始，不影响启动。 */
    private void loadNotes() {
        if (!Files.isRegularFile(notes)) return;
        try {
            JsonNode node = json.readTree(notes.toFile());
            if (node == null || !node.isObject()) return;
            node.fields().forEachRemaining(e -> {
                if (e.getValue().isTextual()) skipped.put(e.getKey(), clip(e.getValue().asText()));
            });
        } catch (IOException | RuntimeException broken) {
            log.warn("静帧失败原因文件读不出，已忽略：{}", broken.getMessage());
        }
    }

    /** 先写临时文件再原子改名，避免写到一半留下坏文件。提交线程和出静帧线程都会调用，所以加锁。 */
    private synchronized void saveNotes() {
        try {
            Files.createDirectories(root);
            Path tmp = Files.createTempFile(root, "notes-", ".json.tmp");
            try {
                json.writeValue(tmp.toFile(), new TreeMap<>(skipped));
                try { Files.move(tmp, notes, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE); }
                catch (AtomicMoveNotSupportedException noAtomic) { Files.move(tmp, notes, StandardCopyOption.REPLACE_EXISTING); }
            } finally {
                Files.deleteIfExists(tmp);
            }
        } catch (IOException | RuntimeException failure) {
            log.warn("静帧失败原因写盘失败：{}", failure.getMessage());
        }
    }

    private static String digest(Path file) throws IOException {
        try {
            byte[] bytes = java.security.MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(file));
            return java.util.HexFormat.of().formatHex(bytes);
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    @PreDestroy
    public void close() { executor.shutdownNow(); }
}
