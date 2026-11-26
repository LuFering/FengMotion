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
        assertTrue(Files.readString(dir.resolve("AGENTS.md")).startsWith("<!-- fengmotion:agent-guide:v10 -->"));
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
        assertTrue(guide.startsWith("<!-- fengmotion:agent-guide:v10 -->"));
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
        assertTrue(upgraded.startsWith("<!-- fengmotion:agent-guide:v10 -->"));
        assertTrue(upgraded.contains("回复里不要出现内部机制"));

        Path own = tempDir.resolve("p-own");
        Files.createDirectories(own);
        Files.writeString(own.resolve("AGENTS.md"), "# 我自己的约定\n");
        assertEquals(ProjectDirectoryService.GuideUpgrade.SKIPPED_USER_EDITED, service.upgradeAgentGuide(own, "p-own"));
    }
}
