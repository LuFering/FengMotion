package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.skill.service.BuiltinSkills;
import com.fengmotion.server.skill.service.SkillCatalog;

/** 第九轮 N-SK-FLOW：RC12 人声视频按附件优先推口播；关键词只看用户原话；工程状态不带本机地址。 */
class RecommenderN9Test {

    private static SkillCatalog.AvailableSkill builtin(String slug, String name, String description) {
        String pkg = BuiltinSkills.PACKAGE_ID;
        return new SkillCatalog.AvailableSkill(pkg + ".0123456789ab", pkg, BuiltinSkills.SOURCE, "x",
                name, description, slug + "/SKILL.md", slug, true, 1, true);
    }

    private static final List<SkillCatalog.AvailableSkill> LISTED = List.of(
            builtin("fm-music-video", "音乐短片", "卡点 MV 歌 节拍 高潮"),
            builtin("fm-talking-video", "口播", "口播 字幕"),
            builtin("fm-promo-video", "产品宣传", "宣传片 产品"));

    @Test
    @DisplayName("RC12：上传人声视频、文字里出现「卡点」「高潮」「配乐」，仍推口播")
    void speechVideoBeatsMusicWords() {
        var signals = new SkillRecommender.Signals(false, true, true, false);
        var rec = SkillRecommender.recommend("剪一下，卡点一点，高潮部分加点配乐和节拍感", signals, LISTED).orElseThrow();
        assertEquals(SkillRecommender.Kind.TALKING, rec.kind());
        assertTrue(rec.skill().slug().startsWith("fm-talking-video"));
        assertTrue(rec.reason().contains("人声"));
    }

    @Test
    @DisplayName("RC12：用户单独给了音乐时不强推口播；Agent 的提问不算用户关键词")
    void agentQuestionsDoNotCount() {
        var both = new SkillRecommender.Signals(true, true, true, false);
        assertFalse(SkillRecommender.recommend("做个视频", both, LISTED)
                .map(r -> r.kind() == SkillRecommender.Kind.TALKING && r.reason().contains("按附件类型优先")).orElse(false));
        String text = "上一轮用户要求：\n做个视频\nAgent 上一轮的说明/问题：\n要不要卡点？高潮怎么处理？配乐用哪首歌？\n用户本轮补充：\n按推荐";
        assertFalse(SkillRecommender.userText(text).contains("卡点"));
        /* DirectionContext 的实际格式：「用户：…」「你的回复：…」 */
        String rounds = "## 此前的方向沟通\n\n### 第 1 轮\n用户：用这首歌做个视频\n你的回复：要不要卡点？\n高潮怎么处理？\n\n## 用户本轮的回答\n\n[form answers — direction]";
        assertFalse(SkillRecommender.userText(rounds).contains("卡点"), SkillRecommender.userText(rounds));
        assertTrue(SkillRecommender.userText(rounds).contains("这首歌"));
        assertTrue(SkillRecommender.recommend(text, new SkillRecommender.Signals(false, false, false, false), LISTED).isEmpty());
    }

    @Test
    @DisplayName("工程状态不写死 http://127.0.0.1:<端口>：只留相对路径")
    void loopbackStripped() throws Exception {
        assertEquals("见 /api/projects/p/artifacts/v3.mp4", UserWords.withoutLoopback("见 http://127.0.0.1:8092/api/projects/p/artifacts/v3.mp4"));
        var refs = new ObjectMapper().readTree("[{\"kind\":\"preview\",\"source\":{\"file\":\"http://localhost:5173/api/x.mp4\"}}]");
        assertEquals("/api/x.mp4", UserWords.withoutLoopback(refs).get(0).path("source").path("file").asText());
        assertEquals("https://example.com/a.mp4", UserWords.withoutLoopback("https://example.com/a.mp4"));
    }
}
