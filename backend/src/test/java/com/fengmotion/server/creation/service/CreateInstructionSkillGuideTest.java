package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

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
        assertFalse(instruction.contains("多轨规则"), "镜头装配试点走自己的镜头清单，不混入多轨交付契约");
    }

    @Test
    @DisplayName("常规制作指令默认真实命名多轨、不造空轨假轨，旧工程多轨化与目标改稿保留其他层")
    void genericInstructionDefaultsToRealNamedTracksAndPreservesScopedEdits() {
        String built = CreateAgentRunner.buildInstruction("产品介绍", NONE, "", false, true, false);
        assertTrue(built.contains("多轨规则"));
        assertTrue(built.contains("<Sequence name=\"…\" from={…} durationInFrames={…}>"));
        assertTrue(built.contains("window.fengmotionTimeline"));
        assertTrue(built.contains("schemaVersion 1、timeUnit seconds"));
        assertTrue(built.contains("不要求也不生成空轨、空 Sequence、空 clips 或假轨"));
        assertTrue(built.contains("母带混音不拆假音轨"));
        assertTrue(built.contains("旧工程默认不改轨道结构；只有用户主动要求多轨化时才拆分或补声明"));
        assertTrue(built.contains("保持原画面内容、总时长、帧时序、叠放顺序与动画不变"));
        assertTrue(built.contains("目标改稿只改指定时间段/区域/JSX 片段"));
        assertTrue(built.contains("保留其他轨道、叠层、音频、字幕、样式与时间轴不动"));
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
    void externalSkillFlowAsksOnlyWhenInfoMissingInsteadOfForcingRemotionEntry() {
        String skillIntent = "先看看音频并按流程跟我确认细节。\n\n## 可用技能（FengMotion 内置与用户导入的成熟工作流，原文只读）\n| 技能 | 描述 | 入口 |\n| music-mv | MV | .fengmotion/skills/music-mv/SKILL.md |";
        String built = CreateAgentRunner.buildInstruction(skillIntent, NONE, "", false, true, false);
        assertTrue(CreateAgentRunner.isExternalSkillFlow(skillIntent));
        assertFalse(CreateAgentRunner.isExternalSkillFlow("做一个 10 秒产品介绍视频"));
        assertTrue(built.contains("只有确实缺少必要素材或信息、或需要用户在几个方向中选一个时才停下提问"));
        assertFalse(built.contains("不要越过停点"), "不再要求模型在技能停点停下等确认");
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
        assertTrue(built.contains("多轨规则"), "外部技能同样携带真实多轨约束");
        assertTrue(built.contains("不要求也不生成空轨"), "外部技能不得被要求制造空轨/假轨");
        assertFalse(built.contains("确保 src/index.tsx 里 registerRoot 注册了一个 Composition"));
        assertFalse(built.contains("源码里不再有起步骨架的占位标记 fengmotion:starter-placeholder"));
    }

    @Test
    @DisplayName("续轮环境变更感知：首次注入或变更时下发完整指引，未变化时仅保留单行索引")
    void resumedInstructionSendsFullEnvBriefOnlyWhenChanged(@TempDir Path tempDir) throws Exception {
        String envBrief = "# 已注入的外部环境上下文（只读）\n\n- 帧驱动 Remotion 界面 Demo\n";
        assertFalse(CreateAgentRunner.isEnvBriefUnchanged(tempDir, envBrief));
        assertFalse(CreateAgentRunner.isEnvBriefUnchanged(tempDir, ""));

        String changed = CreateAgentRunner.appendEnvToResumedInstruction("用户原话", envBrief, false);
        assertTrue(changed.contains("帧驱动 Remotion 界面 Demo"));
        assertFalse(changed.contains("清单见根目录"));

        Files.writeString(tempDir.resolve(com.fengmotion.server.project.service.ProjectEnvironmentService.BRIEF_FILE),
                envBrief, StandardCharsets.UTF_8);
        assertTrue(CreateAgentRunner.isEnvBriefUnchanged(tempDir, envBrief));

        String unchanged = CreateAgentRunner.appendEnvToResumedInstruction("用户原话", envBrief, true);
        assertTrue(unchanged.contains("environment-in-use.md"));
        assertFalse(unchanged.contains("帧驱动 Remotion 界面 Demo"));

        String updatedBrief = envBrief + "- 新增活体抓拍\n";
        assertFalse(CreateAgentRunner.isEnvBriefUnchanged(tempDir, updatedBrief));
        String updated = CreateAgentRunner.appendEnvToResumedInstruction("用户原话", updatedBrief, false);
        assertTrue(updated.contains("新增活体抓拍"));

        String none = CreateAgentRunner.appendEnvToResumedInstruction("用户原话", "", false);
        assertTrue(none.equals("用户原话"));
        assertTrue(CreateAgentRunner.appendEnvToResumedInstruction(null, envBrief, false) == null);
    }
}
