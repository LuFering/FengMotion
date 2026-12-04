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
        String built = CreateAgentRunner.buildInstruction(skillIntent, NONE, "", true, true, false);
        assertTrue(built.contains("严格遵循本轮所选技能（SKILL.md）的步骤顺序"));
        assertTrue(built.contains("立刻停下来向用户提问或展示成果"));
        assertTrue(built.contains("切忌强行把人物放大成超大写实侧脸近景"));
        assertTrue(built.contains("native-adapter --driver-file"));
        assertTrue(built.contains("技能自身的出图、试片与自检脚本照常可用"));
        assertFalse(built.contains("确保 src/index.tsx 里 registerRoot 注册了一个 Composition"));
        assertFalse(built.contains("源码里不再有起步骨架的占位标记 fengmotion:starter-placeholder"));
    }
}
