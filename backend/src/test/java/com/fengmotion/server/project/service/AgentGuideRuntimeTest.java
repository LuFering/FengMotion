package com.fengmotion.server.project.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.util.ReflectionTestUtils;

/**
 * v8 指引：起步骨架、共享依赖、静图自检与面向创作者的回复。
 *
 * <p>实测 v7 下一句简单需求耗时 730 秒：Agent 从零搭工程、为依赖做链接、
 * 自己拼打包与截图工具，最后回复写给开发者。这里钉住指引给出的替代路径。</p>
 */
@DisplayName("agent 指引 v8 运行时段落")
class AgentGuideRuntimeTest {

    private final ProjectDirectoryService service = new ProjectDirectoryService();

    @TempDir
    Path tempDir;

    private String guide(String name) throws Exception {
        Path dir = tempDir.resolve(name);
        service.create(dir);
        return Files.readString(dir.resolve("AGENTS.md"));
    }

    private void configureRuntime() {
        ReflectionTestUtils.setField(service, "remotionDir", "/opt/fm app/remotion");
        ReflectionTestUtils.setField(service, "nodeModules", "/opt/fm app/remotion/node_modules");
        ReflectionTestUtils.setField(service, "nodeBinary", "/opt/fm app/node/bin/node");
    }

    @Test
    @DisplayName("给出可直接执行的起步与静图命令（真实路径、带引号）")
    void commandsUseConfiguredRuntime() throws Exception {
        configureRuntime();
        String guide = guide("p-runtime");

        assertTrue(guide.contains("'/opt/fm app/node/bin/node' '/opt/fm app/remotion/project-starter.mjs' --project ."),
                "起步命令要用真实路径：" + guide);
        assertTrue(guide.contains("FENGMOTION_NODE_MODULES='/opt/fm app/remotion/node_modules' '/opt/fm app/node/bin/node' "
                + "'/opt/fm app/remotion/render-project.mjs' --project . --stills "), "静图命令要带依赖目录");
        assertTrue(guide.contains("--out-dir qa/passes/01"));
        assertTrue(guide.contains("fengmotion:starter-placeholder"), "要告诉 Agent 删掉占位标记才会出片");
    }

    @Test
    @DisplayName("运行时未配置时说人话，不给一条跑不通的命令")
    void missingRuntimeIsExplained() throws Exception {
        String guide = guide("p-no-runtime");
        assertTrue(guide.contains("未配置渲染运行时"));
        assertFalse(guide.contains("project-starter.mjs --project"));
    }

    @Test
    @DisplayName("写明依赖由共享运行时提供，禁止安装与链接")
    void dependenciesComeFromSharedRuntime() throws Exception {
        String guide = guide("p-deps");
        assertTrue(guide.contains("共享运行时提供"));
        assertTrue(guide.contains("`npm install`"));
        assertTrue(guide.contains("`node_modules`"));
        assertTrue(guide.contains("`compositionId`"));
    }

    @Test
    @DisplayName("最终回复面向创作者，不暴露内部工程细节")
    void replyIsForCreators() throws Exception {
        String guide = guide("p-reply");
        assertTrue(guide.contains("## 出片与回复"));
        assertTrue(guide.contains("面向创作者"));
        assertTrue(guide.contains("画面语言"));
        assertTrue(guide.contains("不暴露内部脚本/校验/文件路径"));
    }

    @Test
    @DisplayName("v7 指引会被升级到当前版本，配置变化后再次升级")
    void v7GuideIsUpgraded() throws Exception {
        Path dir = tempDir.resolve("p-v7");
        Files.createDirectories(dir);
        Files.writeString(dir.resolve("AGENTS.md"), "<!-- fengmotion:agent-guide:v7 --># 旧\n");

        assertEquals(ProjectDirectoryService.GuideUpgrade.UPDATED, service.upgradeAgentGuide(dir, "p-v7"));
        assertTrue(Files.readString(dir.resolve("AGENTS.md")).startsWith(ProjectDirectoryService.GENERATED_MARKER));
        assertEquals(ProjectDirectoryService.GuideUpgrade.CURRENT, service.upgradeAgentGuide(dir, "p-v7"));

        configureRuntime();
        assertEquals(ProjectDirectoryService.GuideUpgrade.UPDATED, service.upgradeAgentGuide(dir, "p-v7"),
                "运行时路径变了（如安装位置变化），指引里的命令要跟着更新");
    }

    @Test
    @DisplayName("路径里的单引号被正确转义")
    void shellQuoteEscapesQuotes() {
        assertEquals("'/a/it'\"'\"'s/node'", ProjectDirectoryService.shellQuote("/a/it's/node"));
    }

    @Test
    @DisplayName("v22：瘦身后仍保持精炼的创作者回复与提问约束")
    void v9ForbidsInternalMechanicsInReply() throws Exception {
        String guide = guide("p-v9");
        assertTrue(guide.startsWith(ProjectDirectoryService.GENERATED_MARKER));
        assertTrue(guide.contains("AskUserQuestion"));
        assertTrue(guide.contains("<question-form"));
        assertTrue(guide.contains("不暴露内部脚本/校验/文件路径"));
        assertTrue(guide.length() < 6000, "v22 瘦身后 AGENTS.md 应保持高信噪比精简篇幅，实际=" + guide.length());
    }

    @Test
    @DisplayName("v8 指引升级到当前版本；用户自维护的指引仍不覆盖")
    void v8GuideIsUpgradedToV9() throws Exception {
        Path dir = tempDir.resolve("p-v8");
        Files.createDirectories(dir);
        Files.writeString(dir.resolve("AGENTS.md"), "<!-- fengmotion:agent-guide:v8 --># 旧\n最终回复里可以说静态帧检查\n");
        assertEquals(ProjectDirectoryService.GuideUpgrade.UPDATED, service.upgradeAgentGuide(dir, "p-v8"));
        String upgraded = Files.readString(dir.resolve("AGENTS.md"));
        assertTrue(upgraded.startsWith(ProjectDirectoryService.GENERATED_MARKER));
        assertTrue(upgraded.contains("不暴露内部脚本/校验/文件路径"));

        Path own = tempDir.resolve("p-own");
        Files.createDirectories(own);
        Files.writeString(own.resolve("AGENTS.md"), "# 我自己的约定\n");
        assertEquals(ProjectDirectoryService.GuideUpgrade.SKIPPED_USER_EDITED, service.upgradeAgentGuide(own, "p-own"));
    }

    @Test
    @DisplayName("v22：保留动效组件包、截帧自检与资源用途边界")
    void v12IntroducesKitLayoutHardBudgetAndRequirements() throws Exception {
        String guide = guide("p-v12");
        assertTrue(guide.startsWith(ProjectDirectoryService.GENERATED_MARKER));
        assertTrue(guide.contains("`@fengmotion/kit`"), "写明固定导入名");
        for (String component : new String[] {"CountUp", "BarChart", "LineChart", "TextReveal", "StaggerIn", "FeatureCard", "LogoReveal", "SceneSequence", "SafeArea"}) {
            assertTrue(guide.contains("`" + component), "应列出 " + component);
        }
        assertTrue(guide.contains("`@fengmotion/kit`"));
        assertTrue(guide.contains("`resources-in-use.md`"));
        assertFalse(guide.contains("%%"), "不应残留未格式化的 %%");
    }

    @Test
    @DisplayName("v32：通用薄底座中立列出工具入口与 cel80/CINEMA3D，并禁止出片模式下重复自渲整片")
    void nativeSkillsKeepTheirOriginalPageAndWorkflow() throws Exception {
        configureRuntime();
        String guide = guide("p-native");
        assertEquals("<!-- fengmotion:agent-guide:v37 -->", ProjectDirectoryService.GENERATED_MARKER);
        assertTrue(guide.contains("review.mjs --from"));
        assertTrue(guide.contains("不限制具体框架"));
        assertTrue(guide.contains("registerHitRegions"));
        assertTrue(guide.contains("defineFilmManifest"));
        assertTrue(guide.contains("`three` / `simplex-noise` / `roughjs`"));
        assertTrue(guide.contains("preserveDrawingBuffer: true"));
        assertTrue(guide.contains("30 秒样片") && guide.contains("同步歌词"));
        assertTrue(guide.contains("每完成一幕") && guide.contains("DOM/SVG"));
        assertTrue(guide.contains("英雄帧（Lookdev"));
        assertTrue(guide.contains("lemo:*"));
        assertTrue(guide.contains("FilmPostCanvas"));
        assertTrue(guide.contains("CEL80.md"));
        assertTrue(guide.contains("createCinema3DEngine"));
        assertTrue(guide.contains("createCinema3DPost"));
        assertTrue(guide.contains("CINEMA3D.md"));
        assertTrue(guide.contains("不要运行不带 `--stills` 的 `render-project.mjs` 自行渲染整片 MP4"));
        assertFalse(guide.contains("worlds/"), "3D 片场方法论应归属 fm-cinema-3d 技能与 CINEMA3D.md，不应塞在通用 AGENTS.md");
        assertTrue(guide.contains("0.2s–0.4s 动作条"));
        assertTrue(guide.contains("按技能原文自身的步骤顺序与用户自然对话推进"));
        assertTrue(guide.contains("video_rhythm.py"));
        assertTrue(guide.contains("window.fengmotionTimeline"));
        assertTrue(guide.contains("NativeFilm"));
        assertTrue(guide.contains("allow-scripts"));
        assertTrue(guide.contains("<Audio"));
        assertTrue(guide.contains("/opt/fm app/remotion/kit/v2"));
        assertTrue(guide.contains("'/opt/fm app/node/bin/node' '/opt/fm app/remotion/kit/v2/native-adapter.mjs' --project . --source"));
    }

    @Test
    @DisplayName("v34：新制作默认真实命名多轨，不要求空轨/假轨；旧工程多轨化保持时序，目标改稿只改指定片段")
    void guideExplainsRealMultiTrackAndScopedEdits() throws Exception {
        String guide = guide("p-multitrack");
        assertTrue(guide.contains("## 真实多轨与改稿"));
        assertTrue(guide.contains("<Sequence name=\"背景\" from={…} durationInFrames={…}>"));
        assertTrue(guide.contains("稳定可辨的语义名"));
        assertTrue(guide.contains("不要求也不生成空轨、空 Sequence 或假轨"));
        assertTrue(guide.contains("单层或整片简单画面保留一条真实轨道即可"));
        assertTrue(guide.contains("最多 60 轨/400 片段"));
        assertTrue(guide.contains("旧工程默认不改轨道结构；只有用户主动要求多轨化时才拆分重构"));
        assertTrue(guide.contains("保持原画面内容、总时长、帧时序、叠放顺序与动画不变"));
        assertTrue(guide.contains("目标改稿只改指定时间段/区域/JSX 片段"));
        assertTrue(guide.contains("其他轨道、叠层、音频、字幕、样式与时间轴保持不动"));
        assertTrue(guide.contains("window.fengmotionTimeline"), "Remotion 指引也交代原生页面分支用真实 timeline 声明");
    }

    @Test
    @DisplayName("旧指引升级成原生技能 v18，重复升级不改文件")
    void v16GuideUpgradesToNativeSupport() throws Exception {
        Path dir = tempDir.resolve("p-v16");
        Files.createDirectories(dir);
        Files.writeString(dir.resolve("AGENTS.md"), "<!-- fengmotion:agent-guide:v16 --># 旧技能源码移植规则\n");
        assertEquals(ProjectDirectoryService.GuideUpgrade.UPDATED, service.upgradeAgentGuide(dir, "p-v16"));
        assertTrue(Files.readString(dir.resolve("AGENTS.md")).contains("NativeFilm"));
        assertEquals(ProjectDirectoryService.GuideUpgrade.CURRENT, service.upgradeAgentGuide(dir, "p-v16"));
    }

    @Test
    @DisplayName("v23：原生网页技能项目切到精简指引，不再注入 Remotion 起步/组件库/截帧自检/资源库与霓虹推荐")
    void nativeSkillProjectGetsSlimGuideWithoutRemotionNoise() throws Exception {
        configureRuntime();
        Path dir = tempDir.resolve("p-native-slim");
        Files.createDirectories(dir.resolve(".fengmotion/integrations"));
        Files.writeString(dir.resolve(".fengmotion/integrations/pkg.music.json"), "{\"spec\":{\"execution\":\"native-page\"}}");
        assertTrue(ProjectDirectoryService.isNativeSkillProject(dir));
        assertEquals(ProjectDirectoryService.GuideUpgrade.WRITTEN, service.upgradeAgentGuide(dir, "p-native-slim"));
        String guide = Files.readString(dir.resolve("AGENTS.md"));
        assertTrue(guide.startsWith(ProjectDirectoryService.GENERATED_MARKER + ProjectDirectoryService.NATIVE_PROFILE_MARKER));
        assertTrue(guide.contains("SKILL.md"));
        assertTrue(guide.contains("--driver-file .fengmotion/integrations/<技能>.driver.json"));
        assertTrue(guide.contains("NativeFilm"));
        assertFalse(guide.contains("由后端渲染你的工程"), "原生技能指引不应与技能自渲染成片条款冲突");
        assertTrue(guide.contains("照常按 `SKILL.md` 执行"));
        assertTrue(guide.contains(com.fengmotion.server.harness.client.DshNarration.GUIDE_HEADING));
        for (String noise : new String[]{"project-starter.mjs", "@fengmotion/kit`（", "render-project.mjs", "sketches/01",
                "$FENGMOTION_API_URL/assets", "/renders\"", "validate-shot-plan.mjs", "霓虹"}) {
            assertFalse(guide.contains(noise), "原生技能指引不应包含：" + noise);
        }
        assertTrue(guide.length() < 3500, "原生技能指引应保持精简，实际=" + guide.length());
        assertEquals(ProjectDirectoryService.GuideUpgrade.CURRENT, service.upgradeAgentGuide(dir, "p-native-slim"));
    }

    @Test
    @DisplayName("原生精简指引：默认声明真实命名轨道、不造空轨/假轨，旧工程多轨化与目标改稿保留其余层")
    void nativeGuideExplainsRealTracksWithoutEmptyOrFakeOnes() throws Exception {
        configureRuntime();
        Path dir = tempDir.resolve("p-native-tracks");
        Files.createDirectories(dir.resolve(".fengmotion/integrations"));
        Files.writeString(dir.resolve(".fengmotion/integrations/pkg.music.json"), "{\"spec\":{\"execution\":\"native-page\"}}");
        assertEquals(ProjectDirectoryService.GuideUpgrade.WRITTEN, service.upgradeAgentGuide(dir, "p-native-tracks"));
        String guide = Files.readString(dir.resolve("AGENTS.md"));
        assertTrue(guide.startsWith(ProjectDirectoryService.GENERATED_MARKER + ProjectDirectoryService.NATIVE_PROFILE_MARKER));
        assertTrue(guide.contains("## 真实多轨与改稿"));
        assertTrue(guide.contains("新制作默认把页面里可独立控制的叠层/分段"));
        assertTrue(guide.contains("window.fengmotionTimeline"));
        assertTrue(guide.contains("唯一稳定 `id` 与可辨 `name`"));
        assertTrue(guide.contains("同轨按时间不重叠且不越界"));
        assertTrue(guide.contains("不要求也不写空轨、空 clips 或假轨"));
        assertTrue(guide.contains("单层或无需分段时可省略元数据由默认整片轨呈现"));
        assertTrue(guide.contains("母带混音不拆假音轨"));
        assertTrue(guide.contains("旧工程默认保持现状，只有用户主动要求多轨化时才补声明"));
        assertTrue(guide.contains("保持原画面内容、总时长与帧时序不变"));
        assertTrue(guide.contains("目标改稿只改指定时间段/区域/片段"));
        assertTrue(guide.contains("保留其他轨道、叠层、音频、字幕、样式与时间轴不动"));
        assertTrue(guide.length() < 3500, "原生精简指引仍应保持精简，实际=" + guide.length());
    }

    @Test
    @DisplayName("原生精简指引一旦写入就保持，不被启动期升级改回通用版；显式指定原生时从通用版切过来")
    void nativeProfileIsStickyAndCanBeForced() throws Exception {
        Path dir = tempDir.resolve("p-force");
        service.create(dir);
        assertFalse(Files.readString(dir.resolve("AGENTS.md")).contains(ProjectDirectoryService.NATIVE_PROFILE_MARKER));
        assertEquals(ProjectDirectoryService.GuideUpgrade.UPDATED, service.upgradeAgentGuide(dir, "p-force", true));
        assertTrue(Files.readString(dir.resolve("AGENTS.md")).contains(ProjectDirectoryService.NATIVE_PROFILE_MARKER));
        assertEquals(ProjectDirectoryService.GuideUpgrade.CURRENT, service.upgradeAgentGuide(dir, "p-force"));
    }

    @Test
    @DisplayName("通用指引的提问示例不再替用户预设霓虹画风")
    void questionExampleNoLongerPresetsNeon() throws Exception {
        String guide = guide("p-q");
        assertTrue(guide.contains("<question-form"));
        assertFalse(guide.contains("霓虹"));
    }
}
