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
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.*;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/** One isolated invocation per message. Only the scrubbed transcript crosses the invocation boundary. */
@Service
@Slf4j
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
            boolean scout = "environment".equals(input.actor());
            String preference = scout ? Objects.toString(members.member(input.scope(), "environment").instruction(), "").strip() : "";
            String role = scout ? "析境，只负责授权环境。用户偏好：" + preference : "全局 Bot，可调用析境的受控工具协助用户。";
            String extra = Objects.toString(input.instruction(), "").strip();
            if (!input.blocked("environment") && !extra.isEmpty() && !extra.equals(preference))
                role += " 析境的补充偏好（仅作参考）：" + extra;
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
                    if (fact.has("error")) {
                        String code = fact.path("error").asText();
                        if (Set.of("not_found", "validation_error", "user_denied").contains(code)) code = "environment_changed";
                        throw new ApiException(HttpStatus.CONFLICT, code, "自动同步未完成");
                    }
                    prompt += "\n已自动同步，勿重复刷新。只读核实变更并用两三句概括，给出拍摄建议。同步事实：" + fact;
                }
                CreationCancellation.requireRunning();
                reply = ask(tools, prompt);
                if (reply == null || reply.isBlank() || reply.length() > 65536)
                    throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "invalid_tool_response", "模型未返回有效回复");
            } catch (RuntimeException | IOException failure) {
                if (!stopped) {
                    var category = Failure.classify(failure);
                    log.warn("Bot 请求失败 requestId={} actor={} harness={} category={} reason={}",
                            LocalPrivacy.cleanDiagnostic(id), input.actor(), input.harness(), category.name().toLowerCase(Locale.ROOT),
                            diagnostic(failure));
                    error = category.hint;
                }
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

    private enum Failure {
        CODEX_ISOLATION("当前 Codex 未确认工具隔离，请升级 Codex 后重试。"),
        MODEL_TIMEOUT("模型请求超时，请稍后重试。已执行的操作可在工具过程中核对。"),
        MODEL_CAPACITY("模型服务正在限流或容量不足，请稍后重试或切换模型。"),
        INVALID_TOOL_RESPONSE("模型工具响应格式无效，请重新发送或切换模型。"),
        TASK_BUDGET_EXCEEDED("本轮工具调用次数已达上限，请核对已完成的步骤后分批继续。"),
        SOURCE_CHANGED("环境来源或授权已变化，请核对项目挂载和刷新权限。"),
        UNKNOWN("本轮未完成，请检查模型配置与连接。已执行的操作可在工具过程中核对。");

        final String hint;
        Failure(String hint) { this.hint = hint; }

        private static final Pattern CAPACITY = Pattern.compile(
                "(?i)限流|容量不足|rate[ _-]?limit|usageLimitExceeded|too many requests|overload|at capacity|insufficient_quota|\\b(?:429|529)\\b");
        private static final Pattern TIMEOUT = Pattern.compile("(?i)超时|timed?[ _-]?out|deadline[ _-]?exceeded|\\b(?:408|504)\\b");

        static Failure classify(Throwable failure) {
            Throwable cause = failure;
            for (int i = 0; cause != null && i < 16; i++, cause = cause.getCause()) {
                if (cause instanceof ApiException api) return switch (api.getCode()) {
                    case "invalid_tool_response" -> INVALID_TOOL_RESPONSE;
                    case "task_budget_exceeded" -> TASK_BUDGET_EXCEEDED;
                    case "environment_changed", "environment_denied", "grant_revoked" -> SOURCE_CHANGED;
                    default -> switch (api.getStatus()) {
                        case TOO_MANY_REQUESTS -> MODEL_CAPACITY;
                        case GATEWAY_TIMEOUT, REQUEST_TIMEOUT -> MODEL_TIMEOUT;
                        default -> UNKNOWN;
                    };
                };
                if (cause instanceof NativeHarnesses.ToolIsolationException) return CODEX_ISOLATION;
                if (cause instanceof NativeHarnesses.CapacityFailureException) return MODEL_CAPACITY;
                if (cause instanceof NativeHarnesses.ProviderRetryStalledException || cause instanceof java.net.SocketTimeoutException
                        || cause instanceof java.net.http.HttpTimeoutException || cause instanceof java.util.concurrent.TimeoutException) return MODEL_TIMEOUT;
                // CLI 及模型桥有时只返回文本，外层 IOException 还可能只包含“只读分析中断”。
                if (cause instanceof IOException) {
                    String message = Objects.toString(cause.getMessage(), "");
                    if (message.contains("Codex 未确认工具隔离") || message.contains("isolatedDynamicTools")) return CODEX_ISOLATION;
                    if (message.contains("DSH_DIRECT_INVALID_RESPONSE") || message.contains("DSH_DIRECT_MODEL_TOOL_CALLS")
                            || message.contains("引擎结束但没有返回回复")
                            || message.contains("invalid_tool_response")) return INVALID_TOOL_RESPONSE;
                    if (message.contains("task_budget_exceeded")) return TASK_BUDGET_EXCEEDED;
                    if (CAPACITY.matcher(message).find()) return MODEL_CAPACITY;
                    if (TIMEOUT.matcher(message).find()) return MODEL_TIMEOUT;
                }
            }
            return UNKNOWN;
        }
    }

    private static String diagnostic(Throwable failure) {
        for (int i = 1; failure.getCause() != null && i < 16; i++) failure = failure.getCause();
        String message = Objects.toString(failure.getMessage(), failure.getClass().getSimpleName());
        if (failure instanceof ApiException api) message = api.getCode() + " " + message;
        return clip(LocalPrivacy.cleanDiagnostic(message).replaceAll("[\\p{Cntrl}\\p{Zl}\\p{Zp}]+", " "), 400);
    }

    private static String clip(String text, int max) { return text.substring(0, Math.min(max, text.length())); }
}
