package com.fengmotion.server.render.service;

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
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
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
 * <p>使用 {@link ProjectFilmRenderer.Quality#PREVIEW} 将当前工作稿快速渲染到项目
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
    private final AtomicInteger threadSeq = new AtomicInteger(1);
    private final ExecutorService executor = Executors.newFixedThreadPool(2, r -> {
        Thread thread = new Thread(r, "fm-preview-render-" + threadSeq.getAndIncrement());
        thread.setDaemon(true);
        return thread;
    });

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

    private static final class ActiveTask {
        final String projectId;
        final String sourceHash;
        final String key;
        final Path root;
        final Path tmpFile;
        final ProjectOperationLock.Lease lease;
        volatile Thread worker;
        volatile boolean cancelled;
        volatile Integer progressPercent = 0;

        ActiveTask(String projectId, String sourceHash, String key, Path root, Path tmpFile,
                   ProjectOperationLock.Lease lease) {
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
        if (running != null && !running.cancelled) {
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
        ProjectOperationLock.Lease lease = operations.participate(projectId);
        boolean handedOff = false;
        try {
            Path root = projectRoot(projectId);
            ProjectWorktreeService.State baseline = worktrees.read(projectId);
            if (baseline.operationBusy()) {
                throw new ApiException(HttpStatus.CONFLICT, "project_busy", "项目正在创作、出片或恢复，请完成后再渲染预览");
            }
            String sourceHash = baseline.sourceHash();
            ProjectFilmConfig.FilmConfig config = configs.read(root);
            String key = hashKey(sourceHash);

            synchronized (this) {
                if (hasCachedVideo(root, key)) {
                    Status ready = readyStatus(projectId, sourceHash, key, lastOutcomes.get(projectId));
                    lastOutcomes.put(projectId, ready);
                    return ready;
                }
                ActiveTask existing = active.get(projectId);
                if (existing != null && !existing.cancelled) {
                    if (sourceHash.equals(existing.sourceHash)) {
                        return renderingStatus(existing);
                    }
                    cancelLocked(existing);
                }

                Path cacheDir = ensureCacheDir(root);
                Path tmpFile = cacheDir.resolve(".tmp-" + key + "-" + UUID.randomUUID() + ".mp4");
                ActiveTask task = new ActiveTask(projectId, sourceHash, key, root, tmpFile, lease);
                active.put(projectId, task);
                lastOutcomes.remove(projectId);
                executor.execute(() -> runTask(task, config, cacheDir));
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

    /** 取消当前项目的预渲染任务并中断底层渲染进程。 */
    public Status cancel(String projectId) {
        synchronized (this) {
            ActiveTask task = active.get(projectId);
            if (task != null) {
                String hash = task.sourceHash;
                cancelLocked(task);
                Status cancelled = new Status(projectId, "cancelled", hash, null, null, null, null, null, null,
                        "已取消预渲染");
                lastOutcomes.put(projectId, cancelled);
                return cancelled;
            }
        }
        return inspect(projectId);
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
        synchronized (this) {
            if (task.cancelled || active.get(task.projectId) != task) {
                deleteQuietly(task.tmpFile);
                task.lease.close();
                return;
            }
            task.worker = Thread.currentThread();
        }
        try {
            ProjectFilmRenderer.Result result = renderer.renderWithProgress(
                    task.root, config, task.tmpFile, ProjectFilmRenderer.Quality.PREVIEW,
                    pct -> task.progressPercent = Math.max(0, Math.min(100, pct)));
            if (task.cancelled || Thread.currentThread().isInterrupted()) {
                deleteQuietly(task.tmpFile);
                recordCancelledIfCurrent(task);
                return;
            }
            String afterHash = ProjectWorktreeService.fingerprint(task.root);
            if (!task.sourceHash.equals(afterHash)) {
                deleteQuietly(task.tmpFile);
                recordOutcomeIfCurrent(task, new Status(task.projectId, "failed", task.sourceHash, null, null,
                        null, null, null, null, "预渲染期间源码已变化，请重新点击渲染播放"));
                return;
            }
            if (!Files.isRegularFile(task.tmpFile, LinkOption.NOFOLLOW_LINKS) || Files.size(task.tmpFile) <= 0) {
                deleteQuietly(task.tmpFile);
                recordOutcomeIfCurrent(task, new Status(task.projectId, "failed", task.sourceHash, null, null,
                        null, null, null, null, "预渲染未产出有效视频文件"));
                return;
            }
            Path target = cacheDir.resolve(task.key + ".mp4");
            moveAtomically(task.tmpFile, target);
            pruneOldCaches(cacheDir, target);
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
            recordOutcomeIfCurrent(task, ready);
            log.info("预渲染完成：project={} key={} duration={}s", task.projectId, task.key,
                    String.format("%.2f", durationSeconds));
        } catch (Exception failure) {
            Thread.interrupted();
            deleteQuietly(task.tmpFile);
            if (task.cancelled) {
                recordCancelledIfCurrent(task);
            } else {
                String message = failure.getMessage();
                if (message == null || message.isBlank()) message = "快速预渲染失败，请检查工作稿源码或重试";
                log.warn("预渲染失败：project={} key={} error={}", task.projectId, task.key, message);
                recordOutcomeIfCurrent(task, new Status(task.projectId, "failed", task.sourceHash, null, null,
                        null, null, null, null, message));
            }
        } finally {
            synchronized (this) {
                task.worker = null;
                active.remove(task.projectId, task);
            }
            task.lease.close();
            Thread.interrupted();
        }
    }

    private void cancelLocked(ActiveTask task) {
        task.cancelled = true;
        active.remove(task.projectId, task);
        Thread worker = task.worker;
        if (worker != null) worker.interrupt();
        deleteQuietly(task.tmpFile);
    }

    private synchronized void recordCancelledIfCurrent(ActiveTask task) {
        Status prev = lastOutcomes.get(task.projectId);
        if (prev == null || task.sourceHash.equals(prev.sourceHash())) {
            lastOutcomes.put(task.projectId, new Status(task.projectId, "cancelled", task.sourceHash, null, null,
                    null, null, null, null, "已取消预渲染"));
        }
    }

    private synchronized void recordOutcomeIfCurrent(ActiveTask task, Status status) {
        if (!task.cancelled && active.get(task.projectId) == task) {
            lastOutcomes.put(task.projectId, status);
        }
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
        if (Files.isSymbolicLink(meta) || Files.isSymbolicLink(cacheDir)) {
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
            for (ActiveTask task : List.copyOf(active.values())) {
                cancelLocked(task);
            }
        }
        executor.shutdownNow();
    }
}
