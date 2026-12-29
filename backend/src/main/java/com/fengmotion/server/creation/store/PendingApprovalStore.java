package com.fengmotion.server.creation.store;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.harness.client.ActiveProcessRegistry;
import com.fengmotion.server.harness.client.ApprovalHandler;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;
import org.springframework.http.HttpStatus;

/** One live turn. No project lock or process I/O is needed to settle a vote. */
public final class PendingApprovalStore implements ApprovalHandler, AutoCloseable {
    public record ApprovalRequest(String approvalId, String projectId, String requestId, String sessionId,
            String kind, String toolName, String title, String summary, String detail, List<String> paths,
            String command, Instant createdAt, Instant expiresAt) {}
    private record Pending(ApprovalRequest request, String key, CompletableFuture<Decision> future) {}

    private final String project, session, request;
    private final Duration timeout;
    private final Consumer<List<ApprovalRequest>> publish;
    private final Map<String, Pending> pending = new LinkedHashMap<>();
    private final Set<String> grants = new HashSet<>();
    private final Runnable unregister;
    private boolean closed;

    public PendingApprovalStore(String project, String session, String request, Duration timeout,
                                Consumer<List<ApprovalRequest>> publish) {
        this.project = project;
        this.session = session;
        this.request = request;
        this.timeout = timeout;
        this.publish = publish;
        unregister = ActiveProcessRegistry.onCancel(request, this::cancel);
    }

    @Override public Decision await(Operation op) {
        String id = UUID.randomUUID().toString();
        var future = new CompletableFuture<Decision>();
        synchronized (this) {
            if (closed || Thread.currentThread().isInterrupted()) return Decision.deny("cancelled");
            if (op.sessionKey() != null && grants.contains(op.sessionKey())) return Decision.allow();
            String title = switch (op.kind()) {
                case "command" -> "执行命令";
                case "file_change" -> "修改文件";
                default -> "工具调用";
            };
            String summary = op.command() != null ? op.command() : !op.paths().isEmpty()
                    ? String.join("、", op.paths()) : op.toolName();
            var now = Instant.now();
            var item = new ApprovalRequest(id, project, request, session, op.kind(), op.toolName(), title,
                    summary, op.detail(), op.paths(), op.command(), now, now.plus(timeout));
            pending.put(id, new Pending(item, op.sessionKey(), future));
            publish();
        }
        // Never wait while holding the monitor. The first terminal event wins.
        try {
            return future.get(timeout.toNanos(), TimeUnit.NANOSECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            settle(id, Decision.deny("cancelled"));
        } catch (TimeoutException e) {
            settle(id, Decision.deny("审批超时，已自动拒绝"));
        } catch (ExecutionException e) {
            settle(id, Decision.deny("审批中断"));
        }
        return future.join();
    }

    public synchronized void decide(String id, Decision vote) {
        if (vote == null || (!vote.allowed() && !"deny".equals(vote.decision()))
                || (vote.reason() != null && vote.reason().length() > 500))
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "请选择有效审批操作，原因限 500 字");
        Pending item = pending.get(id);
        if (item == null || !Instant.now().isBefore(item.request().expiresAt())) {
            settle(id, Decision.deny("审批超时，已自动拒绝"));
            throw conflict();
        }
        if ("allow_session".equals(vote.decision()) && item.key() != null) grants.add(item.key());
        settle(id, vote);
    }

    static ApiException conflict() {
        return new ApiException(HttpStatus.CONFLICT, "conflict", "审批不存在、已处理或已过期");
    }

    private synchronized void settle(String id, Decision vote) {
        Pending item = pending.remove(id);
        if (item == null) return;
        item.future().complete(vote);
        publish();
    }

    private void publish() {
        publish.accept(pending.values().stream().map(Pending::request).toList());
    }

    private synchronized void cancel() {
        closed = true;
        grants.clear();
        if (pending.isEmpty()) return;
        pending.values().forEach(item -> item.future().complete(Decision.deny("cancelled")));
        pending.clear();
        publish();
    }

    @Override public void close() {
        unregister.run();
        cancel();
    }
}
