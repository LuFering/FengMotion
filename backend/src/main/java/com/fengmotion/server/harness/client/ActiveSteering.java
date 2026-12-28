package com.fengmotion.server.harness.client;

import java.io.IOException;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 运行中插话（steer）的登记表：引擎回合开始时把「往当前回合追加一条用户消息」的入口按 requestId 登记，结束时注销。
 *
 * <p>对齐 T3 Code {@code steerTurn}：Codex 用 {@code turn/steer}（带 {@code expectedTurnId} 前提），Claude Code 往运行中的
 * 进程写一条 {@code priority: next} 的用户消息。用户不必等一两个小时的回合跑完，才能说「别磨样图了，先给我看」。</p>
 */
public final class ActiveSteering {
    /** 把一段文字作为用户消息插进正在运行的回合；回合已结束或协议拒绝时抛 IOException。 */
    @FunctionalInterface
    public interface Steerer {
        void steer(String text) throws IOException;
    }

    private static final Map<String, Steerer> ACTIVE = new ConcurrentHashMap<>();

    private ActiveSteering() { }

    public static AutoCloseable register(String requestId, Steerer steerer) {
        if (requestId == null || requestId.isBlank() || steerer == null) return () -> { };
        ACTIVE.put(requestId, steerer);
        return () -> ACTIVE.remove(requestId, steerer);
    }

    /** @return true 已送达引擎；false 当前没有可插话的运行中回合（例如还在排队、已结束或引擎不支持） */
    public static boolean steer(String requestId, String text) throws IOException {
        if (requestId == null || text == null || text.isBlank()) return false;
        Steerer steerer = ACTIVE.get(requestId);
        if (steerer == null) return false;
        steerer.steer(text.strip());
        return true;
    }

    static boolean isRegistered(String requestId) {
        return requestId != null && ACTIVE.containsKey(requestId);
    }
}
