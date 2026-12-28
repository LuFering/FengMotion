package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.skill.service.BuiltinSkills;
import com.fengmotion.server.skill.service.SkillCatalog;

/** 第九轮 N-SK-FLOW：RC1 附件续带、RC3 必须已知项、自动推荐、需求核对新增项。 */
class SkillFlowN9Test {

    private static final ObjectMapper JSON = new ObjectMapper();

    private static JsonNode refs(String json) throws Exception {
        return JSON.readTree(json);
    }

    private static SkillCatalog.AvailableSkill skill(String slug, String name, String description, boolean builtin) {
        String pkg = builtin ? BuiltinSkills.PACKAGE_ID : "11111111-1111-4111-8111-111111111111";
        return new SkillCatalog.AvailableSkill(pkg + ".0123456789ab", pkg, builtin ? BuiltinSkills.SOURCE : "a/b", "x",
                name, description, slug + "/SKILL.md", slug, true, 1, builtin);
    }

    // ---------- RC1 ----------

    @Test
    @DisplayName("RC1：回答轮带了整片目标引用，上一轮的上传附件照样续带进本轮")
    void answerRoundKeepsPreviousUploads() throws Exception {
        JsonNode now = refs("[{\"kind\":\"project\",\"role\":\"target\",\"action\":\"workflow_modify\"}]");
        JsonNode before = refs("[{\"kind\":\"upload\",\"fileId\":\"f1\",\"purpose\":\"audio\"},{\"kind\":\"reference\",\"segmentId\":\"s\"}]");
        var carried = ProjectCreationService.carryUploads(now, before);
        assertEquals(1, carried.added());
        assertEquals(2, carried.references().size());
        assertEquals(1, ProjectCreationService.countUploads(carried.references()));
        assertEquals("f1", carried.references().get(1).path("fileId").asText());
        assertTrue(ProjectCreationService.shouldCarryPreviousUploads("awaiting_info"));
        assertTrue(ProjectCreationService.shouldCarryPreviousUploads("failed"));
        assertTrue(ProjectCreationService.shouldCarryPreviousUploads("cancelled"));
        assertTrue(ProjectCreationService.shouldCarryPreviousUploads("interrupted"));
        assertFalse(ProjectCreationService.shouldCarryPreviousUploads("rendered"));
    }

    @Test
    @DisplayName("RC1：本轮已带同一文件不重复；上一轮没有附件时原样返回")
    void carryIsIdempotent() throws Exception {
        JsonNode now = refs("[{\"kind\":\"upload\",\"fileId\":\"f1\",\"purpose\":\"audio\"}]");
        JsonNode before = refs("[{\"kind\":\"upload\",\"fileId\":\"f1\",\"purpose\":\"audio\"}]");
        assertEquals(0, ProjectCreationService.carryUploads(now, before).added());
        assertEquals(now, ProjectCreationService.carryUploads(now, refs("[]")).references());
        var fromNull = ProjectCreationService.carryUploads(null, before);
        assertEquals(1, fromNull.added());
        assertEquals(1, fromNull.references().size());
    }

    @Test
    @DisplayName("RC1：方向沟通文案按实际附件写，不再一律说「照常可用」")
    void directionNoteMatchesReality() {
        var round = new com.fengmotion.server.creation.store.CreationTaskStore.Record("r1", "p", "s", "m", "h",
                "awaiting_info", "awaiting_info", "用这首歌做个视频", "<question-form>…", null, null, null, true,
                java.time.Instant.now(), java.time.Instant.now());
        String none = DirectionContext.instruction(List.of(round), "[form answers — direction]\n- 画幅: 9:16", 0, 0);
        assertTrue(none.contains("**没有**任何上传附件"));
        assertFalse(none.contains("照常可用）"));
        String carried = DirectionContext.instruction(List.of(round), "[form answers — direction]", 1, 1);
        assertTrue(carried.contains("已随本轮带上"));
        assertTrue(carried.contains("必须真的用进成片"));
        assertFalse(carried.contains("这一轮必须开始制作，不要再提问"), "不应以正则强硬禁止多步技能后续正常提问");
    }

    // ---------- 推荐 ----------

    @Test
    @DisplayName("推荐：上传音频 → 音乐工作流；口播关键词 → 口播；宣传关键词 + 图片 → 产品；内置优先")
    void recommendsByTextAndAttachments() {
        var promo = skill("fm-promo-video", "产品宣传片工作流", "宣传片 卖点 价格", true);
        var music = skill("fm-music-video", "音乐短片工作流", "卡点 MV 音乐", true);
        var talking = skill("fm-talking-video", "口播视频工作流", "口播 字幕", true);
        var imported = skill("promo-video-maker", "promo-video-maker", "为产品制作宣传片", false);
        var listed = List.of(promo, music, talking, imported);

        var m = SkillRecommender.recommend("用这首歌做个视频", new SkillRecommender.Signals(true, false, false, false), listed);
        assertEquals("fm-music-video", m.orElseThrow().skill().slug());
        assertTrue(m.get().reason().contains("上传了音频"));

        var t = SkillRecommender.recommend("把这段口播剪一下，加字幕", new SkillRecommender.Signals(false, true, true, false), listed);
        assertEquals("fm-talking-video", t.orElseThrow().skill().slug());

        var p = SkillRecommender.recommend("给我的耳机做个宣传视频", new SkillRecommender.Signals(false, false, false, true), listed);
        assertEquals("promo-video-maker", p.orElseThrow().skill().slug(), "用户导入的同类技能优先于内置默认技能");
        var pBuiltinOnly = SkillRecommender.recommend("给我的耳机做个宣传视频", new SkillRecommender.Signals(false, false, false, true),
                List.of(promo, music, talking));
        assertEquals("fm-promo-video", pBuiltinOnly.orElseThrow().skill().slug(), "无导入同类技能时回落内置技能");

        assertTrue(SkillRecommender.recommend("做个视频", SkillRecommender.Signals.NONE, listed).isEmpty(), "信号不足不推荐");
        assertEquals(imported, SkillRecommender.recommend("产品宣传片", SkillRecommender.Signals.NONE, List.of(imported)).orElseThrow().skill());
    }

    @Test
    @DisplayName("推荐写进提示词，且自动选中后技能标注带上推荐与原因")
    void recommendationInPromptAndUsed(@org.junit.jupiter.api.io.TempDir java.nio.file.Path dir) throws Exception {
        var music = skill("fm-music-video", "音乐短片工作流", "卡点 MV 音乐", true);
        var plan = new SkillBrief.Plan(SkillBrief.Mode.AUTO, null, List.of(music))
                .withRecommendation(new SkillRecommender.Recommendation(music, SkillRecommender.Kind.MUSIC, "音乐短片类：上传了音频"));
        String block = SkillBrief.instructionBlock(plan);
        assertTrue(block.contains("参考建议：本次需求与「音乐短片工作流」"));
        assertFalse(block.contains("decisions.md"), "不再强制要求改选技能时在 decisions.md 写理由");
        assertTrue(block.contains("音乐短片工作流（内置）"));
        java.nio.file.Files.writeString(dir.resolve(SkillBrief.USED_FILE), "fm-music-video\n");
        var used = SkillBrief.settle(plan, null, dir, dir).orElseThrow();
        assertEquals("auto", used.mode());
        assertTrue(used.builtin());
        assertEquals("音乐短片工作流", used.recommended());
        var node = ProjectCreationService.withSkill(null, used);
        assertTrue(node.path("skill").path("matchedRecommendation").asBoolean());
        assertEquals("音乐短片类：上传了音频", node.path("skill").path("reason").asText());
    }

    // ---------- 需求核对新增项 ----------

    @Test
    @DisplayName("需求核对：用户给了歌而源码没挂 <Audio> → 未找到（会回灌）；挂上了 → 通过")
    void audioRequirement() {
        var req = RequirementChecks.extract(List.of("用这首歌做个视频"), true);
        assertTrue(req.items().stream().anyMatch(i -> RequirementChecks.AUDIO.equals(i.kind())));
        var silent = RequirementChecks.verify(req, RequirementChecks.normalize("export const A = () => <div/>"), null);
        assertTrue(silent.hasMissing());
        var ok = RequirementChecks.verify(req, RequirementChecks.normalize("<Audio src={staticFile('uploads/song.mp3')} />"), null);
        assertFalse(ok.missing().stream().anyMatch(l -> l.contains("音频")));
        /* 用户选了无声版：不再要求音频。 */
        var mute = RequirementChecks.extract(List.of("用这首歌做个视频", "[form answers — direction]\n- 声音: 无声版，之后再加音乐"), true);
        assertFalse(mute.items().stream().anyMatch(i -> RequirementChecks.AUDIO.equals(i.kind())));
    }

    @Test
    @DisplayName("需求核对：字幕 on/off 与「明确不要」的元素被提取；不要的元素只列出、不假装核对")
    void captionsAndExclusions() {
        var req = RequirementChecks.extract(List.of("把这段口播剪一下，加字幕，不要人名条"));
        assertTrue(req.items().stream().anyMatch(i -> RequirementChecks.CAPTIONS.equals(i.kind()) && "on".equals(i.value())));
        assertTrue(req.items().stream().anyMatch(i -> RequirementChecks.EXCLUDED.equals(i.kind())));
        var result = RequirementChecks.verify(req, RequirementChecks.normalize("<TikTokCaptions captions={c} />"), null);
        assertTrue(result.unverifiable().stream().anyMatch(l -> l.contains("人名条")));
        assertFalse(result.missing().contains("字幕可见"));
        var noText = RequirementChecks.extract(List.of("用这首歌做 MV，不要任何文字"));
        assertTrue(noText.items().stream().anyMatch(i -> i.label().contains("不出现任何文字")));
        var off = RequirementChecks.extract(List.of("不加字幕"));
        assertTrue(RequirementChecks.verify(off, RequirementChecks.normalize("useCaptions('captions/a.json')"), null).hasMissing());
    }
}
