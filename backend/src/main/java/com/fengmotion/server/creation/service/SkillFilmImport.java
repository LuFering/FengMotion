package com.fengmotion.server.creation.service;

import java.io.IOException;
import com.fengmotion.server.common.ManagedPaths;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.ProcessOutput;
import com.fengmotion.server.project.domain.ProjectSceneVersion;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.service.ProjectSourceFingerprint;
import com.fengmotion.server.project.service.SceneCommitVerifier;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.project.store.ProjectSceneRepository;
import com.fengmotion.server.render.service.VideoTimeline;

import lombok.extern.slf4j.Slf4j;

/**
 * 把原生技能自己渲染、配好音的成片（如 music-mv 的 {@code mv-r1.mp4}）直接登记为项目版本。
 *
 * <p><strong>为什么需要</strong>：技能用自己的 {@code render_frames} + ffmpeg + {@code finalize_audio} 已经交付了成片，
 * 平台再要求套一层 Remotion iframe 重渲一遍，既多一步让模型做的事，也可能让字体、笔刷与逐帧画面跟技能的结果不一样。
 * 对齐 T3 Code：agent 做出来的文件就是成果，平台只负责把它记进版本历史。</p>
 *
 * <p><strong>边界</strong>：只由用户在界面上发起（模型不调用平台接口登记版本，这条不变）；文件必须在项目目录内、不是符号链接、
 * 是能被 ffprobe 读出规格的视频；复制到 {@code renders/} 再登记，之后技能改写原文件不影响已登记的版本。</p>
 */
@Slf4j
@Service
public class SkillFilmImport {
    static final long MAX_BYTES = 4L * 1024 * 1024 * 1024;
    private static final Pattern VIDEO = Pattern.compile(".+\\.(mp4|mov|m4v|webm)", Pattern.CASE_INSENSITIVE);
    /** 候选扫描跳过的目录：中间帧、平台产物、依赖与隐藏目录。 */
    private static final List<String> SKIP_DIRS = List.of("renders", "frames", "draft", "node_modules", "public", "src");
    private static final int MAX_CANDIDATES = 12;

    private final ProjectRepository projects;
    private final ProjectSceneRepository scenes;
    private final ProjectOperationLock operations;
    private final ObjectMapper json;
    private final String ffprobe;

    public SkillFilmImport(ProjectRepository projects, ProjectSceneRepository scenes, ProjectOperationLock operations,
                           ObjectMapper json, @Value("${fengmotion.asset.ffprobe:ffprobe}") String ffprobe) {
        this.projects = projects;
        this.scenes = scenes;
        this.operations = operations;
        this.json = json;
        this.ffprobe = ffprobe;
    }

    /** 一个可登记的技能成片候选。 */
    public record Candidate(String path, long sizeBytes, String modifiedAt) { }

    /** 登记结果。 */
    public record Imported(long version, String artifactPath, String sourcePath, int width, int height,
                           double fps, double durationSeconds) { }

    /**
     * 列出项目根及一层子目录里技能交付的视频（新的在前），供工作台展示「登记为版本」。
     * 不包含平台自己的 {@code renders/}、中间帧与源码目录。
     */
    public List<Candidate> candidates(String projectId) {
        try (var activity = operations.participate(projectId)) {
            Path root = root(projectId);
            List<Path> found = new ArrayList<>();
            try (var top = Files.list(root)) {
                for (Path entry : top.toList()) {
                    String name = entry.getFileName().toString();
                    if (name.startsWith(".") || Files.isSymbolicLink(entry)) continue;
                    if (Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS) && VIDEO.matcher(name).matches()) found.add(entry);
                    else if (Files.isDirectory(entry, LinkOption.NOFOLLOW_LINKS) && !SKIP_DIRS.contains(name)) {
                        try (var inner = Files.list(entry)) {
                            inner.filter(p -> !Files.isSymbolicLink(p) && Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS)
                                    && VIDEO.matcher(p.getFileName().toString()).matches()).forEach(found::add);
                        }
                    }
                }
            } catch (IOException failure) {
                throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "skill_film_scan_failed", "读取项目目录失败");
            }
            return found.stream()
                    .sorted(Comparator.comparing((Path p) -> lastModified(p)).reversed())
                    .limit(MAX_CANDIDATES)
                    .map(p -> new Candidate(root.relativize(p).toString().replace('\\', '/'), size(p), Instant.ofEpochMilli(lastModified(p)).toString()))
                    .toList();
        }
    }

    /**
     * 把项目里的一个技能成片登记为新版本。
     *
     * @param relativePath 项目相对路径（如 {@code mv-r1.mp4}）
     * @param baseVersion  用户看到的当前版本号；不一致时拒绝，避免覆盖别人刚出的版本
     */
    public Imported importFilm(String projectId, String relativePath, long baseVersion) {
        operations.acquire(projectId);
        try {
            Path root = root(projectId);
            Path source = resolveVideo(root, relativePath);
            var current = scenes.find(projectId).orElse(null);
            long version = current == null ? 0 : current.version();
            if (version != baseVersion) {
                throw new ApiException(HttpStatus.CONFLICT, "scene_version_conflict", "当前版本已变化，请刷新后再登记");
            }
            Spec spec = probe(source);
            Path renders = root.resolve("renders");
            if (!ManagedPaths.safe(root, renders)) throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "render_path_invalid", "渲染目录不能是符号链接");
            String ext = relativePath.substring(relativePath.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
            String fileName = "skill-" + Instant.now().toEpochMilli() + "-" + UUID.randomUUID() + "." + ext;
            Path output = renders.resolve(fileName);
            try {
                Files.createDirectories(renders);
                Path temp = Files.createTempFile(ManagedPaths.staging(root), ".skill-film-" + ProcessHandle.current().pid() + "-", ".tmp");
                try {
                    Files.copy(source, temp, StandardCopyOption.REPLACE_EXISTING);
                    Files.move(temp, output, StandardCopyOption.ATOMIC_MOVE);
                } finally {
                    Files.deleteIfExists(ManagedPaths.child(root, temp));
                }
                String artifact = "renders/" + fileName;
                int frames = Math.max(1, (int) Math.round(spec.durationSeconds() * spec.fps()));
                String sourceHash = ProjectSourceFingerprint.compute(root);
                VideoTimeline.write(json, output, artifact, null, frames, spec.fps(), sourceHash, false);
                ObjectNode film = json.createObjectNode().put("origin", "skill-film").put("skillFilmSource", relativePath)
                        .put("sourceHash", sourceHash);
                film.putObject("output").put("durationInFrames", frames).put("width", spec.width()).put("height", spec.height())
                        .put("fps", spec.fps()).put("renderMs", 0);
                Optional<Long> committed = SceneCommitVerifier.commit(scenes, projectId, baseVersion, film, artifact,
                        () -> scenes.commitWithSnapshot(projectId, baseVersion, film, null, "",
                                "登记技能成片 " + relativePath, artifact, ProjectSceneVersion.SOURCE_TASK, null));
                if (committed.isEmpty()) throw new ApiException(HttpStatus.CONFLICT, "scene_version_conflict", "项目在登记期间被更新了，本次未提交");
                log.info("技能成片已登记为版本：project={} source={} version={}", projectId, relativePath, committed.get());
                return new Imported(committed.get(), artifact, relativePath, spec.width(), spec.height(), spec.fps(), spec.durationSeconds());
            } catch (IOException failure) {
                try { VideoTimeline.discard(output); } catch (IOException ignored) { }
                throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "skill_film_import_failed", "复制成片失败：" + failure.getMessage());
            } catch (RuntimeException failure) {
                if (!SceneCommitVerifier.uncertain(failure)) {
                    try { VideoTimeline.discard(output); } catch (IOException ignored) { }
                }
                throw failure;
            }
        } finally {
            operations.release(projectId);
        }
    }

    record Spec(int width, int height, double fps, double durationSeconds) { }

    Spec probe(Path video) {
        Path output = null;
        Process process = null;
        try {
            output = Files.createTempFile("fm-skill-film-", ".json");
            process = new ProcessBuilder(ffprobe, "-v", "error", "-select_streams", "v:0",
                    "-show_entries", "stream=avg_frame_rate,width,height:format=duration", "-of", "json", video.toString())
                    .redirectOutput(output.toFile()).redirectError(ProcessBuilder.Redirect.DISCARD).start();
            if (!process.waitFor(30, java.util.concurrent.TimeUnit.SECONDS) || process.exitValue() != 0) throw unreadable();
            var doc = json.readTree(ProcessOutput.read(output, 65536));
            var stream = doc.path("streams").path(0);
            String[] ratio = stream.path("avg_frame_rate").asText("").split("/");
            double fps = ratio.length == 2 && Double.parseDouble(ratio[1]) != 0 ? Double.parseDouble(ratio[0]) / Double.parseDouble(ratio[1]) : 0;
            double seconds = doc.path("format").path("duration").asDouble(0);
            int width = stream.path("width").asInt(0), height = stream.path("height").asInt(0);
            if (!(fps >= 1 && fps <= 240) || !(seconds > 0) || width <= 0 || height <= 0) throw unreadable();
            return new Spec(width, height, Math.round(fps * 1000) / 1000.0, seconds);
        } catch (IOException | NumberFormatException failure) {
            throw unreadable();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw unreadable();
        } finally {
            ProcessOutput.terminate(process);
            if (output != null) try { Files.deleteIfExists(output); } catch (IOException ignored) { }
        }
    }

    private Path root(String projectId) {
        var project = projects.findById(projectId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
        if (project.rootPath() == null || project.rootPath().isBlank()) throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "项目还没有目录");
        try {
            return Path.of(project.rootPath()).toRealPath();
        } catch (IOException missing) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目目录不存在");
        }
    }

    static Path resolveVideo(Path root, String relativePath) {
        if (relativePath == null || relativePath.isBlank() || relativePath.contains("\\") || relativePath.indexOf('\0') >= 0
                || Path.of(relativePath).isAbsolute() || !VIDEO.matcher(relativePath).matches()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "只能登记项目里的视频文件（mp4 / mov / m4v / webm）");
        }
        Path video = root.resolve(relativePath).normalize();
        if (!video.startsWith(root) || video.startsWith(root.resolve("renders"))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "无效的成片路径");
        }
        if (Files.isSymbolicLink(video) || !Files.isRegularFile(video, LinkOption.NOFOLLOW_LINKS)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "找不到这个成片文件");
        }
        try {
            if (!video.toRealPath().startsWith(root)) throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "无效的成片路径");
            long size = Files.size(video);
            if (size <= 0 || size > MAX_BYTES) throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "成片文件为空或过大");
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "找不到这个成片文件");
        }
        return video;
    }

    private static ApiException unreadable() {
        return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "skill_film_unreadable", "读不出这个视频的规格（帧率、尺寸或时长），无法登记");
    }

    private static long lastModified(Path p) {
        try { return Files.getLastModifiedTime(p, LinkOption.NOFOLLOW_LINKS).toMillis(); } catch (IOException e) { return 0L; }
    }

    private static long size(Path p) {
        try { return Files.size(p); } catch (IOException e) { return 0L; }
    }
}
