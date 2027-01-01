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
            /* 上传附件先放进副本；以「放好附件后」的指纹作为变更基线，避免附件本身被误判为源码改动。 */
            resources = UploadReferences.prepare(workspace.path(), resources);
            String preparedHash = ProjectWorktreeService.fingerprint(workspace.path());
            String task = batch ? batchTask(instruction, request.sourceTargets()) : instruction + "\n\n精确修改目标：" + request.target().file() + ":" + request.target().line()
                    + ":" + request.target().column() + "\n优先修改下面这一段 JSX；如需在同文件补充 import、样式常量或辅助代码，可一并调整，其余无关内容保持原样。\n"
                    + "<selected-jsx>\n" + request.target().code() + "\n</selected-jsx>";
            var prepared = resources;
            java.util.function.Supplier<CreateAgentRunner.AgentOutcome> run = () -> agent.run(workspace.path(),
                    task, prepared, request.previewImage(), projectId, request.sessionId(), request.requestId(), request.engineSelection());
            CreateAgentRunner.AgentOutcome outcome;
            if (Boolean.TRUE.equals(request.botDispatch())) {
                // 选区副本独立续接，工程检查只出建议，不绕过副本校验与原子写回。
                try (var bots = new BotTurn(workspace.path(), projectId, request, botTasks, prepared)) {
                    outcome = agent.withPersistentSession(workspace.path(), request.sessionId(), task, bots, run);
                }
            } else outcome = run.get();
            CreationCancellation.requireRunning();
            String updatedHash = ProjectWorktreeService.fingerprint(workspace.path());
            boolean changed = !preparedHash.equals(updatedHash);
            if (changed) {
                validateEditedSources(root, workspace.path(), targets);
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
                    outcome.hasConfig(), changed, expected, ProjectWorktreeService.fingerprint(root), -1);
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

    /** 对副本里所有已修改或新增的目标及关联 JSX/TSX 文件做路径与语法校验（允许同文件补充 import 与辅助代码）。 */
    private void validateEditedSources(Path root, Path workspace, Map<Path, List<BatchTarget>> targets) throws IOException {
        java.util.Set<Path> checked = new java.util.HashSet<>();
        for (var group : targets.values()) {
            var first = group.getFirst();
            Path candidate = file(workspace, first.target().file());
            String original = first.verified().content();
            String edited = read(candidate);
            if (!edited.equals(original)) inspector.validate(edited);
            checked.add(candidate.normalize());
        }
        try (var stream = Files.walk(workspace)) {
            for (Path candidate : stream.toList()) {
                if (!Files.isRegularFile(candidate, LinkOption.NOFOLLOW_LINKS)) continue;
                Path relative = workspace.relativize(candidate);
                String relStr = relative.toString().replace('\\', '/');
                if (!relStr.matches(".+\\.(tsx|jsx)")) continue;
                if (!ProjectSourceLayout.contains(relative)) continue;
                if (checked.contains(candidate.normalize())) continue;
                Path originalPath = root.resolve(relative);
                String edited = read(candidate);
                if (!Files.isRegularFile(originalPath, LinkOption.NOFOLLOW_LINKS)
                        || !edited.equals(read(originalPath))) {
                    inspector.validate(edited);
                }
            }
        }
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

    private static String batchTask(String instruction, List<CreateRequest.SourceNote> items) {
        StringBuilder task = new StringBuilder(instruction).append("\n\n精确修改目标（共 ").append(items.size())
                .append(" 处，序号与下面的修改要求、JSX 片段一一对应）。")
                .append("优先修改各段 JSX；如需在同文件补充 import、样式常量或辅助代码，可一并调整，其余无关内容保持原样。");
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
    private static ApiException overlap() { return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "source_target_invalid", "多个源码目标不能重复、相交或互相嵌套，请重新选择目标"); }
    private record Verified(String content, SourceTargetInspector.Span span) { }
    private record BatchTarget(SourceTarget target, Verified verified) { }
    public record Selection(String src, String fileHash) { }
    public record Resolved(String projectId, long baseVersion, String sourceHash, SourceTarget target) { }
}
