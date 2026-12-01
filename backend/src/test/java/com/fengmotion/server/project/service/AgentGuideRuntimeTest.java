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
        assertTrue(guide.contains("依赖由 FengMotion 共享运行时提供"));
        assertTrue(guide.contains("`npm install`"));
        assertTrue(guide.contains("不要创建或链接 `node_modules`"));
        assertTrue(guide.contains("`compositionId`：与入口里 `registerRoot` 注册的 `<Composition id>` 完全一致"));
        assertTrue(guide.contains("不要**自己用 esbuild / webpack / Playwright"), "不要自建截帧工具");
    }

    @Test
    @DisplayName("最终回复面向创作者；检索不可用时如何表述")
    void replyIsForCreators() throws Exception {
        String guide = guide("p-reply");
        assertTrue(guide.contains("## 最终回复（写给创作者，不是开发者）"));
        assertTrue(guide.contains("画面里是什么"));
        assertTrue(guide.contains("没做到的地方"));
        assertTrue(guide.contains("回复里不要出现内部机制"));
        assertTrue(guide.contains("INDEX_NOT_READY"));
        assertTrue(guide.contains("这次没能参考素材库"));
    }

    @Test
    @DisplayName("v7 指引会被升级到 v9，配置变化后再次升级")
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
    @DisplayName("v9：回复里禁止提内部机制，不必声明没有连续审片")
    void v9ForbidsInternalMechanicsInReply() throws Exception {
        String guide = guide("p-v9");
        assertTrue(guide.startsWith(ProjectDirectoryService.GENERATED_MARKER));
        int reply = guide.indexOf("## 最终回复（写给创作者，不是开发者）");
        String section = guide.substring(reply, guide.indexOf("## 注意", reply));
        for (String word : new String[] {"静态帧", "源码提交", "后端校验", "占位标记", "入口文件", "Composition", "打包", "这份指引本身"}) {
            assertTrue(section.contains(word), "禁止清单应点名「" + word + "」");
        }
        assertTrue(section.contains("「这次只做了静态帧检查」"), "给出实测出现过的反例");
        assertTrue(section.contains("「源码已提交，是否出片由后端校验后决定」"));
        assertTrue(section.contains("不必声明「没有连续播放审片」"));
        assertTrue(section.contains("真的没做到"), "只在真没做到时说明");
        assertTrue(section.contains("最多一句「这次没能参考素材库」"));
        assertTrue(guide.contains("**不要在给用户的回复里提**看了几帧"), "静图段也要说明自检不进回复");
    }

    @Test
    @DisplayName("v8 指引升级到 v9；用户自维护的指引仍不覆盖")
    void v8GuideIsUpgradedToV9() throws Exception {
        Path dir = tempDir.resolve("p-v8");
        Files.createDirectories(dir);
        Files.writeString(dir.resolve("AGENTS.md"), "<!-- fengmotion:agent-guide:v8 --># 旧\n最终回复里可以说静态帧检查\n");
        assertEquals(ProjectDirectoryService.GuideUpgrade.UPDATED, service.upgradeAgentGuide(dir, "p-v8"));
        String upgraded = Files.readString(dir.resolve("AGENTS.md"));
        assertTrue(upgraded.startsWith(ProjectDirectoryService.GENERATED_MARKER));
        assertTrue(upgraded.contains("回复里不要出现内部机制"));

        Path own = tempDir.resolve("p-own");
        Files.createDirectories(own);
        Files.writeString(own.resolve("AGENTS.md"), "# 我自己的约定\n");
        assertEquals(ProjectDirectoryService.GuideUpgrade.SKIPPED_USER_EDITED, service.upgradeAgentGuide(own, "p-own"));
    }

    @Test
    @DisplayName("v12：动效组件包、版面规则；自检次数硬限制、需求清单与回复一致；素材段语义不变")
    void v12IntroducesKitLayoutHardBudgetAndRequirements() throws Exception {
        String guide = guide("p-v12");
        assertTrue(guide.startsWith(ProjectDirectoryService.GENERATED_MARKER));
        assertTrue(guide.contains("`@fengmotion/kit`"), "写明固定导入名");
        for (String component : new String[] {"CountUp", "BarChart", "LineChart", "TextReveal", "StaggerIn", "FeatureCard", "LogoReveal", "SceneSequence", "SafeArea"}) {
            assertTrue(guide.contains("`" + component), "组件表应列出 " + component);
        }
        assertTrue(guide.contains("先用组件包"), "数据/数字/Logo/卡片/转场优先用 kit");
        assertTrue(guide.contains("照常自己写"), "kit 不够时允许自己写");
        assertTrue(guide.contains("suffix:'%'"), "格式化后的百分号要原样出现（%% 转义）");
        assertTrue(guide.contains("`kit`：动效组件包版本"), "film.config.json 的 kit 字段");

        assertTrue(guide.contains("## 版面（画面饱满，不要缩在一角）"));
        assertTrue(guide.contains("不要把唯一的内容挤在左上角"));
        assertTrue(guide.contains("开场大字 110–150px"), "给出字号建议值");
        assertTrue(guide.contains("约 5%（1920 宽时 ≈96px）"), "给出安全区建议值");

        // v12：自检次数从建议改成硬限制，并要求对照需求清单、回复与工程一致。
        assertTrue(guide.contains("**自检次数是硬限制**"));
        assertTrue(guide.contains("每个任务最多 6 次") && guide.contains("最多 3 次"), "写明新建与修改类上限");
        assertTrue(guide.contains("退出码为 3"), "用完后命令的表现要写清");
        assertTrue(guide.contains("自检次数已用完：请按现有画面完成，并在回复里说明还有哪些已知问题"));
        assertTrue(guide.contains("不要删改 `.fengmotion/` 下的文件"), "不许绕过计数");
        assertFalse(guide.contains("最多 5 轮"), "旧的软预算说法已移除");
        assertTrue(guide.contains("没做到的地方"), "超预算时在回复里说明还差什么");
        assertTrue(guide.contains("`qa/requirements.json`"), "介绍需求清单");
        assertTrue(guide.contains("结尾必须停在 1/30"), "给出实测踩过的反例");
        int reply = guide.indexOf("## 最终回复（写给创作者，不是开发者）");
        String section = guide.substring(reply, guide.indexOf("## 注意", reply));
        assertTrue(section.contains("**回复要与工程一致**"));
        assertTrue(section.contains("先把这些常量读一遍再写"));
        assertTrue(section.contains("拿不准就不写具体秒数"));

        assertTrue(guide.contains("`resources-in-use.md`"), "素材段仍在");
        assertTrue(guide.contains("用 `staticFile()` 引用前要先复制进项目的 `public/`"), "素材段语义未改");
        assertFalse(guide.contains("%%"), "不应残留未格式化的 %%");
    }

    @Test
    @DisplayName("v18：原生技能保留页面、原配字体和完整制作链，通过显式异步 bridge 接入")
    void nativeSkillsKeepTheirOriginalPageAndWorkflow() throws Exception {
        configureRuntime();
        String guide = guide("p-native");
        assertEquals("<!-- fengmotion:agent-guide:v21 -->", ProjectDirectoryService.GENERATED_MARKER);
        assertTrue(guide.contains("## 叙事连贯性与反 PPT 制作红线"));
        assertTrue(guide.contains("单镜不得超过 12 秒"));
        assertTrue(guide.contains("禁止「剧本写动作、代码只推拉」"));
        assertTrue(guide.contains("video_rhythm.py"));
        assertTrue(guide.contains("window.fengmotionTimeline"));
        int nativeStart = guide.indexOf("### 原生 HTML / Canvas / DOM / React / GSAP 技能");
        int genericStart = guide.indexOf("### 其他通用 skill", nativeStart);
        assertTrue(nativeStart >= 0 && genericStart > nativeStart, "专用分支必须先于通用源码移植规则");
        String nativeGuide = guide.substring(nativeStart, genericStart);
        for (String required : new String[] {"保留它的原生页面和镜头", "references/", "template/", "scripts/", "音效", "检查清单",
                "public/native/", "src/native/", "NativeFilm", "timeUnit=\"seconds\"", "--profile music-mv", "--profile wallstreet-seek", "--profile guizang",
                "毫秒", "Promise", "music-mv", "wallstreet", "guizang", "真实 React", "GSAP", "allow-scripts", "allow-same-origin",
                "connect-src", "易失存储", "<Audio", "首帧", "中间帧", "末帧", "不能假成功"}) {
            assertTrue(nativeGuide.contains(required), "原生分支缺少：" + required);
        }
        assertFalse(nativeGuide.contains("把源码移植进本项目"));
        assertTrue(nativeGuide.contains("原配字体优先"));
        assertTrue(nativeGuide.contains("不适用于此分支"));
        assertTrue(nativeGuide.contains("--update"));
        assertTrue(guide.contains("/opt/fm app/remotion/kit/v2"));
        assertTrue(guide.contains("'/opt/fm app/node/bin/node' '/opt/fm app/remotion/kit/v2/native-adapter.mjs' --project . --source"));
        assertTrue(guide.contains("NativeScene.tsx"));
        assertTrue(guide.contains("旧 v1 工程确实要接原生页面 `NativeFilm`"));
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
}
