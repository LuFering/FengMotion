package com.fengmotion.server.harness.client;

import java.io.IOException;
import java.time.Duration;
import java.util.Comparator;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

import org.springframework.stereotype.Component;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;

/**
 * DSH 热进程会话池（对标 T3 Code 的长连接 Provider Session）：
 *
 * <p>同一会话连续多轮对话复用已初始化好的热 {@link DshProcess} 与 {@link DshSdkSession}，
 * 跳过每轮冷启 Node 子进程、{@code initialize} 与 {@code session/resume} 的开销；
 * 空闲超时自动回收、容量按 LRU 淘汰、异常立即销毁、应用关闭时统一释放所有自建子进程。</p>
 */
@Slf4j
@Component
public class DshSessionPool {
    static final int DEFAULT_MAX_SIZE = 8;
    static final long DEFAULT_IDLE_TIMEOUT_MS = Duration.ofMinutes(10).toMillis();

    public record Key(String sessionId, String workdir, String provider, String model, String reasoningEffort) {
        public Key {
            Objects.requireNonNull(sessionId, "sessionId");
            Objects.requireNonNull(workdir, "workdir");
            provider = provider == null ? "" : provider;
            model = model == null ? "" : model;
            reasoningEffort = reasoningEffort == null ? "" : reasoningEffort;
        }
    }

    public static final class Lease {
        private final Key key;
        private final DshProcess process;
        private final DshSdkSession driver;
        private final AtomicReference<Consumer<JsonNode>> frameSink;
        private final boolean reused;
        private volatile boolean active = true;
        private volatile long lastUsedMs = System.currentTimeMillis();

        Lease(Key key, DshProcess process, DshSdkSession driver,
              AtomicReference<Consumer<JsonNode>> frameSink, boolean reused) {
            this.key = key;
            this.process = process;
            this.driver = driver;
            this.frameSink = frameSink;
            this.reused = reused;
        }

        public Key key() { return key; }
        public DshProcess process() { return process; }
        public DshSdkSession driver() { return driver; }
        public boolean reused() { return reused; }

        /** 切换本轮流帧消费回调（如绑定 ChatTurnTiming 计时器）。 */
        public void setFrameHook(Consumer<JsonNode> hook) {
            frameSink.set(hook == null ? driver::acceptStreamFrame : hook);
        }
    }

    private final Map<Key, Lease> idlePool = new ConcurrentHashMap<>();
    private final Map<String, Lease> activeBySession = new ConcurrentHashMap<>();
    private final int maxSize;
    private final long idleTimeoutMs;
    private final ScheduledExecutorService reaper;

    public DshSessionPool() {
        this(DEFAULT_MAX_SIZE, DEFAULT_IDLE_TIMEOUT_MS);
    }

    DshSessionPool(int maxSize, long idleTimeoutMs) {
        this.maxSize = Math.max(1, maxSize);
        this.idleTimeoutMs = Math.max(1_000L, idleTimeoutMs);
        this.reaper = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "dsh-session-pool-reaper");
            t.setDaemon(true);
            return t;
        });
        long periodMs = Math.min(60_000L, Math.max(1_000L, this.idleTimeoutMs / 2));
        this.reaper.scheduleAtFixedRate(this::evictExpired, periodMs, periodMs, TimeUnit.MILLISECONDS);
    }

    private static final Consumer<JsonNode> DROP_IDLE_FRAMES = ignored -> { };
    private final ConcurrentHashMap<String, Object> sessionLocks = new ConcurrentHashMap<>();

    private Object sessionLock(String sessionId) {
        return sessionLocks.computeIfAbsent(sessionId == null ? "" : sessionId, ignored -> new Object());
    }

    /**
     * 借出或新建一条热会话租约。命中池中存活条目时跳过进程启动与 initialize。
     */
    public Lease borrow(Key key, DshLauncher launcher, ObjectMapper json, Duration initTimeout) throws IOException {
        synchronized (sessionLock(key.sessionId())) {
            Lease cached = idlePool.remove(key);
            if (cached != null) {
                if (cached.process().isAlive() && cached.driver().isAlive()) {
                    Lease reusedLease = new Lease(key, cached.process(), cached.driver(), cached.frameSink, true);
                    reusedLease.setFrameHook(null);
                    activeBySession.put(key.sessionId(), reusedLease);
                    log.debug("DSH 热进程池命中：session={} model={}", key.sessionId(), key.model());
                    return reusedLease;
                }
                closeQuietly(cached);
            }
            // 同 sessionId 但参数（model/workdir/effort）变了：关闭旧热条目避免僵尸进程
            evictSessionIdle(key.sessionId());

            DshProcess process = launcher.startSdk();
            try {
                DshSdkSession driver = new DshSdkSession(
                        process, json, key.provider(), key.model(),
                        key.reasoningEffort().isEmpty() ? null : key.reasoningEffort());
                AtomicReference<Consumer<JsonNode>> frameSink = new AtomicReference<>(driver::acceptStreamFrame);
                process.drainStderr(200, frame -> {
                    Consumer<JsonNode> sink = frameSink.get();
                    if (sink != null) sink.accept(frame);
                });
                driver.initialize(key.workdir(), initTimeout == null ? Duration.ofSeconds(20) : initTimeout);
                Lease fresh = new Lease(key, process, driver, frameSink, false);
                activeBySession.put(key.sessionId(), fresh);
                return fresh;
            } catch (IOException | RuntimeException failure) {
                closeQuietly(process);
                throw failure;
            }
        }
    }

    /** 本轮正常结束后归还热进程进池，供下一轮零冷启复用。 */
    public void release(Lease lease) {
        if (lease == null) return;
        synchronized (sessionLock(lease.key().sessionId())) {
            activeBySession.remove(lease.key().sessionId(), lease);
            if (!lease.process().isAlive() || !lease.driver().isAlive()) {
                closeQuietly(lease);
                return;
            }
            // 空闲态屏蔽上一轮可能滞后冲出 stderr 管道的尾帧，防止串进下一轮输出
            lease.frameSink.set(DROP_IDLE_FRAMES);
            lease.active = false;
            lease.lastUsedMs = System.currentTimeMillis();
            Lease previous = idlePool.put(lease.key(), lease);
            if (previous != null && previous != lease) {
                closeQuietly(previous);
            }
            trimIfOverCapacity();
        }
    }

    /** 本轮失败、超时或强制取消时立即废弃并关闭该进程，绝不把脏连接放回池中。 */
    public void discard(Lease lease) {
        if (lease == null) return;
        synchronized (sessionLock(lease.key().sessionId())) {
            activeBySession.remove(lease.key().sessionId(), lease);
            idlePool.remove(lease.key(), lease);
            closeQuietly(lease);
        }
    }

    /** 尝试通过协议级 session/cancel 通知优雅中断正在运行的会话。 */
    public boolean cancelActive(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) return false;
        Lease running = activeBySession.get(sessionId);
        if (running == null || !running.process().isAlive()) return false;
        running.driver().cancel(sessionId);
        return true;
    }

    int idleCount() { return idlePool.size(); }

    void evictExpired() {
        long now = System.currentTimeMillis();
        for (var entry : idlePool.entrySet()) {
            Lease lease = entry.getValue();
            if (!lease.process().isAlive() || now - lease.lastUsedMs >= idleTimeoutMs) {
                if (idlePool.remove(entry.getKey(), lease)) {
                    log.debug("DSH 热进程池回收空闲会话：session={}", entry.getKey().sessionId());
                    closeQuietly(lease);
                }
            }
        }
    }

    private void evictSessionIdle(String sessionId) {
        for (var entry : idlePool.entrySet()) {
            if (entry.getKey().sessionId().equals(sessionId)) {
                Lease old = idlePool.remove(entry.getKey());
                if (old != null) closeQuietly(old);
            }
        }
    }

    private void trimIfOverCapacity() {
        while (idlePool.size() > maxSize) {
            var oldest = idlePool.entrySet().stream()
                    .min(Comparator.comparingLong(e -> e.getValue().lastUsedMs))
                    .orElse(null);
            if (oldest == null) break;
            if (idlePool.remove(oldest.getKey(), oldest.getValue())) {
                closeQuietly(oldest.getValue());
            }
        }
    }

    @PreDestroy
    public void shutdown() {
        reaper.shutdownNow();
        for (Lease lease : idlePool.values()) closeQuietly(lease);
        idlePool.clear();
        for (Lease lease : activeBySession.values()) closeQuietly(lease);
        activeBySession.clear();
    }

    private static void closeQuietly(Lease lease) {
        if (lease != null) closeQuietly(lease.process());
    }

    private static void closeQuietly(DshProcess process) {
        if (process != null) {
            try { process.close(); } catch (RuntimeException ignored) { }
        }
    }
}
