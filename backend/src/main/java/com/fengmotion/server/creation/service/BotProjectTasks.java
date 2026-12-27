package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.harness.client.ActiveProcessRegistry;
import com.fengmotion.server.harness.client.NativeHarnesses;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.service.ProjectSourceSnapshots;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.service.SourceCheckpointService;
import com.fengmotion.server.project.service.SourceEditSession;
import com.fengmotion.server.project.service.SourceWriteGuard;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.ProjectRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.function.BooleanSupplier;

/** 工程任务在父回合内独立运行。工作线程只产生候选，写回由持有项目写权的工作台执行。 */
@Slf4j
@Service
@RequiredArgsConstructor
public class BotProjectTasks {
    private static final String STORE = "bot-task";
    private final LocalStateStore documents;
    private final ProjectRepository projects;
    private final ProjectOperationLock operations;
    private final ProjectWorktreeService worktrees;
    private final ProjectSourceSnapshots snapshots;
    private final ProjectFilmRenderService films;
    private final ObjectMapper json;
    private final BotCaptionReflow captions;
    private final BotRenderRepair renders;
    private final Map<String, Work> live = new ConcurrentHashMap<>();
    private final Semaphore capacity = new Semaphore(2, true);

    private record Ability(String bot, String name, String id, String action, String description, Set<String> fields) { }
    private static final List<Ability> ABILITIES = List.of(
            new Ability("subtitle", "小字", "subtitle.reflow.v1", "按语义调整字幕", "工程已有 staticFile 引用的句级 JSON 或 SRT 字幕。input 可指定 track 和每行 maxChars，默认 16 字。",
                    Set.of("track", "maxChars")),
            new Ability("visual", "小帧", "asset.repair.v1", "补回缺失图片", "核对 staticFile 图片引用。input 可传 missing（缺图）、replacement（用户指定的替代图片）及 expectedSha256（用户提供的原件指纹）。路径相对 public。无指定时传 {}，同名也要确认。",
                    Set.of("missing", "replacement", "expectedSha256")),
            new Ability("review", "白白", "render.repair.v1", "试渲并核对工程入口", "核对 film.config.json 与实际注册的入口和合成。input 默认为 {}，只有用户指定时才提供 entry 或 compositionId。多选需确认，试渲通过才能交付。",
                    Set.of("entry", "compositionId")));

    static void listAbilities(ArrayNode list) {
        for (var a : ABILITIES) list.addObject().put("botId", a.bot).put("name", a.name).put("capability", a.id).put("description", a.description);
    }

    static void describeInputs(ObjectNode properties) {
        properties.putObject("previousTaskId").put("type", "string");
        ABILITIES.stream().flatMap(a -> a.fields.stream()).distinct().sorted().forEach(name ->
                properties.putObject(name).put("type", name.equals("maxChars") ? "integer" : "string"));
    }

    public List<ObjectNode> list(String projectId) {
        films.requireProject(projectId);
        return documents.list(STORE, projectId, 100).stream().map(d -> view(d.data())).toList();
    }

    private ObjectNode view(JsonNode data) {
        ObjectNode node = data.deepCopy();
        node.remove(List.of("snapshot", "input"));
        return node;
    }

    private LocalStateStore.Document read(String projectId, String id) {
        return documents.find(STORE, id).filter(d -> projectId.equals(d.projectId()) && !d.deleted())
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "task_not_found", "本项目没有这项委托"));
    }

    private LocalStateStore.Document save(ObjectNode row, long revision) {
        row.put("updatedAt", Instant.now().toString());
        return documents.put(STORE, row.path("taskId").asText(), row.path("projectId").asText(), revision, row, false);
    }

    private static ApiException conflict(String text) {
        return new ApiException(HttpStatus.CONFLICT, "source_changed", text);
    }

    public ObjectNode cancel(String projectId, String id) {
        var work = live.get(id);
        if (work != null && work.projectId.equals(projectId)) work.stop();
        return view(read(projectId, id).data());
    }

    /** 手动采用须单独取得项目写权。自动采用沿用父作业的租约和检查点。 */
    public ObjectNode apply(String projectId, String id, String expected) {
        operations.acquire(projectId);
        try {
            Path root = ProjectWorktreeService.root(projects.findById(projectId).orElseThrow(() ->
                    new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在")));
            return receive(root, read(projectId, id), expected, true, () -> false);
        } finally {
            operations.release(projectId);
        }
    }

    private ObjectNode receive(Path root, LocalStateStore.Document document, String expected, boolean manual, BooleanSupplier cancelled) {
        ObjectNode row = document.data().deepCopy();
        String projectId = document.projectId();
        if (!row.path("sourceHash").asText().equals(expected)) throw conflict("请从这次交付重新确认原稿。");
        if (row.path("state").asText().equals("applied")) return view(row);
        if (!row.path("state").asText().equals("delivered")) throw conflict("任务尚未交付可应用的结果。");
        String candidate = row.path("snapshot").asText();
        String after = row.path("candidateHash").asText();
        String baseline = null;
        try (var guard = SourceWriteGuard.acquire(root)) {
            var state = worktrees.read(projectId);
            if (!expected.equals(state.sourceHash()) || state.version() != row.path("baseVersion").asLong())
                throw conflict("原稿或版本已变化，保留交付结果，请重新委托。");
            if (manual) baseline = snapshots.captureVerified(root, expected);
            if (cancelled.getAsBoolean()) throw conflict("已停止，未写入工作稿。");
            try (var recovery = snapshots.restore(root, candidate, after, expected)) {
                if (!after.equals(ProjectWorktreeService.fingerprint(root)) || cancelled.getAsBoolean())
                    throw conflict("写回中断或文件已变化，已尝试还原原稿。");
                row.put("afterHash", after).put("state", "applied");
                row.remove("snapshot");
                // 持久化失败时让 Recovery.close() 还原原稿。父作业负责自动采用的检查点。
                if (manual) {
                    var checkpoint = SourceCheckpointService.recordCheckpoint(snapshots, root, row.path("sessionId").asText(),
                            row.path("taskId").asText(), row.path("summary").asText(), baseline, expected, after);
                    if (checkpoint == null) throw conflict("未能建立恢复点，未采用这份候选。");
                    row.put("checkpointId", checkpoint);
                    baseline = null;
                }
                save(row, document.revision());
                recovery.commitAndDiscardBackup();
            }
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "source_write_failed", "无法接收工程文件，请核对工作稿和恢复记录。");
        } finally {
            if (baseline != null) snapshots.discard(root, baseline);
        }
        snapshots.discard(root, candidate);
        return view(row);
    }

    Work start(Path root, String projectId, CreateRequest request, String sourceHash,
               ResourceContextBuilder.ResourceContext resources, JsonNode args, Collection<Work> turnTasks) {
        var ability = ABILITIES.stream().filter(a -> a.bot.equals(args.path("botId").textValue()) && a.id.equals(args.path("capability").textValue()))
                .findFirst().orElseThrow(() -> new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "capability_unavailable", "该成员暂不支持本次委托"));
        if (!(args.get("input") instanceof ObjectNode data) || args.size() != 4 || data.toString().length() > 2048)
            throw invalid();
        ObjectNode input = data.deepCopy();
        for (var entry : data.properties()) {
            String key = entry.getKey();
            var value = entry.getValue();
            if (!ability.fields.contains(key) && !"previousTaskId".equals(key)) throw invalid();
            if ("maxChars".equals(key)) {
                if (!value.isInt() || value.intValue() < 2 || value.intValue() > 80) throw invalid();
            } else if (!value.isTextual() || value.asText().isBlank()) throw invalid();
        }
        if (input.has("track")) input.put("track", BotCaptionReflow.explicitTrack(input.path("track").asText(), request.intent()));
        // 未指定目标时交给检查器枚举实际引用和注册项。多选时必须追问，不能让模型替用户选。
        for (String field : List.of("track", "entry", "compositionId")) {
            if (!input.has(field)) continue;
            String value = input.path(field).asText();
            if (mentioned(request.intent(), value)) continue;
            if (field.equals("track") && mentioned(request.intent(), "public/" + value)) input.put(field, "public/" + value);
            else input.remove(field);
        }
        if (ability.id.equals("asset.repair.v1")) BotAssetRepair.authorize(input, request.intent(), resources);
        var current = worktrees.read(projectId);
        if (!current.sourceHash().equals(sourceHash)) throw conflict("委托前工作稿已变化，请重新核对。");
        if (request.baseVersion() != null && request.baseVersion() != current.version()) throw conflict("委托前成片版本已变化。");
        JsonNode previous = input.remove("previousTaskId");
        if (previous != null) {
            var prior = read(projectId, previous.asText()).data();
            if (!request.sessionId().equals(prior.path("sessionId").asText()) || !ability.id.equals(prior.path("capability").asText())
                    || !"awaiting_info".equals(prior.path("state").asText()) || !current.sourceHash().equals(prior.path("sourceHash").asText())
                    || prior.path("baseVersion").asLong() != current.version()) throw conflict("请在原项目对话中重新核对需求。");
            String field = prior.path("field").asText("");
            if (field.equals("replacement") && input.has("expectedSha256")) field = "expectedSha256";
            if (!field.isBlank()) {
                String answer = input.path(field).asText("").strip();
                if (answer.isEmpty() || !ability.id.equals("asset.repair.v1") && !mentioned(request.intent(), answer)) throw invalid();
            }
            ObjectNode saved = prior.path("input").deepCopy();
            for (var entry : input.properties()) {
                if (!field.equals(entry.getKey()) && saved.has(entry.getKey()) && !saved.get(entry.getKey()).equals(entry.getValue()))
                    throw invalid();
            }
            input = saved.setAll(input);
        }
        var row = json.createObjectNode().put("projectId", projectId).put("sessionId", request.sessionId())
                .put("requestId", request.requestId()).put("botId", ability.bot).put("capability", ability.id)
                .put("state", "queued").put("summary", ability.action).put("baseVersion", current.version()).put("sourceHash", current.sourceHash());
        row.set("input", input);
        if (previous != null) row.set("previousTaskId", previous);
        // 模型可能换键猜选多条字幕轨。校验并合并续答后，在父回合锁内复用同一项工作。
        for (var task : turnTasks) if (sameDispatch(row, task.document.data())) return task;
        String id = UUID.randomUUID().toString();
        row.put("taskId", id);
        var work = new Work(projectId, root, request, id, ability, input, save(row, 0));
        live.put(id, work);
        work.worker.start();
        return work;
    }

    static boolean sameDispatch(JsonNode first, JsonNode second) {
        for (String field : List.of("projectId", "sessionId", "requestId", "capability", "botId", "sourceHash", "previousTaskId")) {
            if (!first.path(field).equals(second.path(field))) return false;
        }
        return first.path("baseVersion").asLong() == second.path("baseVersion").asLong()
                && effectiveInput(first).equals(effectiveInput(second));
    }

    // 比较时和执行器采用相同的默认值与路径规则，原始授权及交付记录保持不变。
    private static ObjectNode effectiveInput(JsonNode row) {
        ObjectNode input = row.path("input").deepCopy();
        if ("subtitle.reflow.v1".equals(row.path("capability").asText()) && !input.has("maxChars"))
            input.put("maxChars", BotCaptionReflow.DEFAULT_WIDTH);
        for (String field : List.of("track", "missing", "replacement")) {
            if (input.has(field)) input.put(field, input.get(field).asText().replaceFirst("^public/", ""));
        }
        if (input.has("expectedSha256")) input.put("expectedSha256", input.get("expectedSha256").asText().toLowerCase(java.util.Locale.ROOT));
        for (String field : List.of("entry", "compositionId")) {
            if (input.has(field)) input.put(field, input.get(field).asText().trim());
        }
        return input;
    }

    static boolean mentioned(String intent, String value) {
        return intent != null && !value.isBlank() && java.util.regex.Pattern.compile(
                "(?<![A-Za-z0-9_./-])" + java.util.regex.Pattern.quote(value) + "(?![A-Za-z0-9_/-]|\\.[A-Za-z0-9])").matcher(intent).find();
    }

    private static ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_arguments", "请检查委托参数。");
    }

    final class Work implements Runnable {
        final String projectId, id;
        final Path root;
        final CreateRequest request;
        final Ability ability;
        final ObjectNode input;
        final Thread worker;
        private volatile boolean stopped;
        private volatile LocalStateStore.Document document;

        Work(String projectId, Path root, CreateRequest request, String id, Ability ability, ObjectNode input, LocalStateStore.Document doc) {
            this.projectId = projectId;
            this.root = root;
            this.request = request;
            this.id = id;
            this.ability = ability;
            this.input = input;
            this.document = doc;
            this.worker = Thread.ofVirtual().name("fm-engineering-" + id).unstarted(this);
        }

        ObjectNode status() { return view(document.data()); }

        synchronized void stop() {
            if (stopped || !List.of("queued", "running").contains(document.data().path("state").asText())) return;
            stopped = true;
            update("cancelling", json.createObjectNode().put("summary", "正在停止任务"));
            ActiveProcessRegistry.cancel(id);
            worker.interrupt();
        }

        ObjectNode apply(BooleanSupplier cancelled) {
            var current = document;
            if (!"delivered".equals(current.data().path("state").asText())) return status();
            ObjectNode result = receive(root, current, current.data().path("sourceHash").textValue(), false, cancelled);
            document = read(projectId, id);
            return result;
        }

        private synchronized void update(String state, ObjectNode detail) {
            if (stopped && !state.equals("cancelled") && !state.equals("cancelling")) return;
            ObjectNode row = document.data().deepCopy();
            row.setAll(detail);
            document = save(row.put("state", state), document.revision());
        }

        @Override public void run() {
            String candidate = null;
            boolean acquired = false;
            try (var lease = operations.participateForeground(projectId); var watch = CreationCancellation.watch(() -> stopped)) {
                capacity.acquire();
                acquired = true;
                CreationCancellation.requireRunning();
                update("running", json.createObjectNode().put("summary", ability.action));
                String source = document.data().path("sourceHash").asText();
                try (var session = SourceEditSession.open(snapshots, root, source)) {
                    Path workspace = session.path();
                    ObjectNode result = switch (ability.id) {
                        case "subtitle.reflow.v1" -> captions.prepare(workspace, input,
                                new NativeHarnesses.Selection(request.harness(), request.model(), request.reasoningEffort()), id);
                        case "asset.repair.v1" -> BotAssetRepair.prepare(workspace, input);
                        case "render.repair.v1" -> renders.prepare(workspace, input);
                        default -> throw invalid();
                    };
                    CreationCancellation.requireRunning();
                    if (result.has("question")) {
                        update("awaiting_info", result.put("summary", result.get("question").asText()));
                        return;
                    }
                    update("running", json.createObjectNode().put("summary", "正在试渲并核对画面"));
                    String hash = ProjectWorktreeService.fingerprint(workspace);
                    probe(workspace, result);
                    CreationCancellation.requireRunning();
                    if (!hash.equals(ProjectWorktreeService.fingerprint(workspace))) throw new IOException("试渲期间文件发生变化，请重新委托。");
                    if (source.equals(hash)) {
                        update("unchanged", result);
                        return;
                    }
                    candidate = snapshots.capture(root, workspace);
                    snapshots.resolve(root, candidate, hash);
                    synchronized (this) {
                        if (stopped) return;
                        update("delivered", result.put("candidateHash", hash).put("snapshot", candidate));
                        candidate = null;
                    }
                }
            } catch (Exception failure) {
                if (!stopped) {
                    log.warn("Bot 任务失败 task={} capability={}", id, ability.id, failure);
                    String message = failure instanceof IOException && !(failure instanceof java.nio.file.FileSystemException)
                            && failure.getMessage() != null && !failure.getMessage().contains(root.toString())
                            ? failure.getMessage() : "未能准备或验证工程副本，请检查输入后重试。";
                    update("failed", json.createObjectNode().put("summary", message).put("error", message));
                }
            } finally {
                if (acquired) capacity.release();
                if (candidate != null) snapshots.discard(root, candidate);
                if (stopped) {
                    Thread.interrupted();
                    update("cancelled", json.createObjectNode().put("summary", "任务已停止，未应用改动。"));
                }
                live.remove(id, this);
            }
        }
    }

    private void probe(Path workspace, ObjectNode result) throws IOException {
        var measured = new java.util.ArrayList<FrameAudit.Frame>();
        var meta = films.readMeta(workspace);
        var check = RenderCheck.run(dir -> films.probeRenderable(dir, meta, result.path("sampleMs").asLong(-1),
                        result.path("sampleEndMs").asLong(-1)),
                workspace, dir -> measured.addAll(FrameAudit.measureAll(dir)));
        if (!check.passed() || check.frames().isEmpty() || !FrameAudit.complete(measured, check.frames()))
            throw new IOException(check.skipped() ? "试渲环境不可用，未应用改动。" : "试渲未能完整出帧，请检查工程文件。");
        result.set("frames", json.valueToTree(check.frames()));
        var dark = FrameAudit.longestBlack(measured, meta.fps());
        if (dark != null) result.put("summary", result.path("summary").asText() + " " + dark.label() + " 抽样画面较暗或细节少，请复核。");
    }
}
