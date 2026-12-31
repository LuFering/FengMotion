package com.fengmotion.server.project.service;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.ManagedPaths;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** 恢复标记仅用于核对，绝不把标记内容当作删除路径。 */
@Slf4j
@Component
@RequiredArgsConstructor
public class ArtifactMaintenance {
    private static final String PENDING = ".fengmotion/pending-renders";
    private static final Map<String, Pattern> TEMP = Map.of(
            ".fengmotion/artifact-staging", Pattern.compile("[.](?:timeline|skill-film)-([1-9][0-9]*)-[0-9]+[.]tmp"),
            ".fengmotion/posters", Pattern.compile("[.]poster-([1-9][0-9]*)-[0-9]+[.]webp"),
            ".fengmotion/preview-renders", Pattern.compile("[.]tmp-([1-9][0-9]*)-[a-f0-9]{16}-[a-f0-9-]{36}[.]mp4"));
    private final JdbcTemplate jdbc;
    private final ProjectOperationLock operations;
    private final ProjectDirectoryService directories;

    public static Path begin(Path root, Path video, String snapshot) {
        try {
            Path folder = ManagedPaths.child(root, root.resolve(PENDING));
            Files.createDirectories(folder);
            Path marker = folder.resolve(video.getFileName() + ".pending");
            return Files.writeString(ManagedPaths.child(root, marker), snapshot,
                    java.nio.file.StandardOpenOption.CREATE_NEW, LinkOption.NOFOLLOW_LINKS);
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "render_failed", "无法登记出片恢复记录");
        }
    }

    public static void finish(Path root, Path marker) {
        if (marker == null) return;
        try { Files.deleteIfExists(ManagedPaths.child(root, marker)); }
        catch (IOException failure) { log.warn("出片恢复标记待核对"); }
    }

    @Value("${fengmotion.data-dir}")
    private String dataDir;

    @EventListener(ApplicationReadyEvent.class)
    public void startup() {
        // 后端退出时 Node/编码器可能仍然存活。故障遗留的整棵工作副本仅报告。
        Path data = Path.of(dataDir).toAbsolutePath().normalize();
        Path scratch = data.resolve("render-tmp");
        if (ManagedPaths.safe(data, scratch) && Files.isDirectory(scratch, LinkOption.NOFOLLOW_LINKS)) {
            try (var files = Files.newDirectoryStream(scratch, "*.partial")) {
                if (files.iterator().hasNext()) log.warn("渲染暂存区存在待核对副本，已保留");
            } catch (IOException failure) { log.warn("无法核对渲染暂存区"); }
        }
        record Entry(String id, String root) {}
        for (var entry : jdbc.query("SELECT id,root_path FROM projects WHERE archived=0 AND root_path IS NOT NULL",
                (rs, n) -> new Entry(rs.getString(1), rs.getString(2)))) {
            try { inspect(entry.id(), Path.of(entry.root()).toAbsolutePath().normalize()); }
            catch (IOException | RuntimeException failure) { log.warn("跳过无法安全核对的项目产物"); }
        }
    }

    void inspect(String id, Path root) throws IOException {
        if (directories.readIdentity(root).filter(id::equals).isEmpty()) return;
        try (var exclusive = operations.beginDeletion(id)) {
            inspectPending(id, root);
            long cutoff = System.currentTimeMillis() - Duration.ofDays(1).toMillis();
            for (String dir : List.of("renders", ".fengmotion/artifact-staging", ".fengmotion/posters", ".fengmotion/preview-renders",
                    ".fengmotion/source-snapshots")) {
                Path folder = root.resolve(dir);
                if (!ManagedPaths.safe(root, folder) || !Files.isDirectory(folder, LinkOption.NOFOLLOW_LINKS)) continue;
                try (var files = Files.newDirectoryStream(folder)) {
                    for (Path file : files) {
                        String name = file.getFileName().toString();
                        if (name.endsWith(".partial") || name.endsWith(".remotion-in-progress")) {
                            log.warn("发现未完成的渲染或快照，已保留待核对");
                            continue;
                        }
                        if (!TEMP.containsKey(dir)) continue;
                        var match = TEMP.get(dir).matcher(name);
                        if (!match.matches() || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)
                                || Files.getLastModifiedTime(file, LinkOption.NOFOLLOW_LINKS).toMillis() >= cutoff
                                || ProcessHandle.of(Long.parseLong(match.group(1))).isPresent()
                                || referenced(id, name) || active(id)) continue;
                        Files.deleteIfExists(ManagedPaths.child(root, file));
                    }
                }
            }
        }
    }

    private void inspectPending(String id, Path root) throws IOException {
        Path dir = root.resolve(PENDING);
        if (!ManagedPaths.safe(root, dir) || !Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return;
        try (var files = Files.newDirectoryStream(dir, "*.mp4.pending")) {
            for (Path file : files) {
                if (!file.getFileName().toString().matches("project-(?:element-)?[0-9]+-[a-f0-9-]{36}[.]mp4[.]pending")
                        || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) continue;
                String artifact = "renders/" + file.getFileName().toString().replaceFirst("[.]pending$", "");
                String snapshot = com.fengmotion.server.common.ProcessOutput.read(file, 512);
                if (active(id)) return;
                if (Boolean.TRUE.equals(jdbc.queryForObject("""
                        SELECT EXISTS(SELECT 1 FROM project_scene_versions WHERE project_id=? AND artifact_path=?
                        AND json_extract(film_json,'$.sourceSnapshot')=?)
                        """, Boolean.class, id, artifact, snapshot))) finish(root, file);
                else log.warn("出片未确认提交，保留成片、轨道和快照，待核对恢复标记");
            }
        }
    }

    private boolean active(String id) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(
                  SELECT 1 FROM tasks WHERE project_id=? AND status IN ('queued','running','building','cancelling')
                  UNION ALL SELECT 1 FROM workflow_creation_tasks WHERE project_id=? AND status IN ('queued','running','accepted','cancelling')
                  UNION ALL SELECT 1 FROM local_documents WHERE project_id=? AND deleted=0
                    AND json_extract(data,'$.state') IN ('accepted','queued','running','cancelling')
                  UNION ALL SELECT 1 FROM bot_tasks WHERE project_id=? AND deleted=0
                    AND json_extract(data,'$.state') IN ('accepted','queued','running','cancelling'))
                """, Boolean.class, id, id, id, id));
    }

    private boolean referenced(String id, String name) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                SELECT EXISTS(
                  SELECT 1 FROM project_scene_versions WHERE project_id=? AND (instr(artifact_path,?) OR instr(film_json,?))
                  UNION ALL SELECT 1 FROM project_scenes WHERE project_id=? AND instr(film_json,?)
                  UNION ALL SELECT 1 FROM tasks WHERE project_id=? AND (instr(artifact_path,?) OR instr(request_json,?))
                  UNION ALL SELECT 1 FROM workflow_creation_tasks WHERE project_id=? AND instr(artifact_path,?)
                  UNION ALL SELECT 1 FROM local_documents WHERE project_id=? AND instr(data,?)
                  UNION ALL SELECT 1 FROM bot_tasks WHERE project_id=? AND instr(data,?))
                """, Boolean.class, id, name, name, id, name, id, name, name, id, name, id, name, id, name));
    }

    public static String previewKey(String sourceHash) {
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

    public record CacheStats(long qaBytes, long previewBytes, long reclaimableBytes, long removedBytes) {}

    public CacheStats cache(String projectId, Path root, boolean clear) {
        try (var lease = clear ? operations.beginCacheCleanup(projectId) : operations.participate(projectId)) {
            if (directories.readIdentity(root).filter(projectId::equals).isEmpty()) {
                throw new ApiException(HttpStatus.CONFLICT, "project_identity_mismatch", "无法确认项目目录归属，未清理缓存");
            }
            if (clear && active(projectId)) {
                throw new ApiException(HttpStatus.CONFLICT, "project_busy", "项目仍有运行中的任务，请稍后清理");
            }
            String current = previewKey(ProjectWorktreeService.fingerprintFresh(root));
            long qa = 0, preview = 0;
            var passes = children(root, root.resolve("qa/passes")).stream()
                    .filter(p -> p.getFileName().toString().matches("[0-9]{1,4}") && Files.isDirectory(p, LinkOption.NOFOLLOW_LINKS))
                    .toList();
            Path latest = null;
            long newest = Long.MIN_VALUE;
            var frames = new java.util.ArrayList<Path>();
            for (Path pass : passes) {
                long modified = Long.MIN_VALUE;
                for (Path frame : children(root, pass)) {
                    if (!frame.getFileName().toString().matches("frame-[0-9]{1,7}[.](?i:png|jpe?g)|contact-sheet[.]jpg")
                            || !Files.isRegularFile(frame, LinkOption.NOFOLLOW_LINKS)) continue;
                    frames.add(frame);
                    modified = Math.max(modified, Files.getLastModifiedTime(frame, LinkOption.NOFOLLOW_LINKS).toMillis());
                }
                if (modified == Long.MIN_VALUE) continue;
                if (latest == null || modified > newest || modified == newest
                        && Integer.parseInt(pass.getFileName().toString()) > Integer.parseInt(latest.getFileName().toString())) {
                    latest = pass;
                    newest = modified;
                }
            }
            for (Path frame : frames) {
                if (frame.getParent().equals(latest)) continue;
                qa += measure(root, frame, clear);
            }
            long cutoff = System.currentTimeMillis() - Duration.ofDays(1).toMillis();
            for (Path video : children(root, root.resolve(".fengmotion/preview-renders"))) {
                String name = video.getFileName().toString();
                if (!name.matches("[a-f0-9]{16}[.]mp4([.]json)?") || name.startsWith(current)
                        || !Files.isRegularFile(video, LinkOption.NOFOLLOW_LINKS)
                        || Files.getLastModifiedTime(video, LinkOption.NOFOLLOW_LINKS).toMillis() >= cutoff) continue;
                preview += measure(root, video, clear);
            }
            return clear ? new CacheStats(0, 0, 0, qa + preview) : new CacheStats(qa, preview, qa + preview, 0);
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.CONFLICT, "cache_unavailable", "项目缓存正在变化或不可访问，请刷新后重试");
        }
    }

    private static List<Path> children(Path root, Path directory) throws IOException {
        if (!ManagedPaths.safe(root, directory) || !Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS)) return List.of();
        try (var stream = Files.list(directory)) {
            return stream.filter(file -> ManagedPaths.safe(root, file)).toList();
        }
    }

    private static long measure(Path root, Path file, boolean clear) throws IOException {
        var attrs = Files.readAttributes(ManagedPaths.child(root, file),
                java.nio.file.attribute.BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
        if (!attrs.isRegularFile()) return 0;
        if (clear) Files.delete(ManagedPaths.child(root, file));
        return attrs.size();
    }
}
