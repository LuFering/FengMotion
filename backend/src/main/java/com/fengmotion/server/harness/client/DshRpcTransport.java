package com.fengmotion.server.harness.client;

import java.io.BufferedReader;
import java.io.IOException;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

final class DshRpcTransport {
    private static final int MAX_STREAM_FRAMES = 4096;
    private static final int MAX_STDOUT_FRAMES = 4096;
    private static final int MAX_PENDING_NOTIFICATIONS = 2048;
    private static final JsonNode EOF_SENTINEL = com.fasterxml.jackson.databind.node.TextNode.valueOf("__EOF__");

    private final DshProcess channel;
    private final BufferedReader stdout;
    private final ObjectMapper json;
    private final Deque<JsonNode> pendingNotifications = new ArrayDeque<>();
    private final BlockingQueue<JsonNode> streamFrames = new LinkedBlockingQueue<>(MAX_STREAM_FRAMES);
    private final BlockingQueue<JsonNode> stdoutFrames = new LinkedBlockingQueue<>(MAX_STDOUT_FRAMES);
    private volatile boolean stdoutClosed;

    DshRpcTransport(DshProcess channel, ObjectMapper json) {
        this.channel = channel;
        this.stdout = channel.openStdout();
        this.json = json;
        Thread.ofVirtual().name("dsh-rpc-stdout").start(this::drainStdout);
    }

    private void drainStdout() {
        try {
            String line;
            while ((line = DshProcess.readLine(stdout)) != null) {
                if (line.isBlank()) continue;
                JsonNode frame = parseFrame(line);
                if (frame != null) {
                    stdoutFrames.put(frame);
                }
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (IOException ignored) {
            // 管道关闭或被强杀
        } finally {
            stdoutClosed = true;
            stdoutFrames.offer(EOF_SENTINEL);
        }
    }

    JsonNode request(String method, JsonNode params, Duration timeout) throws IOException {
        long id = channel.nextRequestId();
        channel.sendRequest(id, method, params);
        return awaitResponse(id, timeout);
    }

    /** 发送无响应的 JSON-RPC 通知帧（用于 session/cancel 等协议级控制）。 */
    void notify(String method, JsonNode params) throws IOException {
        var frame = json.createObjectNode();
        frame.put("jsonrpc", "2.0");
        frame.put("method", method);
        if (params != null) frame.set("params", params);
        channel.writeLine(frame);
    }

    void acceptStreamFrame(JsonNode frame) {
        if (frame == null) return;
        while (!streamFrames.offer(frame)) {
            streamFrames.poll();
        }
    }
    void clearStreamFrames() { streamFrames.clear(); }
    JsonNode pollStreamFrame() { return streamFrames.poll(); }
    boolean isAlive() { return channel.isAlive(); }

    JsonNode pollNotification() throws IOException {
        if (!pendingNotifications.isEmpty()) return pendingNotifications.pollFirst();
        while (true) {
            JsonNode frame = stdoutFrames.poll();
            if (frame == null) return null;
            if (frame == EOF_SENTINEL) {
                // 保持 EOF 哨兵语义：队列耗尽后通知端返回 null，由调用方按 isAlive/超时判定
                return null;
            }
            return frame;
        }
    }

    JsonNode awaitStreamFrame(long nanos) throws IOException {
        if (nanos <= 0) return null;
        try { return streamFrames.poll(Math.max(1, nanos), TimeUnit.NANOSECONDS); }
        catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new IOException("读取被中断", interrupted);
        }
    }

    private JsonNode awaitResponse(long id, Duration timeout) throws IOException {
        long deadline = System.nanoTime() + timeout.toNanos();
        while (true) {
            long remaining = deadline - System.nanoTime();
            if (remaining <= 0) {
                throw new IOException("等待 JSON-RPC 响应超时（id=" + id + "）");
            }
            JsonNode frame;
            try {
                frame = stdoutFrames.poll(Math.min(remaining, TimeUnit.MILLISECONDS.toNanos(100)), TimeUnit.NANOSECONDS);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new IOException("等待 JSON-RPC 响应被中断（id=" + id + "）", interrupted);
            }
            if (frame == null) {
                if (stdoutClosed && stdoutFrames.isEmpty()) {
                    throw new IOException("DSH 子进程 stdout 已关闭（等待 id=" + id + "）");
                }
                continue;
            }
            if (frame == EOF_SENTINEL) {
                throw new IOException("DSH 子进程 stdout 已关闭（等待 id=" + id + "）");
            }
            if (!frame.has("id") || frame.path("id").asLong(-1) != id) {
                // 不是目标响应：若是通知帧就缓存下来，交给事件流处理，不能丢（同时封顶防无界内存增长）。
                if (frame.has("method")) {
                    if (pendingNotifications.size() >= MAX_PENDING_NOTIFICATIONS) {
                        pendingNotifications.pollFirst();
                    }
                    pendingNotifications.addLast(frame);
                }
                continue;
            }
            JsonNode error = frame.path("error");
            if (!error.isMissingNode() && !error.isNull()) {
                throw new IOException("JSON-RPC 错误："
                        + error.path("code").asInt()
                        + " " + error.path("message").asText(""));
            }
            return frame.path("result");
        }
    }

    private JsonNode parseFrame(String line) {
        try {
            return json.readTree(line);
        } catch (IOException malformed) {
            return null;
        }
    }
}
