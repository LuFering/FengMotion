package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.io.RandomAccessFile;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.zip.CRC32;

import static org.junit.jupiter.api.Assertions.*;

class BotAssetRepairTest {
    @TempDir Path temp;
    private Path root, scene, image, target;
    private final ObjectNode input = JsonNodeFactory.instance.objectNode();

    @BeforeEach void setUp() throws IOException {
        root = Files.createDirectory(temp.resolve("candidate"));
        scene = Files.createDirectory(root.resolve("src")).resolve("Scene.tsx");
        Files.writeString(scene, "export const Scene = () => <Img src={staticFile('images/hero.png')} />");
        image = Files.createDirectories(root.resolve("public/uploads")).resolve("hero.png");
        draw(image, "png", 0x0066ee);
        target = root.resolve("public/images/hero.png");
    }

    private void draw(Path path, String format, int color) throws IOException {
        var img = new BufferedImage(3, 2, BufferedImage.TYPE_INT_RGB);
        img.setRGB(0, 0, color);
        assertTrue(ImageIO.write(img, format, path.toFile()));
    }

    private ObjectNode repair() throws IOException { return BotAssetRepair.prepare(root, input); }

    @Test void pathsAndFingerprintsRequireExplicitUserOrCurrentVisualAttachment() {
        var empty = ResourceContextBuilder.ResourceContext.EMPTY;
        var type = com.fengmotion.server.common.ApiException.class;
        input.put("replacement", "uploads/hero.png");
        assertThrows(type, () -> BotAssetRepair.authorize(input, "找回丢失的图片", empty));
        assertThrows(type, () -> BotAssetRepair.authorize(input, "用 other/uploads/hero.png", empty));
        BotAssetRepair.authorize(input, "用 public/uploads/hero.png 补回", empty);
        for (String usage : List.of("visual", "reference", "information")) {
            var upload = new ResourceContextBuilder.ResolvedResource("upload", "u1", "图.png", usage, "public/uploads/hero.png", null, null);
            var context = new ResourceContextBuilder.ResourceContext(true, "", List.of(upload), List.of());
            if (usage.equals("visual")) BotAssetRepair.authorize(input, "请用这张附件补回", context);
            else assertThrows(type, () -> BotAssetRepair.authorize(input, "请用这张附件补回", context));
        }
        input.removeAll().put("expectedSha256", "a".repeat(64));
        assertThrows(type, () -> BotAssetRepair.authorize(input, "找回丢失的图片", empty));
        BotAssetRepair.authorize(input, "原件指纹为 " + "a".repeat(64), empty);
    }

    private void rejected() throws IOException {
        var issue = assertThrows(IOException.class, this::repair);
        assertFalse(issue.getMessage().isBlank());
        assertFalse(issue.getMessage().contains(temp.toString()));
        assertFalse(Files.exists(target));
        try (var entries = Files.list(root)) {
            assertFalse(entries.anyMatch(path -> path.getFileName().toString().startsWith(".asset-")));
        }
    }

    @Test void explicitReplacementRestoresReferencedImageWithoutChangingSourceOrOriginal() throws Exception {
        var original = Files.readAllBytes(image);
        var source = Files.readString(scene);
        input.put("missing", "public/images/hero.png").put("replacement", "public/uploads/hero.png");
        var result = repair();
        assertEquals("[\"public/images/hero.png\"]", result.path("changedFiles").toString());
        assertEquals("src/Scene.tsx", result.path("referencedBy").asText());
        assertEquals("replacement", result.path("match").asText());
        assertEquals(UploadReferences.sha256(image), result.path("sha256").asText());
        assertFalse(result.path("summary").asText().isBlank());
        assertFalse(result.toString().contains(root.toString()));
        assertArrayEquals(original, Files.readAllBytes(target));
        assertArrayEquals(original, Files.readAllBytes(image));
        assertEquals(source, Files.readString(scene));
        assertEquals(0x0066ee, ImageIO.read(target.toFile()).getRGB(0, 0) & 0xffffff);
        draw(image, "png", 0xff0000);
        assertThrows(IOException.class, this::repair);
        assertArrayEquals(original, Files.readAllBytes(target));
    }

    @Test void withNoFingerprintEvenASingleSameNameFileRequiresAChoice() throws Exception {
        var ask = repair();
        assertTrue(ask.get("question").asText().contains("images/hero.png"));
        assertEquals("uploads/hero.png", ask.get("choices").get(0).asText());
        assertFalse(ask.has("changedFiles"));
        assertFalse(Files.exists(target.getParent()));
        Files.delete(image);
        assertTrue(repair().path("choices").isEmpty());
        assertFalse(Files.exists(target.getParent()));
    }

    @Test void fingerprintSelectsTheOriginalInsteadOfTheSameNamePicture() throws Exception {
        Path other = Files.createDirectories(target.getParent()).resolve("原封面.PNG");
        draw(other, "png", 0x8833ff);
        String sha = UploadReferences.sha256(other);
        input.put("expectedSha256", sha.toUpperCase(Locale.ROOT));
        var result = repair();
        assertEquals("images/原封面.PNG", result.get("replacement").asText());
        assertEquals("expectedSha256", result.path("match").asText());
        assertEquals(sha, UploadReferences.sha256(target));
        assertNotEquals(sha, UploadReferences.sha256(image));
    }

    @Test void duplicateOriginalsRequireChoiceThenExplicitSelectionStillChecksHash() throws Exception {
        Path other = Files.copy(image, image.resolveSibling("replacement.png"));
        input.put("expectedSha256", UploadReferences.sha256(image));
        assertEquals(2, repair().path("choices").size());
        assertFalse(Files.exists(target.getParent()));
        input.put("replacement", "uploads/replacement.png");
        draw(other, "png", 0x123456);
        rejected();
        input.put("replacement", "uploads/hero.png");
        assertEquals(UploadReferences.sha256(image), repair().path("sha256").asText());
    }

    @Test void onlyLiteralCallsAreEligibleAndSeveralMissingTargetsAskBeforeWriting() throws Exception {
        Files.writeString(scene, """
                // staticFile('comment.png')
                /* staticFile('ignored.png') */
                const hint = "staticFile('snippet.png')";
                const sample = 'staticFile("documentation.png")';
                const key = `staticFile('inside-template.png')`;
                const dynamic = staticFile(`images/${name}.png`);
                const nested = foo.staticFile('unrelated.png');
                const helper = mystaticFile('unrelated.png');
                const assembled = staticFile('joined.png' + suffix);
                const existing = staticFile('uploads/hero.png');
                const captions = staticFile('captions/missing.json');
                const a = staticFile ( "images/hero.png" );
                const b = staticFile(`images/other.png`);
                """);
        input.put("replacement", "uploads/hero.png");
        var ask = repair();
        assertEquals("[\"images/hero.png\",\"images/other.png\"]", ask.get("choices").toString());
        assertFalse(Files.exists(target.getParent()));
        for (String name : List.of("comment", "ignored", "snippet", "documentation", "unrelated", "joined", "inside-template")) {
            input.put("missing", name + ".png");
            rejected();
        }
        input.put("missing", "images/hero.png");
        assertTrue(repair().has("summary"));
        assertFalse(Files.exists(target.resolveSibling("other.png")));
    }

    @Test void jpegAndGifRequireTheRightFormatAndAreDecoded() throws Exception {
        for (String format : List.of("jpg", "gif")) {
            String name = "封面." + (format.equals("jpg") ? "jpeg" : "gif");
            Files.writeString(scene, "const path = staticFile('" + name + "');");
            Path file = image.resolveSibling("new." + format);
            draw(file, format, 0x6699ff);
            input.put("replacement", "uploads/hero.png");
            rejected();
            input.put("replacement", "uploads/" + file.getFileName());
            assertEquals("public/" + name, repair().path("changedFiles").get(0).asText());
            assertEquals(-1, Files.mismatch(file, root.resolve("public/" + name)));
        }
    }

    @Test void rejectsEscapesUnrelatedTargetsNonImagesAndInvalidInputTypes() throws Exception {
        for (String path : List.of("../hero.png", "public/../hero.png", "uploads/./hero.png", "/hero.png",
                "uploads//hero.png", "uploads\\hero.png", "file:///hero.png", "C:/hero.png", "%2e%2e/hero.png",
                "public/.hidden/hero.png", "public/public/uploads/hero.png", "a.svg", "a.txt", "png", "")) {
            input.removeAll().put("missing", path).put("replacement", "uploads/hero.png");
            rejected();
            input.removeAll().put("replacement", path);
            rejected();
        }
        input.removeAll().put("replacement", 42);
        rejected();
        input.removeAll().put("expectedSha256", "not-a-digest");
        rejected();
        input.removeAll().put("expectedSha256", "a".repeat(64));
        rejected();
        input.removeAll().put("replacement", "uploads/hero.png").put("missing", "images/not-used.png");
        rejected();
    }

    @Test void linksAtSourceDestinationOrReferenceDoNotEscapeTheCandidate() throws Exception {
        var outside = Files.createDirectory(temp.resolve("other"));
        input.put("replacement", "uploads/hero.png");
        Files.createSymbolicLink(target.getParent(), outside);
        rejected();
        assertFalse(Files.exists(outside.resolve("hero.png")));
        Files.delete(target.getParent());
        Files.createSymbolicLink(root.resolve("src/other.ts"), scene);
        rejected();
        Files.delete(root.resolve("src/other.ts"));
        Path remote = Files.move(image, outside.resolve("remote.png"));
        Files.createSymbolicLink(image, remote);
        rejected();
        assertEquals(0x0066ee, ImageIO.read(remote.toFile()).getRGB(0, 0) & 0xffffff);
    }

    @Test void rejectsSpoofedTruncatedOversizedAndTooCostlyInputs() throws Exception {
        input.put("replacement", "uploads/hero.png");
        Files.writeString(image, "not an image");
        rejected();
        draw(image, "jpg", 0x3366ff);
        rejected();
        Files.write(image, new byte[]{(byte) 137, 'P', 'N', 'G', 13, 10, 26, 10});
        rejected();
        try (var sparse = new RandomAccessFile(image.toFile(), "rw")) {
            sparse.setLength(UploadReferences.MAX_BYTES + 1);
        }
        rejected();
        draw(image, "png", 0xffffff);
        assertTrue(Files.size(image) < UploadReferences.MAX_BYTES);
        Files.writeString(scene, "staticFile('images/hero.png')" + " ".repeat(1 << 20));
        rejected();
    }

    @Test void checksImageDimensionsBeforeAllocatingTheBitmap() throws Exception {
        // 只改 IHDR 的宽高和校验值，大图不能进入像素解码。
        var png = Files.readAllBytes(image);
        var data = ByteBuffer.wrap(png);
        data.putInt(16, 4097).putInt(20, 4096);
        var checksum = new CRC32();
        checksum.update(png, 12, 17);
        data.putInt(29, (int) checksum.getValue());
        Files.write(image, png);
        input.put("replacement", "uploads/hero.png");
        assertTrue(assertThrows(IOException.class, this::repair).getMessage().contains("像素"));
        assertFalse(Files.exists(target.getParent()));
    }

    @Test void rejectsIncompleteSearchWhenSourceOrCandidateBudgetIsExceeded() throws Exception {
        for (int i = 0; i < 4; i++) {
            try (var sparse = new RandomAccessFile(image.resolveSibling(i + ".png").toFile(), "rw")) {
                sparse.setLength(UploadReferences.MAX_BYTES);
            }
        }
        assertTrue(assertThrows(IOException.class, this::repair).getMessage().contains("合计"));
        var refs = new StringBuilder();
        for (int i = 0; i < 513; i++) refs.append("staticFile('").append(i).append(".png');");
        Files.writeString(scene, refs);
        assertTrue(assertThrows(IOException.class, this::repair).getMessage().contains("引用"));
        assertFalse(Files.exists(target.getParent()));
    }

    @Test void interruptedWorkerPublishesNothing() throws Exception {
        input.put("replacement", "uploads/hero.png");
        Thread.currentThread().interrupt();
        try {
            assertThrows(InterruptedIOException.class, this::repair);
        } finally {
            Thread.interrupted();
        }
        assertFalse(Files.exists(target.getParent()));
    }
}
