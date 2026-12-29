package com.fengmotion.server.render.service;

import com.fengmotion.server.common.ManagedPaths;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.service.ProjectFilmConfig;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.store.ProjectRepository;

import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * 视频预览区「渲染后播放」快速预渲染缓存服务。
 *
 * <p>手动 PREVIEW 与可抢占的 BACKGROUND 共享同一份工作稿缓存，写入项目
 * {@code .fengmotion/preview-renders/<hash16>.mp4}，不创建正式版本、不污染版本历史与源码指纹。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class PreviewRenderService {
    static final Path META_DIR = Path.of(".fengmotion");
    static final Path CACHE_DIR = Path.of(".fengmotion", "preview-renders");
    static final int MAX_CACHED_FILES = 3;
    private static final Pattern FILE_PATTERN = Pattern.compile("^[a-f0-9]{16}\\.mp4$");

    private final ProjectRepository projects;
    private final ProjectFilmConfig configs;
    private final ProjectFilmRenderer renderer;
    private final ProjectWorktreeService worktrees;
    private final ProjectOperationLock operations;

    private final Map<String, ActiveTask> active = new ConcurrentHashMap<>();
    private final Map<String, Status> lastOutcomes = new ConcurrentHashMap<>();
    // DELETE 可能先于对应的 POST 到达，保留最近的取消身份，跨项目互不影响。
    private record Scope(String projectId, String requestId) {}
    private final LinkedHashSet<Scope> cancelledRequests = new LinkedHashSet<>();
    private final Semaphore manualSlots = new Semaphore(2, true);
    private final Semaphore backgroundSlot = new Semaphore(1, true);
    private final ScheduledExecutorService monitor = Executors.newSingleThreadScheduledExecutor(
            Thread.ofPlatform().daemon().name("fm-preview-source-watch").factory());
    private boolean closed;

    /** 预渲染状态响应体。 */
    public record Status(
            String projectId,
            String state,
            String sourceHash,
            Integer progressPercent,
            String videoPath,
            Double durationSeconds,
            Integer width,
            Integer height,
            Integer fps,
            String error
    ) {}

    private static final class Submission {
        final boolean background;
        final Scope scope;
        volatile boolean cancelled;

        Submission(boolean background, String projectId, String requestId) {
            this.background = background;
            this.scope = new Scope(projectId, requestId);
        }
    }

    private static final class ActiveTask {
        final Submission submission;
        final String projectId;
        final String sourceHash;
        final String key;
        final Path root;
        final Path tmpFile;
        final ProjectOperationLock.Lease lease;
        Thread worker;
        boolean committed;
        volatile Integer progressPercent = 0;

        ActiveTask(String projectId, String sourceHash, String key, Path root, Path tmpFile,
                   ProjectOperationLock.Lease lease, Submission submission) {
            this.submission = submission;
            this.projectId = projectId;
            this.sourceHash = sourceHash;
            this.key = key;
            this.root = root;
            this.tmpFile = tmpFile;
            this.lease = lease;
        }
    }

    /** 查询当前项目工作稿的预渲染状态或缓存命中情况。 */
    public Status inspect(String projectId) {
        Path root = projectRoot(projectId);
        ActiveTask running = active.get(projectId);
        if (running != null && !running.submission.cancelled) {
            return renderingStatus(running);
        }
        ProjectWorktreeService.State state = worktrees.read(projectId);
        String hash = state.sourceHash();
        String key = hashKey(hash);
        if (hasCachedVideo(root, key)) {
            return readyStatus(projectId, hash, key, lastOutcomes.get(projectId));
        }
        Status last = lastOutcomes.get(projectId);
        if (last != null && hash.equals(last.sourceHash())
                && ("failed".equals(last.state()) || "cancelled".equals(last.state()))) {
            return last;
        }
        return new Status(projectId, "idle", hash, null, null, null, null, null, null, null);
    }

    /** 启动或复用当前工作稿的快速预渲染任务；缓存命中时直接返回 ready。 */
    public Status start(String projectId) {
        return start(new Submission(false, projectId, null), null);
    }

    public Status startBackground(String projectId, String expectedHash, String requestId) {
        validateRequestId(requestId);
        if (expectedHash != null && expectedHash.isBlank()) throw invalidRequest();
        return start(new Submission(true, projectId, requestId), expectedHash);
    }

    private Status start(Submission submission, String expectedHash) {
        String projectId = submission.scope.projectId();
        // 锁顺序固定为项目准入 → 预览状态。租约的获取、释放及工作稿查询均在状态锁外。
        ProjectOperationLock.Lease lease = submission.background
                ? operations.participateBackground(projectId, () -> preempt(submission))
                : operations.participateForeground(projectId);
        boolean handedOff = false;
        try {
            Path root = projectRoot(projectId);
            ProjectWorktreeService.State baseline = worktrees.read(projectId);
            if (baseline.operationBusy()) {
                throw new ApiException(HttpStatus.CONFLICT, "project_busy", "项目正在创作、出片或恢复，请完成后再渲染预览");
            }
            String sourceHash = baseline.sourceHash();
            if (expectedHash != null && !sourceHash.equals(expectedHash)) {
                throw new ApiException(HttpStatus.CONFLICT, "source_changed", "工作稿已变化，请重新读取后预渲染");
            }
            ProjectFilmConfig.FilmConfig config = configs.read(root);
            String key = hashKey(sourceHash);
            Path cacheDir = ensureCacheDir(root);

            synchronized (this) {
                if (closed || submission.cancelled || cancelledRequests.contains(submission.scope)) {
                    return cancelled(projectId, sourceHash);
                }
                if (hasCachedVideo(root, key)) {
                    Status ready = readyStatus(projectId, sourceHash, key, lastOutcomes.get(projectId));
                    lastOutcomes.put(projectId, ready);
                    return ready;
                }
                ActiveTask existing = active.get(projectId);
                if (existing != null) {
                    if (sourceHash.equals(existing.sourceHash) && submission.scope.equals(existing.submission.scope)) {
                        return renderingStatus(existing);
                    }
                    preempt(existing.submission);
                }

                Path tmpFile = cacheDir.resolve(".tmp-" + ProcessHandle.current().pid() + "-" + key + "-" + UUID.randomUUID() + ".mp4");
                ActiveTask task = new ActiveTask(projectId, sourceHash, key, root, tmpFile, lease, submission);
                active.put(projectId, task);
                lastOutcomes.remove(projectId);
                task.worker = Thread.ofVirtual().name("fm-preview-render-" + projectId)
                        .start(() -> runTask(task, config, cacheDir));
                handedOff = true;
                return renderingStatus(task);
            }
        } catch (IOException io) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "preview_render_io",
                    "无法准备预渲染缓存目录：" + io.getMessage());
        } finally {
            if (!handedOff) lease.close();
        }
    }

    public Status cancel(String projectId) {
        return cancel(projectId, false, null);
    }

    public Status cancelBackground(String projectId, String requestId) {
        validateRequestId(requestId);
        return cancel(projectId, true, requestId);
    }

    private static void validateRequestId(String requestId) {
        if (requestId != null && (requestId.isBlank() || requestId.length() > 128)) throw invalidRequest();
    }

    private static ApiException invalidRequest() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_preview_request", "预渲染请求身份或工作稿指纹无效");
    }

    private Status cancel(String projectId, boolean backgroundOnly, String requestId) {
        synchronized (this) {
            if (requestId != null) {
                cancelledRequests.addLast(new Scope(projectId, requestId));
                if (cancelledRequests.size() > 512) cancelledRequests.removeFirst();
            }
            ActiveTask task = active.get(projectId);
            if (task != null && (!backgroundOnly || task.submission.background)
                    && (requestId == null || requestId.equals(task.submission.scope.requestId()))) {
                preempt(task.submission);
                return lastOutcomes.get(projectId);
            }
        }
        return inspect(projectId);
    }

    private static Status cancelled(String projectId, String hash) {
        return new Status(projectId, "cancelled", hash, null, null, null, null, null, null, "已取消预渲染");
    }

    private synchronized void preempt(Submission submission) {
        String projectId = submission.scope.projectId();
        ActiveTask task = active.get(projectId);
        if (task != null && task.submission == submission && task.committed) return;
        submission.cancelled = true;
        if (task == null || task.submission != submission) return;
        lastOutcomes.put(projectId, cancelled(projectId, task.sourceHash));
        active.remove(projectId);
        task.worker.interrupt();
    }

    /** 解析并安全校验预渲染缓存视频文件路径。 */
    public Path resolveVideo(String projectId, String fileName) {
        if (fileName == null || !FILE_PATTERN.matcher(fileName).matches()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_preview_file", "无效的预渲染文件名");
        }
        Path root = projectRoot(projectId);
        Path meta = root.resolve(META_DIR);
        Path cacheDir = root.resolve(CACHE_DIR);
        Path target = cacheDir.resolve(fileName).normalize();
        if (Files.isSymbolicLink(meta) || Files.isSymbolicLink(cacheDir) || Files.isSymbolicLink(target)) {
            throw new ApiException(HttpStatus.FORBIDDEN, "preview_symlink_forbidden", "预渲染缓存路径不能是符号链接");
        }
        if (!target.startsWith(cacheDir.normalize()) || !Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS)
                || !Files.isReadable(target)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "preview_not_found", "预渲染缓存不存在或已清理");
        }
        return target;
    }

    private void runTask(ActiveTask task, ProjectFilmConfig.FilmConfig config, Path cacheDir) {
        boolean background = task.submission.background;
        Semaphore slots = background ? backgroundSlot : manualSlots;
        ScheduledFuture<?> watch = null;
        boolean acquired = false;
        try {
            slots.acquire();
            acquired = true;
            if (background) {
                if (!sourceCurrent(task)) return;
                watch = monitor.scheduleWithFixedDelay(() -> sourceCurrent(task), 1, 1, TimeUnit.SECONDS);
            }
            if (task.submission.cancelled) return;
            ProjectFilmRenderer.Result result = renderer.renderWithProgress(
                    task.root, config, task.tmpFile, background ? ProjectFilmRenderer.Quality.BACKGROUND
                            : ProjectFilmRenderer.Quality.PREVIEW,
                    pct -> task.progressPercent = Math.max(0, Math.min(100, pct)));
            if (task.submission.cancelled) return;
            if (!Files.isRegularFile(task.tmpFile, LinkOption.NOFOLLOW_LINKS) || Files.size(task.tmpFile) <= 0) {
                throw new IOException("预渲染未产出有效视频文件");
            }
            Path target = cacheDir.resolve(task.key + ".mp4");
            double fps = result.fps() > 0 ? result.fps() : config.fps();
            double durationSeconds = fps > 0 && result.durationInFrames() > 0
                    ? result.durationInFrames() / fps : 0d;
            Status ready = new Status(
                    task.projectId,
                    "ready",
                    task.sourceHash,
                    100,
                    videoPath(task.projectId, task.key),
                    durationSeconds > 0 ? durationSeconds : null,
                    result.width() > 0 ? result.width() : config.width(),
                    result.height() > 0 ? result.height() : config.height(),
                    fps > 0 ? (int) Math.round(fps) : config.fps(),
                    null);
            if (background) {
                if (!sourceCurrent(task)) return;
            } else if (!task.sourceHash.equals(ProjectWorktreeService.fingerprint(task.root))) {
                throw new IOException("预渲染期间源码已变化，请重新点击渲染播放");
            }
            // 取消、同源码重试与最终改名串行，旧回调无权覆盖新任务的文件或状态。
            synchronized (this) {
                if (task.submission.cancelled || active.get(task.projectId) != task) return;
                ManagedPaths.child(task.root, target);
                moveAtomically(task.tmpFile, target);
                task.committed = true;
                lastOutcomes.put(task.projectId, ready);
            }
            if (ManagedPaths.safe(task.root, cacheDir)) pruneOldCaches(cacheDir, target);
            log.info("预渲染完成：project={} key={} duration={}s", task.projectId, task.key,
                    String.format("%.2f", durationSeconds));
        } catch (InterruptedException stopped) {
            preempt(task.submission);
        } catch (Exception failure) {
            String message = failure.getMessage();
            if (message == null || message.isBlank()) message = "快速预渲染失败，请检查工作稿源码或重试";
            synchronized (this) {
                if (task.committed || !active.remove(task.projectId, task)) return;
                lastOutcomes.put(task.projectId, new Status(task.projectId, "failed", task.sourceHash, null, null,
                        null, null, null, null, message));
            }
            log.warn("预渲染失败：project={} key={} error={}", task.projectId, task.key, message);
        } finally {
            active.remove(task.projectId, task);
            if (watch != null) watch.cancel(false);
            Thread.interrupted();
            if (ManagedPaths.safe(task.root, task.tmpFile)) deleteQuietly(task.tmpFile);
            if (acquired) slots.release();
            task.lease.close();
        }
    }

    /** 不依赖渲染进度或前端轮询，排队后、渲染期间以及提交前均核对外部编辑。 */
    private boolean sourceCurrent(ActiveTask task) {
        if (task.submission.cancelled) return false;
        try {
            if (task.sourceHash.equals(ProjectWorktreeService.fingerprint(task.root))) return true;
        } catch (ApiException unreadable) {
            // 编辑器替换源码的间隙可能暂时不可读，按指纹失效处理。
        }
        preempt(task.submission);
        return false;
    }

    private Path projectRoot(String projectId) {
        Project project = projects.findById(projectId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
        String rootPath = project.rootPath();
        if (rootPath == null || rootPath.isBlank()) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "project_root_missing", "项目目录不存在");
        }
        Path root = Path.of(rootPath).toAbsolutePath().normalize();
        if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "project_root_missing", "项目目录不可访问");
        }
        return root;
    }

    private Path ensureCacheDir(Path root) throws IOException {
        Path meta = root.resolve(META_DIR);
        Path cacheDir = root.resolve(CACHE_DIR);
        if (!ManagedPaths.safe(root, cacheDir)) {
            throw new IOException("预渲染缓存目录不能是符号链接");
        }
        Files.createDirectories(cacheDir);
        return cacheDir;
    }

    private boolean hasCachedVideo(Path root, String key) {
        Path meta = root.resolve(META_DIR);
        Path cacheDir = root.resolve(CACHE_DIR);
        Path file = cacheDir.resolve(key + ".mp4");
        try {
            return !Files.isSymbolicLink(meta)
                    && !Files.isSymbolicLink(cacheDir)
                    && !Files.isSymbolicLink(file)
                    && Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)
                    && Files.size(file) > 0;
        } catch (IOException ignored) {
            return false;
        }
    }

    private Status renderingStatus(ActiveTask task) {
        return new Status(task.projectId, "rendering", task.sourceHash, task.progressPercent,
                null, null, null, null, null, null);
    }

    private Status readyStatus(String projectId, String sourceHash, String key, Status hint) {
        boolean same = hint != null && sourceHash.equals(hint.sourceHash()) && "ready".equals(hint.state());
        return new Status(
                projectId,
                "ready",
                sourceHash,
                100,
                videoPath(projectId, key),
                same ? hint.durationSeconds() : null,
                same ? hint.width() : null,
                same ? hint.height() : null,
                same ? hint.fps() : null,
                null);
    }

    private void pruneOldCaches(Path cacheDir, Path keep) {
        try (var stream = Files.list(cacheDir)) {
            List<Path> files = stream
                    .filter(p -> !Files.isSymbolicLink(p) && Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS))
                    .filter(p -> FILE_PATTERN.matcher(p.getFileName().toString()).matches())
                    .sorted(Comparator.comparingLong(PreviewRenderService::lastModifiedMillis).reversed())
                    .toList();
            for (int i = MAX_CACHED_FILES; i < files.size(); i++) {
                Path candidate = files.get(i);
                if (!candidate.equals(keep)) {
                    deleteQuietly(candidate);
                }
            }
        } catch (IOException ignored) {
            // 清理失败不影响当前预渲染可用性
        }
    }

    private static long lastModifiedMillis(Path path) {
        try {
            return Files.getLastModifiedTime(path, LinkOption.NOFOLLOW_LINKS).toMillis();
        } catch (IOException ignored) {
            return 0L;
        }
    }

    private static void moveAtomically(Path source, Path target) throws IOException {
        try {
            Files.move(source, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } catch (AtomicMoveNotSupportedException unsupported) {
            Files.move(source, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static void deleteQuietly(Path path) {
        if (path == null) return;
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) {
            // 忽略临时文件清理异常
        }
    }

    static String hashKey(String sourceHash) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            // seek-v3：修复 Canvas2D 连续渲染空清屏残影，升级缓存前缀以自动淘汰旧代理视频。
            digest.update("seek-v3:".getBytes(StandardCharsets.UTF_8));
            byte[] bytes = digest.digest((sourceHash == null ? "" : sourceHash).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(bytes).substring(0, 16);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static String videoPath(String projectId, String key) {
        return "/projects/" + projectId + "/preview-render/video/" + key + ".mp4";
    }

    @PreDestroy
    void shutdown() {
        synchronized (this) {
            closed = true;
            for (ActiveTask task : List.copyOf(active.values())) {
                preempt(task.submission);
            }
        }
        monitor.shutdownNow();
    }
}
