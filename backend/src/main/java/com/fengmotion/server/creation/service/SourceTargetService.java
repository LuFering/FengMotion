package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import com.fengmotion.server.render.service.DraftBuildCheck;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.creation.domain.CreationScope;
import com.fengmotion.server.project.domain.SourceTarget;
import com.fengmotion.server.project.service.ProjectSourceSnapshots;
import com.fengmotion.server.project.service.ProjectSourceLayout;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.service.SourceWriteGuard;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.render.service.SourceTargetInspector;
import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class SourceTargetService {
    @org.springframework.beans.factory.annotation.Autowired private BotProjectTasks botTasks;
    private final ProjectRepository projects;
    private final ProjectWorktreeService worktrees;
    private final SourceTargetInspector inspector;
    private final ProjectSourceSnapshots snapshots;
    private final DraftBuildCheck draftBuild;

    public Resolved resolve(String projectId, Selection selection) {
        if (selection == null || selection.src() == null || selection.fileHash() == null) throw invalid();
        var match = java.util.regex.Pattern.compile("^(.+):(\\d+):(\\d+)$").matcher(selection.src());
        if (!match.matches()) throw invalid();
        int line;
        int column;
        try { line = Integer.parseInt(match.group(2)); column = Integer.parseInt(match.group(3)); }
        catch (NumberFormatException failure) { throw invalid(); }
        Path root = root(projectId);
        SourceWriteGuard.requireRecovered(root);
        var state = worktrees.read(projectId);
        var selected = new SourceTarget(match.group(1), line, column, selection.fileHash(), null);
        Verified verified = verify(root, selected, false);
        if (!state.sourceHash().equals(ProjectWorktreeService.fingerprint(root))) throw changed();
        return new Resolved(projectId, state.version(), state.sourceHash(), new SourceTarget(selected.file(),
                line, column, digest(verified.content(), "SHA-256"), verified.span().code()));
    }

    public void validate(Path root, SourceTarget target) { verify(root, target, true); }

    /** 多个精确目标：逐项按单目标规则核实（文件指纹、行列、原 JSX），并拒绝同一文件内重复、相交或父子嵌套的片段。 */
    public void validateBatch(Path root, List<CreateRequest.SourceNote> items) { verifyBatch(root, items); }

    public CreateAgentRunner.AgentOutcome run(Path root, CreateRequest request, String instruction,
            ResourceContextBuilder.ResourceContext resources, CreateAgentRunner agent, String projectId) {
        SourceWriteGuard.requireRecovered(root);
        boolean batch = request.sourceTargets() != null;
        var targets = verifiedTargets(root, request);
        String expected = request.sourceHash();
        String baseline = snapshots.captureVerified(root, expected);
        try (var workspace = snapshots.createWorkspace(root, baseline, expected)) {
            copyContext(root, workspace.path());
            var notes=ProjectNotes.copyIn(root,workspace.path());
            /* 上传附件先放进副本；越界检查改以「放好附件后」的指纹为基线，附件本身不算越界改动。 */
            resources = UploadReferences.prepare(workspace.path(), resources);
            String preparedHash = ProjectWorktreeService.fingerprint(workspace.path());
            String task = batch ? batchTask(instruction, request.sourceTargets()) : instruction + "\n\n精确修改目标：" + request.target().file() + ":" + request.target().line()
                    + ":" + request.target().column() + "\n只允许重写下面这一段 JSX，其他源码、导入、全局样式与素材保持原样。"
                    + "可自由调整此 JSX 的内部结构、表达式和属性；如果需要扩大范围请说明原因而不要修改其他位置。"
                    + "目标改稿只改指定片段，保留其他轨道、叠层、音频、字幕、样式与时间轴不动；不要顺手做多轨重构，"
                    + "旧工程多轨化仅在用户明确要求时进行并保持原画面内容与帧时序不变。\n"
                    + "<selected-jsx>\n" + request.target().code() + "\n</selected-jsx>";
            var prepared = resources;
            java.util.function.Supplier<CreateAgentRunner.AgentOutcome> run = () -> agent.run(workspace.path(),
                    task, prepared, request.previewImage(), projectId, request.sessionId(), request.requestId(), request.engineSelection());
            CreateAgentRunner.AgentOutcome outcome;
            int stillsUsed;
            try (var budget = StillsBudget.open(workspace.path(), true)) {
                if (Boolean.TRUE.equals(request.botDispatch())) {
                    // 选区副本独立续接，工程检查只出建议，不得绕过 checkedEdits 写入项目。
                    try (var bots = new BotTurn(workspace.path(), projectId, request, botTasks, prepared)) {
                        outcome = agent.withPersistentSession(workspace.path(), request.sessionId(), task, bots, run);
                    }
                } else {
                    outcome = run.get();
                }
                stillsUsed = budget.used();
            }
            CreationCancellation.requireRunning();
            var editedFiles = checkedEdits(workspace.path(), targets, batch, preparedHash);
            boolean changed = !editedFiles.isEmpty();
            if (changed) {
                for (var entry : editedFiles.entrySet()) Files.writeString(entry.getKey(), entry.getValue());
                String updatedHash = ProjectWorktreeService.fingerprint(workspace.path());
                draftBuild.verify(workspace.path());
                CreationCancellation.requireRunning();
                String updated = snapshots.capture(root, workspace.path());
                try (var guard = SourceWriteGuard.acquire(root)) {
                    CreationCancellation.requireRunning();
                    if (!expected.equals(ProjectWorktreeService.fingerprint(root))) throw changed();
                    verifiedTargets(root, request);
                    try (var recovery = snapshots.restore(root, updated, updatedHash)) {
                        CreationCancellation.requireRunning();
                        recovery.commitAndDiscardBackup();
                    }
                } finally {
                    snapshots.discard(root, updated);
                }
            }
            ProjectNotes.writeBack(workspace.path(),root,notes);
            return new CreateAgentRunner.AgentOutcome(outcome.reply(), outcome.elapsedMs(), outcome.hasEntry(),
                    outcome.hasConfig(), changed, expected, ProjectWorktreeService.fingerprint(root), null, stillsUsed);
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "source_write_failed", "目标修改未能保存，工作稿请重新核对");
        } finally { snapshots.discard(root, baseline); }
    }

    private Map<Path, List<BatchTarget>> verifiedTargets(Path root, CreateRequest request) {
        if (request.sourceTargets() != null) return verifyBatch(root, request.sourceTargets());
        var target = request.target();
        var verified = verify(root, target, true);
        return Map.of(file(root, target.file()), List.of(new BatchTarget(target, verified)));
    }

    /** 在副本中还原所有选中文件后比对指纹，其他文件、导入和素材都不能变化。 */
    private Map<Path, String> checkedEdits(Path workspace, Map<Path, List<BatchTarget>> targets,
                                           boolean batch, String preparedHash) throws IOException {
        Map<Path, String> edits = new LinkedHashMap<>();
        for (var group : targets.values()) {
            var first = group.getFirst();
            Path candidate = file(workspace, first.target().file());
            String original = first.verified().content();
            String edited = read(candidate);
            if (batch) {
                inspector.validate(edited);
                checkBoundaries(group, original, edited);
            } else {
                var span = first.verified().span();
                var prefix = original.substring(0, span.start());
                var suffix = original.substring(span.end());
                if (edited.length() < prefix.length() + suffix.length()
                        || !edited.startsWith(prefix) || !edited.endsWith(suffix)) throw outOfScope();
                inspector.validate(edited);
            }
            if (!edited.equals(original)) {
                edits.put(candidate, edited);
                Files.writeString(candidate, original);
            }
        }
        if (!preparedHash.equals(ProjectWorktreeService.fingerprint(workspace))) throw outOfScope();
        return edits;
    }

    /** 两个游标分别指向原文与候选中上一段的末尾。核对间隙后，在候选中重新定位 JSX 结束位置。 */
    private void checkBoundaries(List<BatchTarget> group, String original, String edited) {
        int from = 0;
        int to = 0;
        for (var item : group) {
            var span = item.verified().span();
            int gap = span.start() - from;
            if (!edited.regionMatches(to, original, from, gap)) throw outOfScope();
            to = segment(edited, to + gap).end();
            from = span.end();
        }
        if (edited.length() - to != original.length() - from
                || !edited.regionMatches(to, original, from, original.length() - from)) throw outOfScope();
    }

    /** @return 按文件分组、组内按原起点排序的已核实目标 */
    private Map<Path, List<BatchTarget>> verifyBatch(Path root, List<CreateRequest.SourceNote> items) {
        if (items == null || items.size() < CreationScope.MIN_ITEMS || items.size() > CreationScope.MAX_ITEMS) throw invalid();
        Map<Path, List<BatchTarget>> groups = new LinkedHashMap<>();
        for (CreateRequest.SourceNote item : items) {
            if (item == null) throw invalid();
            var verified = verify(root, item.target(), true);
            groups.computeIfAbsent(file(root, item.target().file()), key -> new ArrayList<>()).add(new BatchTarget(item.target(), verified));
        }
        for (List<BatchTarget> group : groups.values()) {
            /* 不同写法的相对路径指向同一文件时也落在同一组；起点早于前一段终点即重复、相交或父子嵌套。 */
            group.sort(java.util.Comparator.comparingInt(item -> item.verified().span().start()));
            for (int index = 1; index < group.size(); index++) {
                if (group.get(index).verified().span().start() < group.get(index - 1).verified().span().end()) throw overlap();
            }
        }
        return groups;
    }

    /** 把候选里从 offset 开始的片段按行列重新解析，起点必须正好是 offset，否则视为越界。 */
    private SourceTargetInspector.Span segment(String edited, int offset) {
        int line = 1;
        int column = 1;
        for (int index = 0; index < offset; index++) {
            if (edited.charAt(index) == '\n') { line++; column = 1; } else column++;
        }
        SourceTargetInspector.Span span;
        try { span = inspector.inspect(edited, line, column); }
        catch (ApiException failure) { if ("source_inspector_unavailable".equals(failure.getCode())) throw failure; throw outOfScope(); }
        if (span.start() != offset) throw outOfScope();
        return span;
    }

    private static String batchTask(String instruction, List<CreateRequest.SourceNote> items) {
        StringBuilder task = new StringBuilder(instruction).append("\n\n精确修改目标（共 ").append(items.size())
                .append(" 处，一次完成；序号与下面的修改要求、JSX 片段一一对应，每处只允许重写对应序号的这一段 JSX，其他源码、导入、全局样式与素材保持原样。")
                .append("可自由调整各段 JSX 的内部结构、表达式和属性；如果需要扩大范围请说明原因而不要修改其他位置。")
                .append("目标改稿只改指定片段，保留其他轨道、叠层、音频、字幕、样式与时间轴不动；不要顺手做多轨重构，")
                .append("旧工程多轨化仅在用户明确要求时进行并保持原画面内容与帧时序不变。")
                .append("各段之间及其前后的代码必须逐字保留，不要移动、合并或删除其他序号的片段。");
        for (int index = 0; index < items.size(); index++) {
            var item = items.get(index);
            task.append("\n\n【目标 ").append(index + 1).append("】").append(item.target().file()).append(':')
                    .append(item.target().line()).append(':').append(item.target().column()).append('\n')
                    .append("要求：").append(item.instruction()).append('\n')
                    .append("<selected-jsx>\n").append(item.target().code()).append("\n</selected-jsx>");
        }
        return task.toString();
    }

    private Verified verify(Path root, SourceTarget target, boolean requireCode) {
        if (target == null || target.line() < 1 || target.column() < 1 || target.fileHash() == null
                || !target.fileHash().matches("[0-9a-f]{16}|[0-9a-f]{40}|[0-9a-f]{64}")
                || (requireCode && target.fileHash().length() != 64)
                || (requireCode && (target.code() == null || target.code().isBlank() || target.code().length() > 32768))) throw invalid();
        String content = read(file(root, target.file()));
        String hash = digest(content, target.fileHash().length() == 64 ? "SHA-256" : "SHA-1");
        if (target.fileHash().length() == 16) hash = hash.substring(0, 16);
        if (!target.fileHash().equals(hash)) throw changed();
        var span = inspector.inspect(content, target.line(), target.column());
        if (requireCode && !target.code().equals(span.code())) throw changed();
        return new Verified(content, span);
    }

    private Path root(String projectId) {
        return ProjectWorktreeService.root(projects.findById(projectId).orElseThrow(() ->
                new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在")));
    }

    private static Path file(Path root, String relative) {
        try {
            if (relative == null || !relative.matches(".+\\.(tsx|jsx)") || relative.contains("\\") || relative.contains(":")) throw invalid();
            Path reference = Path.of(relative);
            if (!ProjectSourceLayout.contains(reference)) throw invalid();
            Path current = root;
            for (Path part : reference) {
                if (List.of("..", ".", "node_modules", ".git", ".fengmotion").contains(part.toString())) throw invalid();
                current = current.resolve(part);
                if (Files.isSymbolicLink(current)) throw invalid();
            }
            if (!current.normalize().startsWith(root.normalize()) || !Files.isRegularFile(current, LinkOption.NOFOLLOW_LINKS)
                    || !current.toRealPath().startsWith(root.toRealPath())) throw invalid();
            return current;
        } catch (IOException | java.nio.file.InvalidPathException failure) { throw invalid(); }
    }

    private static String read(Path file) {
        try {
            if (Files.size(file) > 1_048_576) throw invalid();
            return Files.readString(file);
        } catch (IOException failure) { throw invalid(); }
    }

    private static String digest(String content, String algorithm) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance(algorithm).digest(content.getBytes(StandardCharsets.UTF_8))); }
        catch (java.security.NoSuchAlgorithmException failure) { throw new IllegalStateException(failure); }
    }

    private static void copyContext(Path root, Path target) throws IOException {
        for (String name : List.of("prompt.original.md", "corrections.md", "AGENTS.md", "skill-guide.md", "decisions.md", "lookdev-brief.md", "film-plan.md")) {
            Path source = root.resolve(name);
            if (Files.isRegularFile(source, LinkOption.NOFOLLOW_LINKS) && Files.size(source) <= 1_048_576) Files.copy(source, target.resolve(name));
        }
    }

    private static ApiException invalid() { return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "source_target_invalid", "源码目标必须是项目内有效的 JSX，并携带文件指纹"); }
    private static ApiException changed() { return new ApiException(HttpStatus.CONFLICT, "source_changed", "选中后的源码已变化，请重新选择目标后提交"); }
    private static ApiException outOfScope() { return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "source_target_out_of_scope", "AI 修改超出选中 JSX；候选未写回，请缩小修改或明确扩大范围"); }
    private static ApiException overlap() { return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "source_target_invalid", "多个源码目标不能重复、相交或互相嵌套，请重新选择目标"); }
    private record Verified(String content, SourceTargetInspector.Span span) { }
    private record BatchTarget(SourceTarget target, Verified verified) { }
    public record Selection(String src, String fileHash) { }
    public record Resolved(String projectId, long baseVersion, String sourceHash, SourceTarget target) { }
}
