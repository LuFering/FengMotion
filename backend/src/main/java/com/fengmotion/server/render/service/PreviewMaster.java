package com.fengmotion.server.render.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ManagedPaths;
import com.fengmotion.server.project.service.ProjectFilmConfig.FilmConfig;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** 只接受正式编码的完整预渲染。索引缺失或无法核验一律退回普通出片。 */
public final class PreviewMaster {
    private static final ObjectMapper JSON = new ObjectMapper();
    private PreviewMaster() {}

    static Path receipt(Path video) {
        return video.resolveSibling(video.getFileName() + ".json");
    }

    public static byte[] prepare(Path root, Path video, String hash, ProjectFilmRenderer.Result result) {
        if (result.finalProfile() == null) return null;
        try {
            var meta = JSON.createObjectNode().put("sourceHash", hash).put("profile", result.finalProfile())
                    .put("width", result.width()).put("height", result.height()).put("fps", result.fps())
                    .put("durationInFrames", result.durationInFrames());
            meta.set("sequences", result.sequences());
            meta.set("dependencies", result.dependencies());
            RenderResultValidation.require(meta, ManagedPaths.child(root, video));
            meta.put("sha256", digest(video));
            return JSON.writeValueAsBytes(meta);
        } catch (IOException | RuntimeException ignored) {
            return null;
        }
    }

    public static void publish(Path root, Path video, byte[] metadata) {
        Path tmp = null;
        try {
            Path target = ManagedPaths.child(root, receipt(video));
            Files.deleteIfExists(target);
            if (metadata == null) return;
            tmp = Files.createTempFile(target.getParent(), "master-", ".tmp");
            Files.write(tmp, metadata, LinkOption.NOFOLLOW_LINKS);
            Files.move(tmp, target, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException | RuntimeException ignored) {
            // 无法发布凭据不影响预览播放。
        } finally {
            discard(root, tmp);
        }
    }

    public static ProjectFilmRenderer.Result copyMatching(Path root, Path snapshot, String hash, FilmConfig config,
            ProjectFilmRenderer renderer, VideoTimelineProbe probe, Path output) {
        Path tmp = null;
        try {
            Path video = ManagedPaths.child(root, root.resolve(PreviewRenderService.CACHE_DIR)
                    .resolve(PreviewRenderService.hashKey(hash) + ".mp4"));
            Path receipt = ManagedPaths.child(root, receipt(video));
            if (!Files.isRegularFile(receipt, LinkOption.NOFOLLOW_LINKS) || Files.size(receipt) > 8_388_608) return null;
            var meta = JSON.readTree(Files.readAllBytes(receipt));
            RenderResultValidation.require(meta, video);
            if (!hash.equals(meta.path("sourceHash").textValue()) || config.width() != meta.path("width").intValue()
                    || config.height() != meta.path("height").intValue() || config.fps() != meta.path("fps").doubleValue()) return null;
            int frames = meta.path("durationInFrames").intValue();
            var declared = JSON.readTree(Files.readString(snapshot.resolve("film.config.json"))).get("durationInFrames");
            if (declared != null && (!declared.canConvertToExactIntegral() || declared.doubleValue() != frames)) return null;
            // 合成可能动态计算帧数。只选取快照的合成元数据，不逐帧渲染。
            var actual = renderer.inspectMeta(snapshot, config);
            if (actual.finalProfile() == null || !actual.finalProfile().equals(meta.path("profile").textValue())
                    || actual.width() != config.width() || actual.height() != config.height()
                    || actual.fps() != config.fps() || actual.durationInFrames() != frames
                    || actual.dependencies() == null || !actual.dependencies().equals(meta.get("dependencies"))) return null;
            tmp = Files.createTempFile(ManagedPaths.staging(root), "master-", ".mp4");
            Files.copy(video, tmp, StandardCopyOption.REPLACE_EXISTING, LinkOption.NOFOLLOW_LINKS);
            RenderResultValidation.require(meta, tmp);
            if (!digest(tmp).equals(meta.path("sha256").textValue())) return null;
            probe.verify(tmp, frames, actual.fps(), actual.width(), actual.height());
            Files.createDirectories(ManagedPaths.child(root, output.getParent()));
            Files.move(tmp, ManagedPaths.child(root, output), StandardCopyOption.ATOMIC_MOVE);
            return new ProjectFilmRenderer.Result(output, frames, actual.width(), actual.height(), actual.fps(),
                    meta.get("sequences"), actual.dependencies(), actual.finalProfile());
        } catch (IOException | RuntimeException unavailable) {
            return null;
        } finally {
            discard(root, tmp);
        }
    }

    private static String digest(Path file) throws IOException {
        try (var in = new DigestInputStream(Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS), MessageDigest.getInstance("SHA-256"))) {
            in.transferTo(OutputStream.nullOutputStream());
            return HexFormat.of().formatHex(in.getMessageDigest().digest());
        } catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    private static void discard(Path root, Path tmp) {
        if (tmp != null && ManagedPaths.safe(root, tmp)) {
            try { Files.deleteIfExists(tmp); } catch (IOException ignored) { }
        }
    }
}
