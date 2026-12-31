package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.harness.client.CodexTurnTools;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executor;

/** A single validated parent request. Engineering workers build isolated candidates without acquiring the parent lock. */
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
    private volatile boolean closed;
    private BotProjectTasks engineering;
    private EnvironmentTools environments;
    private CreateRequest parent;
    private ResourceContextBuilder.ResourceContext resources;
    private final Map<String, BotProjectTasks.Work> projectTasks = new HashMap<>();
    private final Map<String, JsonNode> requests = new HashMap<>();
    private final Map<String, BotProjectTasks.Work> keys = new HashMap<>();
    private final java.util.Set<String> collected = new java.util.HashSet<>();

    BotTurn(Path root, String projectId, CreateRequest request, BotProjectTasks engineering,
            ResourceContextBuilder.ResourceContext resources) {
        this(root, projectId, request.sessionId(), request.requestId());
        this.parent = request;
        this.engineering = engineering;
        if (engineering != null) environments = engineering.environmentTools(projectId);
        this.resources = resources;
    }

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

    @Override public ArrayNode definitions() {
        var tools = DEFINITIONS.deepCopy();
        if (engineering != null) {
            var dispatch = (ObjectNode)tools.get(1);
            dispatch.put("description", "委托项目成员。按 list 的能力传入 botId、capability、key 和 input。仅字数核查改传 text 和 maxChars。");
            ((ObjectNode)tools.get(2)).put("description", "返回 {taskId,state,phase,engine,model,elapsedMs}。waitSeconds 为 0–8 秒，默认立即返回，推荐传 5。长任务直接用 result 并设 untilReady=true。");
            ((ObjectNode)tools.get(3)).put("description", "返回 {taskId,state,upstreamInput,evidence,downstreamArtifacts,authority,copy?,summary?,report?,choices?,diff?}，稿件在 copy。untilReady=true 最多等 30 秒。JS 收到字符串先 JSON.parse。");
            var schema = (ObjectNode)dispatch.path("inputSchema");
            schema.putArray("required").add("key").add("botId").add("capability");
            var fields = ((ObjectNode)schema.path("properties")).putObject("input").put("type", "object").put("additionalProperties", false).putObject("properties");
            BotProjectTasks.describeInputs(fields);
            define(tools, "apply", "工作台采用本轮已取回并验证的候选，写入当前工作稿。只检查或尚未确认时禁用。", "taskId");
        }
        if (environments != null) tools.addAll(environments.definitions());
        return tools;
    }

    @Override public boolean supports(String name) {
        if (environments != null && environments.supports(name)) return true;
        if (engineering != null && "fm_bot_apply".equals(name)) return true;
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
                只查字数时不修改工程。用户明确拒绝委托时，不调用这些工具。""" + (engineering == null ? "" : """

                ## 工程任务
                析境 env.scout.v1 仅整理事实。补采用 mode=capture 和受控 steps，只有显式询问建议时才传 mode=advisory 与 text。
                核对结果的 upstreamInput、evidence、downstreamArtifacts、authority。环境事实有遗漏时可直接查授权原件。
                用户 @成员 时按 list 中的名称和能力委托。可并行委托不同职责，等待全部任务有结果后再合入。需要修复入口时先派白白，再并行派其他成员。候选带 entryTaskId 时先采用该入口修复。分镜和润色的原稿放在 input.text，reviewed 表示只读交付，按 authority 区分事实与建议。
                若工作台回复 merge_conflict，保留双方修改并告知冲突文件，请用户裁决。禁止自行覆盖。
                仅当用户 @成员，或已有工程明确需要专员处理字幕断句、找回缺图、试渲检查或修复入口与合成时，先用 fm_bot_list 找到对应工程能力再 fm_bot_dispatch 交由成员独立处理；新项目尚未生成工程代码时不要主动派发修复类成员。用户拒绝委托时除外。
                track、missing、replacement 必须按原文完整保留目录和扩展名。用户没指定的字段不要猜。没有指定原件指纹或替代图片时将 input 留空对象，交给成员查找并追问。
                参数只传 key、botId、capability、input（未指定时传 {}）。仅提供用户明确提及的目标。每个目标仅派遣一次。不要用命令探查文件、猜选路径、按备选项拆单或代做。
                每次先用 fm_bot_status 传 waitSeconds=5 查询。实际试渲可能需要几分钟，running/queued 时使用 fm_bot_result({taskId,untilReady:true}) 等待至终态，禁止空转轮询，不要提前结束回合（会停止执行）。用 fm_bot_result 取回。若 awaiting_info，向用户提出 question 并列出 choices。下一轮仍要先 list 再派遣，用 input.previousTaskId 加上用户选择接续。
                delivered 代表候选已试渲。用户要求修改时请调用 fm_bot_apply 并确认 applied 才能说已用于工作稿，尚未出片。用户只检查或要求先看候选时不调用 apply。
                failed、cancelled 或能力不可用时说明原因并停止，不擅自代做或重复委托。与以上能力无关的需求照常处理。""");
    }

    private static ArrayNode definitionsForTurn() {
        var tools = JSON.arrayNode();
        define(tools, "list", "返回 {bots:[{botId,capability,description}]}。JS 收到字符串先 JSON.parse。");
        define(tools, "dispatch", "委托字幕字数检查。key 是本轮唯一重试键，text 是按原行分隔的字幕正文，maxChars 是每行字数上限。",
                "key", "botId", "capability", "text", "maxChars");
        define(tools, "status", "等待任务状态，waitSeconds 为 0–8 秒，默认立即返回，推荐传 5。", "taskId");
        define(tools, "result", "返回 {taskId,state,report?,artifact?}。JS 收到字符串先 JSON.parse。untilReady=true 最多等 30 秒。", "taskId");
        define(tools, "cancel", "停止指定任务，重复取消安全。", "taskId");
        ((ObjectNode) tools.get(2).path("inputSchema").path("properties")).putObject("waitSeconds")
                .put("type", "integer").put("minimum", 0).put("maximum", 8);
        ((ObjectNode) tools.get(3).path("inputSchema").path("properties")).putObject("untilReady").put("type", "boolean");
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

    // 只短暂持锁查句柄。父回合关闭、独立取消和任务终态都会唤醒等待者。
    @Override public ObjectNode invoke(String name, JsonNode args) {
        if (args == null || !args.isObject()) return error("invalid_arguments");
        boolean status = "fm_bot_status".equals(name);
        boolean result = "fm_bot_result".equals(name);
        if (status || result) {
            String option = status ? "waitSeconds" : "untilReady";
            if (!args.path("taskId").isTextual() || args.size() != (args.has(option) ? 2 : 1)) return error("invalid_arguments");
            if (args.has(option) && (status ? !args.get(option).isInt() : !args.get(option).isBoolean())) return error("invalid_arguments");
            int seconds = status ? args.path(option).asInt(0) : args.path(option).asBoolean() ? 30 : 0;
            if (status && (seconds < 0 || seconds > 8)) return error("invalid_arguments");
            String id = args.get("taskId").textValue();
            java.util.concurrent.CountDownLatch ready;
            synchronized (this) {
                var work = projectTasks.get(id);
                var task = byId.get(id);
                ready = work != null ? work.ready : task == null ? null : task.ready;
            }
            if (ready != null && seconds > 0) {
                long end = System.nanoTime() + seconds * 1_000_000_000L;
                try {
                    while (!closed && !CreationCancellation.isCancelled() && System.nanoTime() < end) {
                        if (ready.await(Math.min(40_000_000L, end - System.nanoTime()), java.util.concurrent.TimeUnit.NANOSECONDS)) break;
                    }
                } catch (InterruptedException stop) {
                    Thread.currentThread().interrupt();
                    return error("turn_closed");
                }
                if (closed || CreationCancellation.isCancelled()) return error("turn_closed");
            }
            args = JSON.objectNode().put("taskId", id);
        }
        if (environments != null && environments.supports(name)) return environments.invoke(name, args);
        var response = execute(name, args);
        if (status && response.has("capability")) {
            response.retain("taskId", "botId", "state", "capability", "phase", "engine", "model", "elapsedMs", "error");
        }
        com.fengmotion.server.common.LocalPrivacy.scrub(response);
        return response;
    }

    private ObjectNode execute(String name, JsonNode args) {
        if (engineering != null && args != null && args.isObject() && !closed) {
            try {
                var project = projectTool(name, args);
                if (project != null) return project;
            } catch (ApiException failure) {
                var result = error(failure.getCode());
                if ("merge_conflict".equals(failure.getCode())) result.put("file", String.valueOf(failure.getDetails().get("file")));
                return result;
            }
        }
        ObjectNode result = invokeScoped(name, args);
        if (!result.has("report")) return result;

        // 交付后文件可能被移走或改写。只核对服务端生成的文件名，磁盘读取不占用取消锁。
        try {
            Path file = SubtitleLineReport.directory(root, false).resolve(result.get("taskId").textValue() + ".json");
            SubtitleLineReport.verify(file, result.get("report"));
            result.put("artifact", root.relativize(file).toString().replace('\\', '/'));
            result.putArray("evidence").add("逐行 Unicode 码点计数");
            BotReceipt.attach(result);
        } catch (IOException | SecurityException unavailable) {
            result.remove("report");
            result.put("error", "report_unavailable");
        }
        synchronized (this) {
            return closed ? error("turn_closed") : result;
        }
    }

    private ObjectNode projectTool(String name, JsonNode args) {
        BotProjectTasks.Work work;
        synchronized (this) {
            if (closed) return error("turn_closed");
            if (name.equals("fm_bot_dispatch") && !CAPABILITY.equals(args.path("capability").asText())) {
                String key = args.path("key").asText("");
                if (!args.path("key").isTextual() || !key.matches("[a-zA-Z0-9._-]{1,64}")) return error("invalid_arguments");
                if (byKey.containsKey(key)) return error("task_idempotency_conflict");
                if (keys.containsKey(key)) return requests.get(key).equals(args) ? keys.get(key).status() : error("task_idempotency_conflict");
                if (keys.size() + byKey.size() >= MAX_TASKS) return error("task_budget_exceeded");
                work = engineering.start(root, projectId, parent, resources, args, projectTasks.values());
                requests.put(key, args.deepCopy());
                keys.put(key, work);
                projectTasks.put(work.id, work);
                return work.status();
            }
            work = projectTasks.get(args.path("taskId").asText(""));
            if (work == null) return name.equals("fm_bot_apply") ? error("task_not_found") : null;
            if (args.size() != 1) return error("invalid_arguments");
            if (name.equals("fm_bot_cancel")) work.stop();
            else if (name.equals("fm_bot_apply")) {
                if (!collected.contains(work.id)) return error("result_required");
                if (!work.acceptsAutomaticWrite())
                    return error("confirmation_required");
            } else if (!name.equals("fm_bot_status") && !name.equals("fm_bot_result")) return error("invalid_arguments");
        }
        if (name.equals("fm_bot_apply")) {
            return work.apply(() -> closed || CreationCancellation.isCancelled());
        }
        // RPC 读线程只读取最近一次持久状态。等待、试渲与取消均在独立线程执行。
        synchronized (this) {
            if (closed) return error("turn_closed");
            ObjectNode result = work.status();
            if (name.equals("fm_bot_result") && "delivered".equals(result.path("state").asText())) collected.add(work.id);
            return result;
        }
    }

    // 意图不清时保留待采用候选。用户仍可在角色页确认，不让模型自行授权写回。
    static boolean allowsAdoption(String intent) {
        if (intent == null || intent.isBlank()) return false;
        if (intent.matches("(?is).*(?:[只仅](?:需|要)?(?:检查|准备|看|试渲|核查|给|供|预览|建议)|等我确认|确认后再|先问我|先.{0,5}(?:看看|预览|候选)|(?:请勿|别|不|不准|禁止|不要|无需|不用|不必|不能|不许)(?:直接|自动|马上|立即|真的|实际)?(?:应用|采用|写|修改|改稿|改工程|改动|改视频|改工作稿|覆盖|修复|替换|更新|断行|分行)|do not|don't|don’t|never |preview only|check only).*")) return false;
        return intent.matches("(?is).*(?:应用|采用|写回|接入|恢复|修复|修好|补回|补上|断行|分行|分成.{0,3}行|重新排|改成|apply|fix|repair|restore|reflow).*");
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
                if (engineering != null) engineering.discover(projectId, (ArrayNode)result.get("bots"));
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
        if (keys.containsKey(key)) return error("task_idempotency_conflict");
        if (byKey.size() + keys.size() >= MAX_TASKS) return error("task_budget_exceeded");
        Task task = new Task(input);
        byKey.put(key, task);
        byId.put(task.id, task);
        try {
            executor.execute(task);
        } catch (java.util.concurrent.RejectedExecutionException failure) {
            task.state = "failed";
            task.ready.countDown();
        }
        return task.snapshot(false);
    }

    private static ObjectNode error(String code) { return JSON.objectNode().put("error", code); }

    @Override public synchronized void close() {
        closed = true;
        if (environments != null) environments.close();
        projectTasks.values().forEach(BotProjectTasks.Work::stop);
        byId.values().forEach(Task::cancel);
        byId.clear();
        byKey.clear();
    }

    private record Input(String text, int limit) {}

    // State changes and the final publish share the scope lock. The worker never waits on Harness I/O.
    private final class Task implements Runnable {
        final String id = UUID.randomUUID().toString();
        final Input input;
        final java.util.concurrent.CountDownLatch ready = new java.util.concurrent.CountDownLatch(1);
        String state = "queued";
        Thread worker;
        ObjectNode report;

        Task(Input input) { this.input = input; }

        void cancel() {
            ready.countDown();
            if (state.equals("queued")) state = "cancelled";
            if (state.equals("running")) {
                state = "cancelling";
                worker.interrupt();
            }
        }

        ObjectNode snapshot(boolean includeReport) {
            var result = JSON.objectNode().put("taskId", id).put("state", state);
            if ("failed".equals(state)) result.put("error", "report_failed");
            if (includeReport) {
                result.put("capability", CAPABILITY);
                result.putObject("upstreamInput").put("requirement", input.text()).put("maxChars", input.limit());
                if (report != null) result.set("report", report.deepCopy());
                BotReceipt.attach(result);
            }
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
                    ready.countDown();
                    if (state.equals("cancelling")) state = "cancelled";
                }
            }
        }
    }
}
