package com.fengmotion.server.project.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.store.ProjectRepository;

class ProjectEnvironmentServiceTest {

    @TempDir
    Path tempDir;

    private record Fixture(ProjectEnvironmentService service, Path projectRoot, Path uiSource, Path blenderSource, Path figmaSource) {}

    private Fixture createFixture() throws Exception {
        Path projectRoot = tempDir.resolve("proj");
        Files.createDirectories(projectRoot.resolve("src"));
        Files.writeString(projectRoot.resolve("src/index.tsx"), "export const a = 1;\n");

        Path uiSource = tempDir.resolve("sample-app");
        Files.createDirectories(uiSource.resolve("frontend/src/styles"));
        Files.createDirectories(uiSource.resolve("frontend/src/features/workbench"));
        Files.createDirectories(uiSource.resolve("frontend/public/assets/brand"));
        Files.createDirectories(uiSource.resolve("frontend/node_modules/react"));
        Files.createDirectories(uiSource.resolve("frontend/dist"));
        Files.writeString(uiSource.resolve("frontend/package.json"), "{\"name\":\"sample-ui\",\"dependencies\":{\"react\":\"^19.0.0\"}}");
        Files.writeString(uiSource.resolve("frontend/src/styles/tokens.css"),
                ":root {\n  --bg: #0f1115;\n  --acc: #4f7cff;\n  --tx: #f3f5f8;\n}\n[data-theme=\"light\"] {\n  --bg: #ffffff;\n}\n");
        Files.writeString(uiSource.resolve("frontend/src/features/workbench/WorkbenchTopBar.tsx"),
                "export function WorkbenchTopBar() { return <header aria-label=\"编辑台工具\">TopBar</header> }\n");
        Files.write(uiSource.resolve("frontend/public/assets/brand/sample-logo.png"),
                new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0});
        Files.writeString(uiSource.resolve("frontend/node_modules/react/index.js"), "module.exports = {};\n");
        Files.writeString(uiSource.resolve("frontend/dist/app.js"), "console.log('built')\n");

        Path blenderSource = tempDir.resolve("studio-scene");
        Files.createDirectories(blenderSource);
        Files.writeString(blenderSource.resolve("hero.blend"), "BLENDER-FAKE-HEADER");
        Files.writeString(blenderSource.resolve("notes.md"), "# 镜头灯光说明\n主光 45 度暖色。\n");

        Path figmaSource = tempDir.resolve("design-tokens");
        Files.createDirectories(figmaSource);
        Files.writeString(figmaSource.resolve("tokens.json"),
                "{\"color\":{\"primary\":{\"$type\":\"color\",\"$value\":\"#3B8CF8\"}}}");

        Project project = mock(Project.class);
        when(project.rootPath()).thenReturn(projectRoot.toString());
        ProjectRepository repo = mock(ProjectRepository.class);
        when(repo.findById("p1")).thenReturn(Optional.of(project));

        return new Fixture(new ProjectEnvironmentService(repo), projectRoot, uiSource, blenderSource, figmaSource);
    }

    @Test
    void injectsProductUiWithBrandAssetsStructuredDocsAndStableFingerprint() throws Exception {
        Fixture f = createFixture();
        String hashBefore = ProjectSourceFingerprint.compute(f.projectRoot());
        assertEquals("", ProjectEnvironmentService.buildPromptBrief(f.projectRoot()));

        var probe = f.service().probe(f.uiSource().toString(), "auto");
        assertEquals("product-ui", probe.detectedKind());
        assertTrue(probe.estimatedFiles() >= 3);
        assertTrue(probe.estimatedAssets() >= 1);

        var created = f.service().inject("p1", new ProjectEnvironmentService.InjectRequest(
                f.uiSource().toString(), "Sample UI", "auto", "重点看顶栏与配色", List.of("workbench"), 40, null));
        assertEquals("product-ui", created.kind());
        assertTrue(created.fileCount() >= 3);
        assertTrue(created.designTokens().stream().anyMatch(t -> t.startsWith("--bg:")));
        assertTrue(created.assets().stream().anyMatch(a -> a.name().equals("sample-logo.png")));

        Path envDir = f.projectRoot().resolve("environment").resolve(created.id());
        Path pubAssetDir = f.projectRoot().resolve("public/env-assets").resolve(created.id());
        assertTrue(Files.isRegularFile(envDir.resolve("ENV_MANIFEST.md")));
        assertTrue(Files.isRegularFile(envDir.resolve("files/directory-tree.txt")));
        assertTrue(Files.isRegularFile(envDir.resolve("files/design-system.json")));
        assertTrue(Files.isRegularFile(envDir.resolve("files/ui-architecture.json")));
        assertTrue(Files.isRegularFile(envDir.resolve("files/frontend/src/styles/tokens.css")));
        assertTrue(Files.isRegularFile(pubAssetDir.resolve("sample-logo.png")));
        assertFalse(Files.exists(envDir.resolve("files/frontend/node_modules/react/index.js")));
        assertFalse(Files.exists(envDir.resolve("files/frontend/dist/app.js")));

        // 脱敏校验：清单和对外 displaySource 不得泄露系统用户名
        String manifest = Files.readString(envDir.resolve("ENV_MANIFEST.md"));
        String userName = System.getProperty("user.name", "");
        if (userName.length() >= 3) {
            assertFalse(manifest.contains("/" + userName + "/"));
            assertFalse(created.displaySource().contains("/" + userName + "/"));
        }
        assertTrue(manifest.contains("staticFile('env-assets/" + created.id() + "/sample-logo.png')"));

        // 认知文件检查
        String arch = Files.readString(envDir.resolve("files/ui-architecture.json"));
        assertTrue(arch.contains("编辑台工具"));
        String ds = Files.readString(envDir.resolve("files/design-system.json"));
        assertTrue(ds.contains("\"light\""));

        // 提示词摘要检查：自动声明帧驱动 Remotion 界面 Demo 能力与可点选分层，无活体抓拍时不误报实拍图
        String brief = ProjectEnvironmentService.syncBriefFile(f.projectRoot());
        assertTrue(brief.contains("Sample UI"));
        assertTrue(brief.contains("禁止"));
        assertTrue(brief.contains("帧驱动 Remotion 界面 Demo"));
        assertTrue(brief.contains("独立组件分层"));
        assertTrue(brief.contains("staticFile('env-assets/" + created.id() + "/sample-logo.png')"));
        assertFalse(brief.contains("活体实拍图与 DOM 几何坐标（已就绪，可直接采用）"));
        assertTrue(manifest.contains("帧驱动 Remotion 界面 Demo"));
        assertFalse(manifest.contains("**活体实拍图与 DOM 几何**"));

        // 模拟存在活体抓拍记录后，摘要自动追加实拍图与 DOM 几何双用途指引
        Path indexFile = f.projectRoot().resolve(ProjectEnvironmentService.META_INDEX_REL);
        String updatedIndex = Files.readString(indexFile).replace(
                "\"liveCaptures\":[]",
                "\"liveCaptures\":[{\"id\":\"cap-1\",\"label\":\"首页\",\"theme\":\"dark\","
                        + "\"imageStaticPath\":\"env-assets/" + created.id() + "/live-captures/cap-1.png\","
                        + "\"domPath\":\"environment/" + created.id() + "/files/live-captures/cap-1-dom.json\","
                        + "\"width\":1440,\"height\":900,\"nodeCount\":35,\"capturedAt\":\"2026-12-28T00:00:00Z\"}]"
        ).replace(
                "\"liveCaptures\" : [ ]",
                "\"liveCaptures\":[{\"id\":\"cap-1\",\"label\":\"首页\",\"theme\":\"dark\","
                        + "\"imageStaticPath\":\"env-assets/" + created.id() + "/live-captures/cap-1.png\","
                        + "\"domPath\":\"environment/" + created.id() + "/files/live-captures/cap-1-dom.json\","
                        + "\"width\":1440,\"height\":900,\"nodeCount\":35,\"capturedAt\":\"2026-12-28T00:00:00Z\"}]"
        );
        Files.writeString(indexFile, updatedIndex);
        String briefWithLive = ProjectEnvironmentService.buildPromptBrief(f.projectRoot());
        assertTrue(briefWithLive.contains("活体实拍图与 DOM 几何坐标（已就绪，可直接采用）"));
        assertTrue(briefWithLive.contains("像素级布局与视觉对齐锚点"));
        assertTrue(briefWithLive.contains("env-assets/" + created.id() + "/live-captures/cap-1.png"));

        // 移除环境后同步清理 public/env-assets 与 environment-in-use.md
        f.service().remove("p1", created.id());
        assertTrue(f.service().list("p1").items().isEmpty());
        assertFalse(Files.exists(envDir));
        assertFalse(Files.exists(pubAssetDir));
        assertFalse(Files.exists(f.projectRoot().resolve(ProjectEnvironmentService.BRIEF_FILE)));
        // 清理后源码指纹回到原样
        assertEquals(hashBefore, ProjectSourceFingerprint.compute(f.projectRoot()));
    }

    @Test
    void detectsFigmaTokensAndBlenderSceneHonestly() throws Exception {
        Fixture f = createFixture();
        var figmaProbe = f.service().probe(f.figmaSource().toString(), "auto");
        assertEquals("figma", figmaProbe.detectedKind());
        var figmaCreated = f.service().inject("p1", new ProjectEnvironmentService.InjectRequest(
                f.figmaSource().toString(), "Design System", "auto", null, null, null, null));
        assertEquals("figma", figmaCreated.kind());
        assertTrue(figmaCreated.designTokens().stream().anyMatch(t -> t.contains("#3B8CF8")));

        var blenderProbe = f.service().probe(f.blenderSource().toString(), "auto");
        assertEquals("blender", blenderProbe.detectedKind());
        var blenderCreated = f.service().inject("p1", new ProjectEnvironmentService.InjectRequest(
                f.blenderSource().toString(), null, "auto", "提取镜头参考", null, null, null));
        assertEquals("blender", blenderCreated.kind());
        if (Boolean.FALSE.equals(blenderCreated.capabilities().get("blenderCli"))) {
            assertTrue(blenderCreated.warnings().stream().anyMatch(w -> w.contains("未检测到本机 Blender CLI")));
        }
        String blenderManifest = Files.readString(f.projectRoot().resolve("environment").resolve(blenderCreated.id()).resolve("ENV_MANIFEST.md"));
        assertTrue(blenderManifest.contains("3D 场景蓝本"));
        assertFalse(blenderManifest.contains("帧驱动 Remotion 界面 Demo"));
    }

    @Test
    void rejectsProjectSelfInjectionRootTraversalAndRemoteLiveUrl() throws Exception {
        Fixture f = createFixture();
        assertThrows(ApiException.class, () -> f.service().inject("p1",
                new ProjectEnvironmentService.InjectRequest(f.projectRoot().toString(), "self", "auto", null, null, null, null)));
        assertThrows(ApiException.class, () -> f.service().inject("p1",
                new ProjectEnvironmentService.InjectRequest("/", "root", "auto", null, null, null, null)));
        assertThrows(ApiException.class, () -> f.service().inject("p1",
                new ProjectEnvironmentService.InjectRequest(f.uiSource().toString(), "bad-url", "auto", null, null, null, "http://example.com")));
        assertThrows(ApiException.class, () -> f.service().remove("p1", "../escape"));
    }
}
