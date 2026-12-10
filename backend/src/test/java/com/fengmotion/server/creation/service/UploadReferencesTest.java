package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.upload.service.UploadService;

class UploadReferencesTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @TempDir Path temp;
    private Path uploadRoot;
    private UploadReferences references;
    private ResourceContextBuilder builder;

    @BeforeEach
    void setUp() throws Exception {
        uploadRoot = Files.createDirectories(temp.resolve("uploads"));
        references = new UploadReferences(new UploadService(uploadRoot.toString()), null);
        builder = new ResourceContextBuilder(null, null, null, null, references);
    }

    private static byte[] png(int width, int height) throws Exception {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
        image.setRGB(0, 0, 0xFFFF8800);
        var out = new ByteArrayOutputStream();
        ImageIO.write(image, "png", out);
        return out.toByteArray();
    }

    private String stored(String extension, byte[] content) throws Exception {
        String id = UUID.randomUUID().toString();
        Files.write(uploadRoot.resolve(id + "." + extension), content);
        return id;
    }

    private static ObjectNode ref(String fileId, String name, String purpose) {
        ObjectNode node = JSON.createObjectNode();
        node.put("id", "upload:" + fileId);
        node.put("kind", "upload");
        node.put("role", "context");
        if (fileId != null) node.put("fileId", fileId);
        if (name != null) node.put("name", name);
        if (purpose != null) node.put("purpose", purpose);
        return node;
    }

    private static ArrayNode refs(ObjectNode... items) {
        ArrayNode array = JSON.createArrayNode();
        for (var item : items) array.add(item);
        return array;
    }

    private void assertInvalid(ArrayNode refs, String fragment) {
        var failure = assertThrows(ApiException.class, () -> builder.build(refs));
        assertEquals("reference_invalid", failure.getCode());
        assertEquals(400, failure.getStatus().value());
        assertTrue(failure.getMessage().contains(fragment), failure.getMessage());
    }

    @Test
    @DisplayName("校验：缺 fileId、格式不对、文件不存在都 400")
    void rejectsMissingOrUnknownFile() {
        assertInvalid(refs(ref(null, "logo.png", "visual")), "没有给出 fileId");
        assertInvalid(refs(ref("../../etc/passwd", "logo.png", "visual")), "格式不正确");
        assertInvalid(refs(ref(UUID.randomUUID().toString(), "logo.png", "visual")), "不存在");
    }

    @Test
    @DisplayName("校验：类型白名单外、内容与类型不符、用途不合法都 400")
    void rejectsWrongTypes() throws Exception {
        assertInvalid(refs(ref(stored("pdf", "%PDF-1.4".getBytes()), "brief.pdf", "visual")), "只支持");
        assertInvalid(refs(ref(stored("png", "not really a png".getBytes()), "fake.png", "visual")), "内容与类型不符");
        String image = stored("png", png(4, 4));
        assertInvalid(refs(ref(image, "logo.png", "decoration")), "用途只能是");
        assertInvalid(refs(ref(image, "logo.png", "audio")), "不能用作音频");
    }

    @Test
    @DisplayName("校验：超过数量上限、同一文件引用两次都 400")
    void rejectsOverLimitAndDuplicates() throws Exception {
        ObjectNode[] many = new ObjectNode[UploadReferences.MAX_UPLOADS + 1];
        for (int i = 0; i < many.length; i++) many[i] = ref(stored("png", png(2 + i, 2)), "logo" + i + ".png", "visual");
        assertInvalid(refs(many), "最多带");
        String image = stored("png", png(3, 3));
        assertInvalid(refs(ref(image, "a.png", "visual"), ref(image, "a.png", "visual")), "引用了两次");
    }

    @Test
    @DisplayName("解析：读出宽高、缺省用途按类型推断，此时还不复制")
    void resolvesFactsWithoutCopying() throws Exception {
        String image = stored("png", png(320, 180));
        var context = builder.build(refs(ref(image, "我的 Logo.png", null)));
        assertTrue(context.available());
        assertEquals(1, context.uploads().size());
        var pending = context.uploads().get(0);
        assertEquals("visual", pending.purpose());
        assertEquals(320, pending.width());
        assertEquals(180, pending.height());
        assertEquals("upload", context.resolved().get(0).kind());
    }

    @Test
    @DisplayName("放置：画面用途进 public/uploads，描述写清 staticFile 用法；仅参考进不写回的目录")
    void placesByPurposeAndDescribes() throws Exception {
        Path work = Files.createDirectories(temp.resolve("work"));
        String logo = stored("png", png(64, 64));
        String mood = stored("png", png(32, 16));
        var context = builder.build(refs(ref(logo, "Play Fast Logo!.png", "visual"), ref(mood, "情绪板.png", "reference")));
        var placed = UploadReferences.prepare(work, context);
        assertTrue(Files.isRegularFile(work.resolve("public/uploads/Play-Fast-Logo.png")));
        assertTrue(placed.description().contains("staticFile('uploads/Play-Fast-Logo.png')"), placed.description());
        assertTrue(placed.description().contains("<Img"), placed.description());
        assertTrue(placed.description().contains("64×64"), placed.description());
        assertTrue(placed.description().contains("必须真的出现在成片画面里"));
        assertTrue(placed.uploads().isEmpty());
        try (var listing = Files.list(work.resolve(UploadReferences.REFERENCE_DIR))) {
            String name = listing.findFirst().orElseThrow().getFileName().toString();
            assertTrue(name.startsWith("upload-") && name.endsWith(".png"), name);
        }
        assertFalse(Files.exists(work.resolve("public/uploads").resolve("upload-" + mood.substring(0, 8) + ".png")));
        assertTrue(placed.resolved().stream().anyMatch(r -> "public/uploads/Play-Fast-Logo.png".equals(r.path())));
    }

    @Test
    @DisplayName("去重：同内容复用已有文件（重放不重复复制），同名不同内容加后缀且不覆盖")
    void deduplicatesByContent() throws Exception {
        Path work = Files.createDirectories(temp.resolve("work"));
        String first = stored("png", png(10, 10));
        UploadReferences.prepare(work, builder.build(refs(ref(first, "logo.png", "visual"))));
        UploadReferences.prepare(work, builder.build(refs(ref(first, "logo.png", "visual"))));
        String copyOfFirst = stored("png", Files.readAllBytes(uploadRoot.resolve(first + ".png")));
        var reused = UploadReferences.prepare(work, builder.build(refs(ref(copyOfFirst, "other-name.png", "visual"))));
        assertTrue(reused.description().contains("uploads/logo.png"), reused.description());
        String different = stored("png", png(11, 10));
        var suffixed = UploadReferences.prepare(work, builder.build(refs(ref(different, "logo.png", "visual"))));
        assertTrue(suffixed.description().contains("uploads/logo-2.png"), suffixed.description());
        try (var listing = Files.list(work.resolve("public/uploads"))) {
            assertEquals(2, listing.count());
        }
        assertNotEquals(Files.size(work.resolve("public/uploads/logo.png")), -1);
    }

    @Test
    @DisplayName("越界：文件名里的路径成分被清掉；public/uploads 是符号链接时拒绝写入")
    void refusesPathEscapes() throws Exception {
        assertEquals("etc-passwd", UploadReferences.safeStem("../../etc/passwd.png", "0123456789"));
        assertEquals("upload-01234567", UploadReferences.safeStem("中文名.png", "0123456789"));
        Path work = Files.createDirectories(temp.resolve("work"));
        Path outside = Files.createDirectories(temp.resolve("outside"));
        Files.createDirectories(work.resolve("public"));
        Files.createSymbolicLink(work.resolve("public/uploads"), outside);
        var context = builder.build(refs(ref(stored("png", png(5, 5)), "logo.png", "visual")));
        var failure = assertThrows(ApiException.class, () -> UploadReferences.prepare(work, context));
        assertEquals("upload_place_failed", failure.getCode());
        try (var listing = Files.list(outside)) {
            assertEquals(0, listing.count());
        }
    }

    @Test
    @DisplayName("对话流：只提问时附件放进不写回的目录；放不进的如实写进说明而不报错")
    void chatAttachments() throws Exception {
        Path work = Files.createDirectories(temp.resolve("work"));
        ArrayNode attachments = JSON.createArrayNode();
        attachments.addObject().put("fileId", stored("png", png(8, 8))).put("name", "logo.png").put("mimeType", "image/png");
        attachments.addObject().put("fileId", stored("pdf", "%PDF".getBytes())).put("name", "brief.pdf");
        String note = references.placeChatAttachments(work, attachments, true);
        assertFalse(Files.exists(work.resolve("public/uploads")));
        assertTrue(note.contains(UploadReferences.REFERENCE_DIR + "/logo.png"), note);
        assertTrue(note.contains("brief.pdf") && note.contains("无法使用"), note);
        String edit = references.placeChatAttachments(work, attachments, false);
        assertTrue(Files.isRegularFile(work.resolve("public/uploads/logo.png")));
        assertTrue(edit.contains("staticFile('uploads/logo.png')"), edit);
    }

    @Test
    @DisplayName("没有上传引用时不改变既有行为")
    void noUploadsKeepsContext() {
        var context = builder.build(JSON.createArrayNode());
        assertEquals(ResourceContextBuilder.ResourceContext.EMPTY, context);
        assertEquals(context, UploadReferences.prepare(temp, context));
    }

    @Test
    @DisplayName("音频上传：放置后描述里带系统测得的节拍，证据摘要带 beats；分析器缺失时不写节拍")
    void audioUploadCarriesBeatAnalysis() throws Exception {
        String ffmpeg = System.getProperty("fengmotion.test.ffmpeg", "ffmpeg");
        Path sample = temp.resolve("beat.mp3");
        Process process = new ProcessBuilder(ffmpeg, "-nostdin", "-y", "-v", "error", "-f", "lavfi", "-i",
                "aevalsrc='sin(2*PI*1000*t)*exp(-30*mod(t,0.5))':s=44100:d=6", "-c:a", "libmp3lame", sample.toString())
                .redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start();
        org.junit.jupiter.api.Assumptions.assumeTrue(process.waitFor(30, java.util.concurrent.TimeUnit.SECONDS)
                && process.exitValue() == 0, "没有可用的 ffmpeg");
        String id = stored("mp3", Files.readAllBytes(sample));
        var analyzer = new com.fengmotion.server.asset.service.AudioBeatAnalyzer(ffmpeg, (Path) null, JSON);
        var withBeats = new ResourceContextBuilder(null, null, null, null,
                new UploadReferences(new UploadService(uploadRoot.toString()), null, analyzer));
        var context = withBeats.build(refs(ref(id, "节拍.mp3", "audio")));
        assertEquals("ok", context.uploads().get(0).beats().status());
        Path work = Files.createDirectories(temp.resolve("work-beat"));
        var placed = UploadReferences.prepare(work, context);
        assertTrue(placed.description().contains("约 120 BPM"), placed.description());
        /* 完整节拍进工程（摘要只列前 64 拍）：文件名与 public/uploads 的资产名一一对应，内容是全部拍点 */
        String asset = UploadReferences.stemOf(Path.of(placed.resolved().get(0).path()).getFileName().toString());
        Path beatFile = work.resolve("public/analysis/" + asset + ".beats.json");
        assertTrue(Files.isRegularFile(beatFile), "缺少 " + beatFile);
        var written = JSON.readTree(beatFile.toFile());
        assertEquals("beat-v1", written.path("version").asText());
        assertEquals(context.uploads().get(0).beats().beatsMs().size(), written.path("beatsMs").size());
        assertTrue(placed.description().contains("public/analysis/" + asset + ".beats.json"), placed.description());
        assertTrue(placed.description().contains("staticFile('analysis/" + asset + ".beats.json')"), placed.description());
        /* 重复放置内容不变：不重写（mtime 不变） */
        var mtime = Files.getLastModifiedTime(beatFile);
        UploadReferences.prepare(work, context);
        assertEquals(mtime, Files.getLastModifiedTime(beatFile));
        assertTrue(placed.description().contains("拍点（秒）：0.00, 0.50"), placed.description());
        var beats = placed.resolved().get(0).beats();
        assertEquals(120.0, beats.bpm(), 2.0);
        assertTrue(JSON.writeValueAsString(placed.resolved()).contains("\"beats\":{\"status\":\"ok\""));
        Path plainWork = Files.createDirectories(temp.resolve("work-plain"));
        var plain = UploadReferences.prepare(plainWork, builder.build(refs(ref(id, "节拍.mp3", "audio"))));
        assertFalse(plain.description().contains("BPM"), plain.description());
        assertFalse(Files.exists(plainWork.resolve("public/analysis")), "没有节拍分析时不该写节拍文件");
    }

    @Test
    @DisplayName("作为资料上传的字幕/歌词文件不向提示词注入 Remotion TikTokCaptions 上屏指令")
    void informationSubtitleDoesNotInjectRemotionCaptions() throws Exception {
        byte[] srt = "1\n00:00:01,000 --> 00:00:03,000\n第一句歌词\n".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        String id = stored("srt", srt);
        var context = builder.build(refs(ref(id, "lyrics.srt", "information")));
        Path work = Files.createDirectories(temp.resolve("work-sub-info"));
        var placed = UploadReferences.prepare(work, context, false);
        assertFalse(placed.description().contains("TikTokCaptions"), placed.description());
        assertFalse(placed.description().contains("useCaptions("), placed.description());
        assertFalse(placed.description().contains("@remotion/captions"), placed.description());
        assertFalse(placed.description().contains("createTikTokStyleCaptions"), placed.description());
        assertTrue(placed.description().contains("已解析字幕文件"), placed.description());
    }

    @Test
    @DisplayName("不同 fileId 但同内容同用途的重复上传在资源上下文中只保留一份描述与记录")
    void duplicateContentUploadsAreDeduplicatedInContext() throws Exception {
        byte[] srt = "1\n00:00:01,000 --> 00:00:03,000\n重复测试歌词\n".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        String id1 = stored("srt", srt);
        String id2 = stored("srt", srt);
        var context = builder.build(refs(
                ref(id1, "song.srt", "information"),
                ref(id2, "song.srt", "information")));
        Path work = Files.createDirectories(temp.resolve("work-dup"));
        var placed = UploadReferences.prepare(work, context, true);
        int first = placed.description().indexOf("用户上传的「song.srt」");
        int last = placed.description().lastIndexOf("用户上传的「song.srt」");
        assertTrue(first >= 0 && first == last, "同内容同用途的上传不应重复描述两次：\n" + placed.description());
        assertEquals(1, placed.resolved().size(), "resolved 列表也应按目标路径+用途去重");
    }
}
