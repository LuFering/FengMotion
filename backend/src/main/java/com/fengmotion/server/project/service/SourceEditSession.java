package com.fengmotion.server.project.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.List;
import java.util.function.BooleanSupplier;
import org.springframework.http.HttpStatus;
import com.fengmotion.server.common.ApiException;

public final class SourceEditSession implements AutoCloseable {
    private final ProjectSourceSnapshots snapshots;
    private final Path root;
    private final String expected;
    private final String baseline;
    private final ProjectSourceSnapshots.Workspace workspace;
    private final boolean direct;
    private boolean applied;
    /** 直接工作模式下，超时保稿等明确希望保留现场的场景可置为 true，避免 close() 自动回滚基线。 */
    private boolean keepUnappliedOnClose;
    /** 本轮产生真实源码改动且已登记为 Turn Checkpoint 时置为 true，close() 保留基线快照免于立即丢弃。 */
    private boolean retainBaselineOnClose;
    /** 预置文件放入后的指纹；没有预置时为 null。 */
    private String prepared;

    public static SourceEditSession open(ProjectSourceSnapshots snapshots, Path root, String expected) {
        return openInternal(snapshots, root, expected, false);
    }

    /**
     * 使用项目内固定路径工作区打开编辑会话，使底层引擎跨轮拥有稳定 {@code cwd} 以原生续接会话。
     */
    public static SourceEditSession openStable(ProjectSourceSnapshots snapshots, Path root, String expected) {
        return openInternal(snapshots, root, expected, true);
    }

    /**
     * 直接在真实项目目录工作（对齐 T3 Code 模型）：开工前先拍基线快照作为安全网，
     * 不再每轮全盘搬运临时副本，使三引擎跨轮拥有恒定的真实项目 {@code cwd}，并在取消或只读违约时一键回滚基线。
     */
    public static SourceEditSession openDirect(ProjectSourceSnapshots snapshots, Path root, String expected) {
        SourceWriteGuard.requireRecovered(root);
        Path normRoot = root.toAbsolutePath().normalize();
        String hash = expected == null ? ProjectWorktreeService.fingerprint(normRoot) : expected;
        String baseline = snapshots.captureVerified(normRoot, hash);
        return new SourceEditSession(snapshots, normRoot, hash, baseline, null, true);
    }

    private static SourceEditSession openInternal(ProjectSourceSnapshots snapshots, Path root, String expected, boolean stable) {
        SourceWriteGuard.requireRecovered(root);
        String hash = expected == null ? ProjectWorktreeService.fingerprintFresh(root) : expected;
        String baseline = snapshots.captureVerified(root, hash);
        ProjectSourceSnapshots.Workspace workspace = null;
        try {
            workspace = stable
                    ? snapshots.createStableWorkspace(root, baseline, hash)
                    : snapshots.createWorkspace(root, baseline, hash);
            for (String name : List.of("prompt.original.md", "corrections.md", "AGENTS.md", "skill-guide.md", "decisions.md", "lookdev-brief.md", "film-plan.md", "quality-bar.md")) {
                Path source = root.resolve(name);
                if (Files.isRegularFile(source, LinkOption.NOFOLLOW_LINKS) && Files.size(source) <= 1_048_576) Files.copy(source, workspace.path().resolve(name));
            }
            return new SourceEditSession(snapshots, root, hash, baseline, workspace, false);
        } catch (IOException | RuntimeException failure) {
            if (workspace != null) workspace.close();
            snapshots.discard(root, baseline);
            if (failure instanceof RuntimeException runtime) throw runtime;
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "source_workspace_failed", "无法准备源码候选副本");
        }
    }

    private SourceEditSession(ProjectSourceSnapshots snapshots, Path root, String expected, String baseline,
                              ProjectSourceSnapshots.Workspace workspace, boolean direct) {
        this.snapshots = snapshots;
        this.root = root;
        this.expected = expected;
        this.baseline = baseline;
        this.workspace = workspace;
        this.direct = direct;
    }

    public Path path() { return direct ? root : workspace.path(); }
    public Path projectRoot() { return root; }
    public String baselineRelative() { return baseline; }
    public ProjectSourceSnapshots snapshotStore() { return snapshots; }
    public boolean isDirect() { return direct; }
    public String beforeHash() { return expected; }

    /** 标记关闭时保留开工前基线快照，供 Turn Checkpoint Diff / Revert 使用。 */
    public void retainBaseline() { this.retainBaselineOnClose = true; }

    /**
     * 系统在 Agent 开工前往副本里放了文件（如用户上传的附件）后调用：记下此刻的指纹。
     * Agent 之后什么都没改时，副本只比原稿多了这些预置文件 —— 这不算用户要的改动，不写回、不出片。
     */
    public void markPrepared() {
        if (applied) throw new IllegalStateException("候选已应用");
        prepared = ProjectWorktreeService.fingerprint(path());
    }

    /** 标记关闭时不自动回滚未提交的直接改动（如超时保稿保留半成品）。 */
    public void keepOnClose() {
        this.keepUnappliedOnClose = true;
    }

    /** 将直接工作模式下的源码回滚到开工前基线快照（用于只读提问违约保护或失败/取消回滚）。 */
    public void rollbackToBaseline() {
        if (!direct || applied) return;
        String current = ProjectWorktreeService.fingerprintFresh(root);
        if (expected.equals(current)) return;
        try (var guard = SourceWriteGuard.acquire(root);
             var recovery = snapshots.restore(root, baseline, expected)) {
            recovery.commitAndDiscardBackup();
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "source_rollback_failed",
                    "无法回滚到开工前基线快照：" + failure.getMessage());
        }
    }

    public String apply(BooleanSupplier cancelled) {
        if (applied) throw new IllegalStateException("候选已应用");
        requireRunning(cancelled);
        String hash = ProjectWorktreeService.fingerprintFresh(path());
        if (direct) {
            if (hash.equals(expected) || hash.equals(prepared)) {
                applied = true;
                return hash;
            }
            applied = true;
            return hash;
        }
        if (hash.equals(expected) || hash.equals(prepared)) {
            if (!expected.equals(ProjectWorktreeService.fingerprintFresh(root))) throw new ApiException(HttpStatus.CONFLICT,
                    "source_changed", "执行期间工作稿已变化，未将旧候选当作当前结果");
            applied = true;
            return expected;
        }
        String candidate = snapshots.capture(root, path());
        try (var guard = SourceWriteGuard.acquire(root)) {
            requireRunning(cancelled);
            if (!expected.equals(ProjectWorktreeService.fingerprintFresh(root))) {
                throw new ApiException(HttpStatus.CONFLICT, "source_changed", "执行期间工作稿已变化，候选未应用，请重新核对");
            }
            try (var recovery = snapshots.restore(root, candidate, hash)) {
                requireRunning(cancelled);
                if (!hash.equals(ProjectWorktreeService.fingerprintFresh(root))) throw new ApiException(HttpStatus.CONFLICT, "source_changed", "候选应用期间源码变化，已尝试恢复原稿");
                recovery.commitAndDiscardBackup();
                applied = true;
                return hash;
            }
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "source_write_failed", "无法完成候选写回，请核对工程及恢复备份");
        } finally { snapshots.discard(root, candidate); }
    }

    private static void requireRunning(BooleanSupplier cancelled) {
        if (Thread.currentThread().isInterrupted() || cancelled.getAsBoolean()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "creation_cancelled", "执行已中断，候选未应用");
        }
    }

    @Override public void close() {
        if (direct && !applied && !keepUnappliedOnClose) {
            try { rollbackToBaseline(); } catch (RuntimeException ignored) { }
        }
        if (workspace != null) workspace.close();
        if (!retainBaselineOnClose) {
            snapshots.discard(root, baseline);
        }
    }
}
