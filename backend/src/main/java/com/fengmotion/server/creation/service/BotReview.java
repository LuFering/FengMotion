package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.node.ObjectNode;

import javax.imageio.ImageIO;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.Base64;
import java.util.List;
import java.util.TreeSet;

/** 只保存实际出帧的首中尾缩略图。试渲临时目录由 RenderCheck 统一清理。 */
final class BotReview {
    private BotReview() {}

    static void thumbnails(Path dir, List<FrameAudit.Frame> frames, ObjectNode result) {
        result.remove("previews");
        if (frames.isEmpty() || !Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return;
        var samples = new TreeSet<>(List.of(0, frames.size()/2, frames.size()-1));
        try (var files = Files.list(dir)) {
            var images = files.filter(p -> Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS)).toList();
            for (int i : samples) {
                int frame = frames.get(i).frame();
                Path file = images.stream().filter(p -> p.getFileName().toString()
                        .matches("frame-0*" + frame + "\\.(?i:png|jpe?g)")).findFirst().orElse(null);
                if (file == null) continue;
                BufferedImage original = ImageIO.read(file.toFile());
                if (original == null) continue;
                double ratio = Math.min(240.0 / original.getWidth(), 160.0 / original.getHeight());
                var small = new BufferedImage(Math.max(1, (int)(original.getWidth()*ratio)),
                        Math.max(1, (int)(original.getHeight()*ratio)), BufferedImage.TYPE_INT_RGB);
                var g = small.createGraphics();
                try {
                    g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
                    g.drawImage(original, 0, 0, small.getWidth(), small.getHeight(), null);
                } finally { g.dispose(); }
                var encoded = new ByteArrayOutputStream();
                if (ImageIO.write(small, "jpg", encoded)) result.withArray("previews").addObject()
                        .put("frame", frame).put("jpeg", Base64.getEncoder().encodeToString(encoded.toByteArray()));
            }
        } catch (IOException unavailable) {
            // 可选缩略图不替代 FrameAudit 的完整性检查。
        }
        result.put("previewCount", result.path("previews").size());
    }
}
