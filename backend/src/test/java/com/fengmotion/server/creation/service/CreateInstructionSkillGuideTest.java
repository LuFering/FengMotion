package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 制作指令：先读指引，保留原生技能链路与平台出片职责。 */
class CreateInstructionSkillGuideTest {

    private static final ResourceContextBuilder.ResourceContext NONE = new ResourceContextBuilder.ResourceContext(false, "", List.of());

    @Test
    void shotDeliveryReplacesTheLegacyEntryInstruction() {
        String instruction = CreateAgentRunner.buildInstruction("图表科普", NONE, "", false, true, true);
        assertTrue(instruction.contains("shot-timeline-v1"));
        assertTrue(instruction.contains("src/shots/<sourceId>.tsx"));
        assertTrue(instruction.contains("独立放在 public/voiceover.wav"));
        assertFalse(instruction.contains("确保 src/index.tsx"));
    }

    @Test
    @DisplayName("有 skill-guide.md：指令里有读指引这一步；没有：不提")
    void mentionsGuideOnlyWhenPresent() {
        String with = CreateAgentRunner.buildInstruction(null, NONE, "", true, true);
        assertTrue(with.contains("再读 skill-guide.md"));
        assertTrue(with.contains("以原文和纠正为准"));
        assertTrue(with.contains("原生分支保留构建、素材分析和检查脚本"));
        assertFalse(with.contains("脚本一律不要执行"));
        assertTrue(with.contains("正式出片和版本登记仍由平台完成"));
        assertTrue(with.indexOf("再读 skill-guide.md") < with.indexOf("2. 修改 src/"), "读指引要在动手改源码之前");

        String without = CreateAgentRunner.buildInstruction(null, NONE, "", false, true);
        assertFalse(without.contains("skill-guide.md"));
        assertTrue(without.contains("\n2. 修改 src/"), "没有指引时第 2 步不能多出缩进");
    }

    @Test
    @DisplayName("交流方式：项目指引里已有就不重复；没有时拼进指令兜底")
    void narrationOnlyWhenGuideLacksIt() {
        String fallback = CreateAgentRunner.buildInstruction(null, NONE, "", false, false);
        assertTrue(fallback.contains("交流方式："));
        assertTrue(fallback.contains("按「工作阶段」交流"));

        String inGuide = CreateAgentRunner.buildInstruction(null, NONE, "", false, true);
        assertFalse(inGuide.contains("按「工作阶段」交流"));
    }

    @Test
    @DisplayName("命中外部技能流程时不再强塞 Remotion src/index.tsx 交付判据")
    void externalSkillFlowRespectsSkillCheckpointsInsteadOfForcingRemotionEntry() {
        String skillIntent = "先看看音频并按流程跟我确认细节。\n\n## 可用技能（FengMotion 内置与用户导入的成熟工作流，原文只读）\n| 技能 | 描述 | 入口 |\n| music-mv | MV | .fengmotion/skills/music-mv/SKILL.md |";
        String built = CreateAgentRunner.buildInstruction(skillIntent, NONE, "", false, true, false);
        assertTrue(CreateAgentRunner.isExternalSkillFlow(skillIntent));
        assertFalse(CreateAgentRunner.isExternalSkillFlow("做一个 10 秒产品介绍视频"));
        assertTrue(built.contains("完成本步真实产出后就停下展示成果或提问"));
        assertTrue(built.contains("保持同等的代码工艺与画面层次"));
        assertTrue(built.split("SKILL.md", -1).length - 1 <= 1, "首轮指令里不再反复重述「按 SKILL.md」（技能表与 AGENTS.md 已说明）");
        assertFalse(built.contains("中远景剪影"), "不应再由后端硬编码人物构图与景别限制");
        assertFalse(built.contains("切忌强行把人物放大"), "不应再反向限制人物特写/中近景表现");
        assertFalse(built.contains("再读 skill-guide.md"), "无 skill-guide.md 时绝不误拼旧指引与矛盾禁令");
        String withLegacyGuide = CreateAgentRunner.buildInstruction(skillIntent, NONE, "", true, true, false);
        assertFalse(withLegacyGuide.contains("再读 skill-guide.md"), "显式选了外部技能时，旧 skill-guide.md 的方法与禁令不再拼入");
        assertFalse(withLegacyGuide.contains("外部渲染脚本不要执行"));
        assertFalse(built.contains("native-adapter --driver-file"), "桥接改为可选，不再在交付要求里强制");
        assertTrue(built.contains("技能渲染并配好音的成片就是交付物"));
        assertTrue(built.contains("技能自身的出图、试片与自检脚本照常可用"));
        assertFalse(built.contains("确保 src/index.tsx 里 registerRoot 注册了一个 Composition"));
        assertFalse(built.contains("源码里不再有起步骨架的占位标记 fengmotion:starter-placeholder"));
    }
}
