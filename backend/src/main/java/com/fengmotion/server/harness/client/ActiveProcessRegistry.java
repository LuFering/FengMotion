package com.fengmotion.server.harness.client;

import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import lombok.extern.slf4j.Slf4j;

/**
 * 在途创作子进程的统一中断注册表（对齐 T3 Code {@code interruptTurn}）。
 *
 * <p>Java 阻塞读子进程 stdout 管道不响应 {@link Thread#interrupt()}；仅中断工作线程会导致
 * 「界面卡在正在停止、底层 DSH/Claude/Codex 继续空跑烧额度」。本注册表把 {@code requestId}
 * 绑定到真实引擎句柄：取消时优先发送协议级中断（{@code session/cancel} / {@code turn/interrupt}
 * / Claude {@code interrupt}），若宽限期内未收尾再精确关闭对应子进程。</p>
 */
@Slf4j
public final class ActiveProcessRegistry {
    /**
     * 协议级中断后等待引擎自行收尾的时长（对齐 T3 Code CODEX_STOP_CONFIRM_TIMEOUT_MS = 10s）。
     * 太短会在 Codex 还没把线程落盘时就强杀，下一轮续接撞上「thread is closing」而丢掉整段会话。
     */
    static final long DEFAULT_GRACE_MS = 10_000L;

    private static final class Entry {
        final Runnable gracefulCancel;
        final Runnable forceClose;
        final AtomicBoolean closed = new AtomicBoolean(false);

        Entry(Runnable gracefulCancel, Runnable forceClose) {
            this.gracefulCancel = gracefulCancel;
            this.forceClose = forceClose;
        }
    }

    private static final Map<String, Runnable> WAITERS = new ConcurrentHashMap<>();

    public static Runnable onCancel(String requestId, Runnable wake) {
        WAITERS.put(requestId, wake);
        return () -> WAITERS.remove(requestId, wake);
    }

    private static final Map<String, Entry> ACTIVE = new ConcurrentHashMap<>();
    private static final ScheduledExecutorService FORCE_SCHEDULER = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "fm-process-cancel-grace");
        t.setDaemon(true);
        return t;
    });

    private ActiveProcessRegistry() { }

    /** 登记一个正在运行的请求对应的协议级中断与强制关闭回调；返回的 {@link AutoCloseable} 在结束时注销。 */
    public static AutoCloseable register(String requestId, Runnable gracefulCancel, Runnable forceClose) {
        if (requestId == null || requestId.isBlank()) {
            return () -> { };
        }
        Entry entry = new Entry(gracefulCancel, forceClose);
        ACTIVE.put(requestId, entry);
        return () -> {
            entry.closed.set(true);
            ACTIVE.remove(requestId, entry);
        };
    }

    /** 立即向指定请求发协议级中断，并在默认宽限期后强停未退出进程。 */
    public static boolean cancel(String requestId) {
        return cancel(requestId, DEFAULT_GRACE_MS);
    }

    /** 支持单测指定短宽限期的取消入口。 */
    public static boolean cancel(String requestId, long graceMs) {
        if (requestId == null || requestId.isBlank()) return false;
        Runnable wake = WAITERS.get(requestId);
        if (wake != null) wake.run();
        Entry entry = ACTIVE.get(requestId);
        if (entry == null || entry.closed.get()) return wake != null;
        log.info("触发真实引擎中断：requestId={}", requestId);
        if (entry.gracefulCancel != null) {
            try {
                entry.gracefulCancel.run();
            } catch (RuntimeException failure) {
                log.debug("协议级中断发送失败（将直接强停）：requestId={} {}", requestId, failure.getMessage());
            }
        }
        if (entry.forceClose != null) {
            long delay = Math.max(0L, graceMs);
            if (delay == 0L) {
                runForceClose(requestId, entry);
            } else {
                FORCE_SCHEDULER.schedule(() -> runForceClose(requestId, entry), delay, TimeUnit.MILLISECONDS);
            }
        }
        return true;
    }

    static boolean isRegistered(String requestId) {
        return requestId != null && ACTIVE.containsKey(requestId);
    }

    private static void runForceClose(String requestId, Entry entry) {
        if (entry.closed.get() || ACTIVE.get(requestId) != entry) return;
        log.info("协议级中断宽限期已到，精确关闭子进程：requestId={}", requestId);
        try {
            entry.forceClose.run();
        } catch (RuntimeException ignored) {
            // 忽略重复关闭异常
        }
    }
}
