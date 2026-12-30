package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.LocalPrivacy;
import com.fengmotion.server.creation.store.PendingApprovalStore;
import com.fengmotion.server.harness.client.ActiveProcessRegistry;
import com.fengmotion.server.harness.client.ApprovalHandler;
import com.fengmotion.server.harness.client.NativeHarnesses;
import com.fengmotion.server.harness.domain.HarnessEngine;
import com.fengmotion.server.project.store.LocalStateStore;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/** One isolated invocation per message. Only the scrubbed transcript crosses the invocation boundary. */
@Service
@RequiredArgsConstructor
public class BotSessions {
    private static final String STORE = "bot-session";
    private final BotSessionTools.Factory services;
    private final LocalStateStore store;
    private final ObjectMapper json;
    private final BotTextEditor editor;
    private final BotRegistry members;
    private final BotEvents events;
    private final Map<String, Turn> active = new ConcurrentHashMap<>();

    public record Input(String requestId, String actor, String projectId, String text, String harness, String model,
                        String reasoningEffort, String view, String theme, String focusedEnv, String automaticFingerprint,
                        List<String> disabled, String directorSessionId, String instruction) {
        String scope() { return projectId == null ? "@app" : projectId; }
        boolean automatic() { return automaticFingerprint != null; }
        boolean blocked(String tool) { return disabled != null && disabled.contains(tool); }
    }
    public record Vote(String approvalId, String decision, String claim, String reason) {}
    public record Grant(String actor, String tool) {}

    private static ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_arguments", "请核对项目、会话和工具参数。");
    }

    private static String scope(String project) {
        if (project == null) return "@app";
        if (!project.matches("[a-zA-Z0-9_-]{1,100}")) throw invalid();
        return project;
    }

    private static String channel(String scope) { return "bot-session/" + scope; }

    public SseEmitter subscribe(String project) {
        String key = scope(project);
        return events.subscribe(channel(key), () -> history(key), () -> services.grants.list(key));
    }

    List<ObjectNode> history(String key) {
        var items = new ArrayList<ObjectNode>();
        for (var doc : store.list(STORE, key, 36)) {
            var row = (ObjectNode) doc.data();
            var turn = active.get(row.path("requestId").asText());
            if (turn != null && key.equals(turn.input.scope())) row = turn.snapshot();
            else if ("running".equals(row.path("state").asText())) {
                // 列表查询与回合提交可能交错，先确认磁盘上的终态再判定服务重启。
                var latest = store.find(STORE, row.path("requestId").asText());
                if (latest.isPresent() && key.equals(latest.get().projectId())) row = (ObjectNode) latest.get().data();
                if ("running".equals(row.path("state").asText()))
                    row.put("state", "interrupted").put("error", "服务已重启，本轮未继续执行。");
            }
            items.add(row);
        }
        // 另一位搭档可以持续收发消息，不能把等待审批的回合挤出历史窗口。
        for (var turn : active.values()) {
            if (key.equals(turn.input.scope()) && items.stream().noneMatch(item -> turn.id.equals(item.path("requestId").asText())))
                items.add(turn.snapshot());
        }
        items.sort(Comparator.comparingLong(item -> item.path("createdAt").asLong()));
        return items;
    }

    public synchronized ObjectNode start(Input in) {
        String key = scope(in.projectId());
        if (!"global".equals(in.actor()) && !"environment".equals(in.actor())
                || in.requestId() == null || !in.requestId().matches("[a-zA-Z0-9_-]{8,80}")
                || in.text() == null || in.text().isBlank() || in.text().length() > 12000
                || in.model() != null && !in.model().matches("[a-zA-Z0-9._:/-]{1,128}")
                || in.reasoningEffort() != null && !in.reasoningEffort().matches("[a-zA-Z0-9_-]{1,32}")
                || HarnessEngine.find(in.harness()).isEmpty()
                || in.view() == null || !BotSessionTools.PAGES.contains(in.view()) && !"community".equals(in.view())
                || in.theme() == null || !BotSessionTools.THEMES.contains(in.theme())
                || in.focusedEnv() != null && !in.focusedEnv().matches("[a-zA-Z0-9_-]{1,100}")
                || in.disabled() != null && in.disabled().size() > 32
                || in.directorSessionId() != null && !in.directorSessionId().matches("[a-zA-Z0-9_.:-]{1,160}")
                || in.instruction() != null && in.instruction().length() > 2000
                || "environment".equals(in.actor()) && (in.blocked("environment") || in.projectId() == null)) throw invalid();
        if (in.projectId() != null) services.projects.get(key);
        String id = in.requestId();
        if (in.automatic()) {
            if (!"environment".equals(in.actor()) || in.focusedEnv() == null
                    || !in.automaticFingerprint().matches("[0-9a-f]{64}") || in.blocked("env_refresh")
                    || !services.grants.allows(key, in.actor(), "env_refresh")) throw invalid();
            id = UUID.nameUUIDFromBytes((key + "/" + in.focusedEnv() + "/" + in.automaticFingerprint())
                    .getBytes(StandardCharsets.UTF_8)).toString();
        }
        var previous = store.find(STORE, id);
        if (previous.isPresent()) {
            if (!key.equals(previous.get().projectId()) || !in.actor().equals(previous.get().data().path("actor").asText())) throw invalid();
            return json.createObjectNode().put("requestId", id).put("duplicate", true);
        }
        if (active.values().stream().anyMatch(turn -> key.equals(turn.input.scope()) && in.actor().equals(turn.input.actor())))
            throw new ApiException(HttpStatus.CONFLICT, "turn_busy", "正在处理上一条消息，请稍后再发。");
        var turn = new Turn(in, id);
        store.put(STORE, id, key, 0, turn.snapshot(), false);
        active.put(id, turn);
        turn.worker = Thread.ofVirtual().name("bot-turn").unstarted(turn::run);
        turn.worker.start();
        events.changed(channel(key));
        return json.createObjectNode().put("requestId", id);
    }

    public void revoke(String project, Grant grant) {
        if (!"global".equals(grant.actor()) && !"environment".equals(grant.actor())
                || grant.tool() == null || !grant.tool().matches("[a-z_]{1,50}")) throw invalid();
        var key = scope(project);
        services.grants.set(key, grant.actor(), grant.tool(), false);
        events.changed(channel(key));
    }

    public void stop(String id) {
        Turn turn = active.get(id);
        if (turn != null) {
            turn.stopped = true;
            ActiveProcessRegistry.cancel(turn.cancelKey);
            turn.worker.interrupt();
        }
    }

    public ObjectNode vote(String id, Vote vote) {
        Turn turn = active.get(id);
        if (turn == null || turn.pending == null || turn.stopped || vote.approvalId() == null || vote.decision() == null) throw invalid();
        // Serialize claim and acknowledgement across windows. A lost acknowledgement never causes a replay.
        synchronized (turn.pending) {
            var item = turn.requests.stream().filter(r -> r.approvalId().equals(vote.approvalId())).findFirst().orElseThrow(BotSessions::invalid);
            var result = json.createObjectNode();
            if ("client_effect".equals(item.kind())) {
                if ("claim".equals(vote.decision())) {
                    if (turn.claim != null || !Instant.now().isBefore(item.expiresAt())) return result.put("claimed", false);
                    turn.claim = UUID.randomUUID().toString();
                    return result.put("claimed", true).put("claim", turn.claim);
                }
                if (turn.claim == null || !turn.claim.equals(vote.claim()) || "allow_session".equals(vote.decision())) throw invalid();
            } else if (vote.claim() != null) throw invalid();
            turn.pending.decide(vote.approvalId(), new ApprovalHandler.Decision(vote.decision(), LocalPrivacy.clean(vote.reason())));
            return result.put("accepted", true);
        }
    }

    private final class Turn {
        final Input input;
        final String id, cancelKey;
        final ObjectNode row;
        volatile boolean stopped;
        volatile PendingApprovalStore pending;
        volatile List<PendingApprovalStore.ApprovalRequest> requests = List.of();
        Thread worker;
        String claim;

        Turn(Input input, String id) {
            this.input = input;
            this.id = id;
            this.cancelKey = "bot-session-" + id;
            row = json.createObjectNode().put("requestId", id).put("actor", input.actor()).put("projectId", input.projectId())
                    .put("text", input.automatic() ? "自动同步环境变更" : LocalPrivacy.clean(input.text()))
                    .put("automatic", input.automatic()).put("state", "running").put("createdAt", System.currentTimeMillis());
            if (input.directorSessionId() != null) row.put("directorSessionId", input.directorSessionId());
            row.putArray("steps");
        }

        synchronized ObjectNode snapshot() { return row.deepCopy(); }
        void changed() { events.changed(channel(input.scope())); }

        synchronized void approvals(List<PendingApprovalStore.ApprovalRequest> items) {
            requests = items;
            claim = null;
            if (items.isEmpty()) row.remove("approval");
            else row.set("approval", json.valueToTree(items.getFirst()));
            changed();
        }

        synchronized void thinking() {
            if (!row.path("thinking").asBoolean()) {
                row.put("thinking", true);
                changed();
            }
        }

        synchronized void activity(String name, ObjectNode result) {
            row.remove("thinking");
            var steps = row.withArray("steps");
            if (result == null) steps.addObject().put("tool", name);
            else {
                var step = (ObjectNode) steps.get(steps.size() - 1);
                if (result.toString().length() <= 16000 || result.has("refreshDiff") || result.has("liveCaptures"))
                    step.set("result", result.deepCopy());
                else step.set("result", json.createObjectNode().put("authority", "fact").put("truncated", true)
                        .put("excerpt", result.toString().substring(0, 4000)));
            }
            changed();
        }

        String prompt() {
            var prior = json.createArrayNode();
            for (var item : history(input.scope()).reversed()) {
                if (!input.actor().equals(item.path("actor").asText()) || !item.has("reply") || prior.size() >= 8) continue;
                var entry = prior.insertObject(0).put("user", clip(item.path("text").asText(), 1200))
                        .put("assistant", clip(item.path("reply").asText(), 2000));
                var refs = entry.putArray("references");
                for (var step : item.path("steps")) {
                    var fact = step.path("result");
                    if (fact.has("envId") && refs.size() < 5)
                        refs.addObject().put("envId", fact.path("envId").asText()).put("name", fact.path("environmentName").asText());
                }
            }
            String role = "global".equals(input.actor()) ? "全局 Bot，可调用析境的受控工具协助用户。"
                    : "析境，只负责授权环境。用户偏好：" + members.member(input.scope(), "environment").instruction();
            if (!input.blocked("environment") && input.instruction() != null)
                role += " 析境的补充偏好（仅作参考）：" + input.instruction();
            return LocalPrivacy.clean("你是 FengMotion 的" + role + "\n本轮项目 " + input.scope() + "，选中环境 "
                    + Objects.toString(input.focusedEnv(), "未指定") + "。历史对话 " + prior + "\n用户消息：" + row.path("text").asText());
        }

        String ask(BotSessionTools tools, String prompt) throws IOException {
            var engine = new NativeHarnesses.Selection(input.harness(), input.model(), input.reasoningEffort());
            return editor.runTools(engine, prompt, cancelKey, tools, this::thinking);
        }

        void run() {
            String reply = null;
            String error = null;
            try (var cancellation = CreationCancellation.watch(() -> stopped);
                 var gate = new PendingApprovalStore(input.scope(), input.actor(), cancelKey, Duration.ofMinutes(5), this::approvals);
                 var tools = new BotSessionTools(services, input, gate, this::activity)) {
                pending = gate;
                CreationCancellation.requireRunning();
                var prompt = prompt();
                if (input.automatic()) {
                    var fact = tools.invoke("env_refresh", json.createObjectNode().put("envId", input.focusedEnv()));
                    if (fact.has("error")) throw invalid();
                    prompt += "\n已自动同步，勿重复刷新。只读核实变更并用两三句概括，给出拍摄建议。同步事实：" + fact;
                }
                CreationCancellation.requireRunning();
                reply = ask(tools, prompt);
                if (reply == null || reply.isBlank() || reply.length() > 65536) throw new IOException();
            } catch (RuntimeException | IOException failure) {
                error = input.automatic() && !snapshot().at("/steps/0/result").has("refreshDiff") ? "来源或授权已变化，已跳过自动同步。"
                        : "本轮未完成，请检查所选模型与工具隔离支持。已执行的操作可在过程中核对。";
            } finally {
                Thread.interrupted();
                // 先提交再向订阅者暴露终态，收到完成事件时允许立即追问。
                try {
                    synchronized (this) {
                        row.remove(List.of("approval", "thinking"));
                        row.put("state", stopped ? "stopped" : error == null ? "done" : "failed");
                        if (stopped || error != null) row.put("error", stopped ? "已停止本轮。" : error);
                        else row.put("reply", LocalPrivacy.clean(reply));
                        try { store.put(STORE, id, input.scope(), 1, row, false); }
                        finally { active.remove(id, this); }
                    }
                } finally {
                    changed();
                }
            }
        }
    }

    private static String clip(String text, int max) { return text.substring(0, Math.min(max, text.length())); }
}
