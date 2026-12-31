package com.fengmotion.server.creation.service;

import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

/** 每个订阅只有一个写线程。慢客户端丢弃中间状态，下一次直接读完整快照。 */
@Component
final class BotEvents {
    private record Change(ObjectNode created, Map<String, String> preview) {
        Change(ObjectNode created) { this(created, null); }
    }
    private static final Change RELOAD = new Change(null);
    private record Client(String project, ArrayBlockingQueue<Change> dirty, AtomicBoolean rosterDirty) {
        synchronized void offer(Change change) {
            if (!dirty.offer(change)) {
                // 发生积压时不能只插入最新一项，改从 SQLite 读取完整列表。
                dirty.poll();
                dirty.offer(RELOAD);
            }
        }
    }
    private final Set<Client> clients = ConcurrentHashMap.newKeySet();

    void changed(String project) {
        signal(project, true, RELOAD);
    }

    void profilesChanged() {
        for (var client : clients) {
            client.rosterDirty.set(true);
            client.offer(RELOAD);
        }
    }

    // 增量预览是可丢弃的尾部片段，永远不挤掉持久快照。
    void preview(String project, String taskId, String text) {
        var change = new Change(null, Map.of("taskId", taskId, "text", text));
        for (var client : clients) if (project.equals(client.project)) client.dirty.offer(change);
    }

    void tasksChanged(String project, ObjectNode created) {
        signal(project, false, created == null ? RELOAD : new Change(created));
    }

    private void signal(String project, boolean rosterChanged, Change change) {
        for (var client : clients) if (project.equals(client.project)) {
            // 即使队列中已有任务通知，也要保留同时发生的名册变更。
            if (rosterChanged) client.rosterDirty.set(true);
            client.offer(change);
        }
    }

    SseEmitter subscribe(String project, Supplier<List<ObjectNode>> items, Supplier<?> readRoster) {
        var emitter = new SseEmitter(0L);
        listen(project, items, readRoster, emitter);
        return emitter;
    }

    int subscriberCount() { return clients.size(); }

    Thread listen(String project, Supplier<List<ObjectNode>> items, Supplier<?> readRoster, SseEmitter emitter) {
        var client = new Client(project, new ArrayBlockingQueue<>(1), new AtomicBoolean(true));
        clients.add(client);
        client.offer(RELOAD);
        var closed = new AtomicBoolean();
        Runnable close = () -> {
            if (closed.compareAndSet(false, true)) {
                clients.remove(client);
                client.offer(RELOAD);
            }
        };
        emitter.onCompletion(close);
        emitter.onTimeout(close);
        emitter.onError(error -> close.run());
        java.util.function.BooleanSupplier active = () -> !closed.get() && clients.contains(client);
        return Thread.startVirtualThread(() -> {
            try {
                Object roster = null;
                List<ObjectNode> tasks = null;
                while (active.getAsBoolean()) {
                    var dirty = client.dirty.poll(15, TimeUnit.SECONDS);
                    if (!active.getAsBoolean()) break;
                    if (dirty == null) {
                        emitter.send(SseEmitter.event().comment("heartbeat"));
                        continue;
                    }
                    if (dirty.preview() != null) {
                        emitter.send(SseEmitter.event().name("bot_task.preview").data(dirty.preview()));
                        continue;
                    }
                    // 新任务已经持久化。用已脱敏的返回值补齐当前快照，省去首条通知回查整个任务表。
                    ObjectNode created = dirty.created();
                    if (created == null || tasks == null || tasks.stream().anyMatch(
                            item -> item.path("taskId").equals(created.path("taskId")))) {
                        tasks = items.get();
                    } else {
                        var next = new ArrayList<ObjectNode>();
                        next.add(created);
                        next.addAll(tasks.subList(0, Math.min(99, tasks.size())));
                        tasks = next;
                    }
                    if (client.rosterDirty.getAndSet(false)) roster = readRoster.get();
                    if (!active.getAsBoolean()) break;
                    emitter.send(SseEmitter.event().name(project.startsWith("bot-session/") ? "bot_session.snapshot" : "bot_task.snapshot")
                            .data(Map.of("items", tasks, "roster", roster)));
                }
            } catch (InterruptedException stop) {
                Thread.currentThread().interrupt();
            } catch (com.fengmotion.server.common.ApiException failure) {
                if (failure.getStatus().value() == 404) {
                    try { emitter.send(SseEmitter.event().name("not_found").data(Map.of("code", "not_found"))); }
                    catch (IOException | IllegalStateException ignored) { }
                }
                emitter.complete();
            } catch (IOException | RuntimeException disconnected) {
                close.run();
                org.slf4j.LoggerFactory.getLogger(BotEvents.class).debug("Bot 订阅已断开：{}", disconnected.toString());
            } finally {
                close.run();
            }
        });
    }
}
