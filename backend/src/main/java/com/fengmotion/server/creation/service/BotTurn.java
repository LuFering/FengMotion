package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.harness.client.CodexTurnTools;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executor;

/** One validated draft request. Only immutable text enters the worker. No project job or engine recursion. */
final class BotTurn implements CodexTurnTools {
    private static final JsonNodeFactory JSON = JsonNodeFactory.instance;
    private static final String BOT = "subtitle";
    private static final String CAPABILITY = "subtitle.line_length.v1";
    private static final int MAX_TASKS = 8;
    private static final ArrayNode DEFINITIONS = definitionsForTurn();

    private final Path root;
    private final String projectId, sessionId, requestId;
    private final Executor executor;
    @FunctionalInterface interface Check {
        ObjectNode run(String text, int limit) throws IOException;
    }
    private final Check check;
    private final Map<String, Task> byKey = new HashMap<>();
    private final Map<String, Task> byId = new HashMap<>();
    private boolean closed;

    BotTurn(Path root, String projectId, String sessionId, String requestId) {
        this(root, projectId, sessionId, requestId, command -> Thread.ofVirtual().name("fm-bot").start(command));
    }

    BotTurn(Path root, String projectId, String sessionId, String requestId, Executor executor) {
        this(root, projectId, sessionId, requestId, executor, SubtitleLineReport::check);
    }

    BotTurn(Path root, String projectId, String sessionId, String requestId, Executor executor, Check check) {
        this.check = check;
        this.root = root.toAbsolutePath().normalize();
        this.projectId = projectId;
        this.sessionId = sessionId;
        this.requestId = requestId;
        this.executor = executor;
    }

    @Override public ArrayNode definitions() { return DEFINITIONS.deepCopy(); }

    @Override public boolean supports(String name) {
        for (var spec : DEFINITIONS) if (name.equals(spec.path("name").textValue())) return true;
        return false;
    }

    @Override public String instructions() {
        return """
                ## 工作台字幕字数核查
                用户给出字幕和每行字数上限，要求逐行计数或找出超限行时，即使只有几行也要用以下工具核实，避免漏行或误数。
                1. 调用 fm_bot_list 确认能力，再用 fm_bot_dispatch 只提交相关字幕原文与上限，保留空格和换行。重试沿用 key。
                2. 用返回的 taskId 调用 fm_bot_status，再用 fm_bot_result 取回报告。根据报告逐行回答，列出超限行。
                3. 要求撤回时直接调用 fm_bot_cancel，按实际状态答复。工具不可用或报告缺失时说明限制，不虚构交付。
                只查字数时不修改工程。用户明确拒绝委托或任务与字数核查无关时，不调用这些工具。""";
    }

    private static ArrayNode definitionsForTurn() {
        var tools = JSON.arrayNode();
        define(tools, "list", "发现本回合可委托的 Bot、能力和输入限制。");
        define(tools, "dispatch", "委托字幕字数检查。key 是本轮唯一重试键，text 是按原行分隔的字幕正文，maxChars 是每行字数上限。",
                "key", "botId", "capability", "text", "maxChars");
        define(tools, "status", "查询本轮任务状态，running 时可稍后再查。", "taskId");
        define(tools, "result", "取回已交付的 JSON 检查报告。running 时稍后重试。", "taskId");
        define(tools, "cancel", "停止指定任务，重复取消安全。", "taskId");
        return tools;
    }

    private static void define(ArrayNode tools, String action, String description, String... fields) {
        var schema = tools.addObject().put("type", "function").put("name", "fm_bot_" + action)
                .put("description", description).put("deferLoading", false)
                .putObject("inputSchema").put("type", "object").put("additionalProperties", false);
        var properties = schema.putObject("properties");
        var required = schema.putArray("required");
        for (String field : fields) {
            required.add(field);
            properties.putObject(field).put("type", field.equals("maxChars") ? "integer" : "string");
        }
    }

    @Override public ObjectNode invoke(String name, JsonNode args) {
        ObjectNode result = invokeScoped(name, args);
        if (!result.has("report")) return result;

        // 交付后文件可能被移走或改写。只核对服务端生成的文件名，磁盘读取不占用取消锁。
        try {
            Path file = SubtitleLineReport.directory(root, false).resolve(result.get("taskId").textValue() + ".json");
            SubtitleLineReport.verify(file, result.get("report"));
            result.put("artifact", root.relativize(file).toString().replace('\\', '/'));
        } catch (IOException | SecurityException unavailable) {
            result.remove("report");
            result.put("error", "report_unavailable");
        }
        synchronized (this) {
            return closed ? error("turn_closed") : result;
        }
    }

    private synchronized ObjectNode invokeScoped(String name, JsonNode args) {
        if (closed) return error("turn_closed");
        if (!args.isObject()) return error("invalid_arguments");
        return switch (name) {
            case "fm_bot_list" -> {
                if (!args.isEmpty()) yield error("invalid_arguments");
                var result = JSON.objectNode();
                result.putArray("bots").addObject().put("botId", BOT).put("name", "小字")
                        .put("capability", CAPABILITY).put("description", "逐行按 Unicode 码点计数，包含空格与标点。只核对字数，不测像素或改稿。")
                        .put("limits", "1–200 字/行，最多 256 行，正文不超过 16384 个 UTF-16 单元，key 为 1–64 位字母数字或 ._-");
                yield result;
            }
            case "fm_bot_dispatch" -> dispatch(args);
            case "fm_bot_status", "fm_bot_cancel", "fm_bot_result" -> {
                if (args.size() != 1 || !args.path("taskId").isTextual()) yield error("invalid_arguments");
                Task task = byId.get(args.get("taskId").textValue());
                if (task == null) yield error("task_not_found");
                if (name.equals("fm_bot_cancel")) task.cancel();
                yield task.snapshot(name.equals("fm_bot_result"));
            }
            default -> error("capability_unavailable");
        };
    }

    private ObjectNode dispatch(JsonNode args) {
        if (!BOT.equals(args.path("botId").textValue()) || !CAPABILITY.equals(args.path("capability").textValue())) {
            return error("capability_unavailable");
        }
        String key = args.path("key").textValue();
        String text = args.path("text").textValue();
        var limit = args.path("maxChars");
        if (args.size() != 5 || key == null || !key.matches("[a-zA-Z0-9._-]{1,64}")
                || text == null || text.length() > 16384 || text.isBlank() || text.lines().limit(257).count() > 256
                || !limit.isIntegralNumber() || !limit.canConvertToInt() || limit.intValue() < 1 || limit.intValue() > 200) {
            return error("invalid_arguments");
        }
        var input = new Input(text, limit.intValue());
        var existing = byKey.get(key);
        if (existing != null) return existing.input.equals(input) ? existing.snapshot(false) : error("task_idempotency_conflict");
        if (byKey.size() >= MAX_TASKS) return error("task_budget_exceeded");
        Task task = new Task(input);
        byKey.put(key, task);
        byId.put(task.id, task);
        try {
            executor.execute(task);
        } catch (java.util.concurrent.RejectedExecutionException failure) {
            task.state = "failed";
        }
        return task.snapshot(false);
    }

    private static ObjectNode error(String code) { return JSON.objectNode().put("error", code); }

    @Override public synchronized void close() {
        closed = true;
        byId.values().forEach(Task::cancel);
        byId.clear();
        byKey.clear();
    }

    private record Input(String text, int limit) {}

    // State changes and the final publish share the scope lock. The worker never waits on Harness I/O.
    private final class Task implements Runnable {
        final String id = UUID.randomUUID().toString();
        final Input input;
        String state = "queued";
        Thread worker;
        ObjectNode report;

        Task(Input input) { this.input = input; }

        void cancel() {
            if (state.equals("queued")) state = "cancelled";
            if (state.equals("running")) {
                state = "cancelling";
                worker.interrupt();
            }
        }

        ObjectNode snapshot(boolean includeReport) {
            var result = JSON.objectNode().put("taskId", id).put("state", state);
            if ("failed".equals(state)) result.put("error", "report_failed");
            if (includeReport && report != null) result.set("report", report.deepCopy());
            return result;
        }

        @Override public void run() {
            synchronized (BotTurn.this) {
                if (!state.equals("queued")) return;
                state = "running";
                worker = Thread.currentThread();
            }
            Path temp = null;
            try {
                var checked = check.run(input.text(), input.limit());
                synchronized (BotTurn.this) {
                    if (!state.equals("running")) return;
                }
                checked.put("taskId", id).put("botId", BOT).put("capability", CAPABILITY)
                        .put("projectId", projectId).put("sessionId", sessionId).put("requestId", requestId);
                Path directory = SubtitleLineReport.directory(root, true);
                temp = Files.createTempFile(directory, ".checking-", ".tmp");
                SubtitleLineReport.writeAndVerify(temp, checked);
                synchronized (BotTurn.this) {
                    if (!state.equals("running")) return;
                    Files.move(temp, directory.resolve(id + ".json"));
                    temp = null;
                    report = checked;
                    state = "delivered";
                }
            } catch (IOException | RuntimeException failure) {
                synchronized (BotTurn.this) {
                    if (state.equals("running")) state = "failed";
                }
            } finally {
                if (temp != null) {
                    try { Files.deleteIfExists(temp); } catch (IOException ignored) { }
                }
                synchronized (BotTurn.this) {
                    worker = null;
                    if (state.equals("cancelling")) state = "cancelled";
                }
            }
        }
    }
}
