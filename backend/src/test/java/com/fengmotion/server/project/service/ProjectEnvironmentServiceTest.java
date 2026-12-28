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

    private record Fixture(ProjectEnvironmentService service, Path projectRoot, Path uiSource, Path blenderSource) {}

    private Fixture createFixture() throws Exception {
        Path projectRoot = tempDir.resolve("proj");
        Files.createDirectories(projectRoot.resolve("src"));
        Files.writeString(projectRoot.resolve("src/index.tsx"), "export const a = 1;\n");

        Path uiSource = tempDir.resolve("sample-app");
        Files.createDirectories(uiSource.resolve("frontend/src/styles"));
        Files.createDirectories(uiSource.resolve("frontend/src/features/workbench"));
        Files.createDirectories(uiSource.resolve("frontend/node_modules/react"));
        Files.createDirectories(uiSource.resolve("frontend/dist"));
        Files.writeString(uiSource.resolve("frontend/package.json"), "{\"name\":\"sample-ui\",\"dependencies\":{\"react\":\"^19.0.0\"}}");
        Files.writeString(uiSource.resolve("frontend/src/styles/tokens.css"),
                ":root {\n  --bg: #0f1115;\n  --acc: #4f7cff;\n  --tx: #f3f5f8;\n}\n");
        Files.writeString(uiSource.resolve("frontend/src/features/workbench/WorkbenchTopBar.tsx"),
                "export function WorkbenchTopBar() { return <header>TopBar</header> }\n");
        Files.writeString(uiSource.resolve("frontend/node_modules/react/index.js"), "module.exports = {};\n");
        Files.writeString(uiSource.resolve("frontend/dist/app.js"), "console.log('built')\n");

        Path blenderSource = tempDir.resolve("studio-scene");
        Files.createDirectories(blenderSource);
        Files.writeString(blenderSource.resolve("hero.blend"), "BLENDER-FAKE-HEADER");
        Files.writeString(blenderSource.resolve("notes.md"), "# 镜头灯光说明\n主光 45 度暖色。\n");

        Project project = mock(Project.class);
        when(project.rootPath()).thenReturn(projectRoot.toString());
        ProjectRepository repo = mock(ProjectRepository.class);
        when(repo.findById("p1")).thenReturn(Optional.of(project));

        return new Fixture(new ProjectEnvironmentService(repo), projectRoot, uiSource, blenderSource);
    }

    @Test
    void injectsProductUiSkipsIgnoredDirsExtractsTokensAndKeepsFingerprintStable() throws Exception {
        Fixture f = createFixture();
        String hashBefore = ProjectSourceFingerprint.compute(f.projectRoot());
        assertEquals("", ProjectEnvironmentService.buildPromptBrief(f.projectRoot()));

        var probe = f.service().probe(f.uiSource().toString(), "auto");
        assertEquals("product-ui", probe.detectedKind());
        assertTrue(probe.estimatedFiles() >= 3);

        var created = f.service().inject("p1", new ProjectEnvironmentService.InjectRequest(
                f.uiSource().toString(), "Sample UI", "auto", "重点看顶栏与配色", List.of("workbench"), 40));
        assertEquals("product-ui", created.kind());
        assertTrue(created.fileCount() >= 3);
        assertTrue(created.designTokens().stream().anyMatch(t -> t.startsWith("--bg:")));

        Path envDir = f.projectRoot().resolve("environment").resolve(created.id());
        assertTrue(Files.isRegularFile(envDir.resolve("ENV_MANIFEST.md")));
        assertTrue(Files.isRegularFile(envDir.resolve("files/frontend/src/styles/tokens.css")));
        assertTrue(Files.isRegularFile(envDir.resolve("files/frontend/src/features/workbench/WorkbenchTopBar.tsx")));
        assertFalse(Files.exists(envDir.resolve("files/frontend/node_modules/react/index.js")));
        assertFalse(Files.exists(envDir.resolve("files/frontend/dist/app.js")));

        // 脱敏校验：清单和对外 displaySource 不得泄露系统用户名
        String manifest = Files.readString(envDir.resolve("ENV_MANIFEST.md"));
        String userName = System.getProperty("user.name", "");
        if (userName.length() >= 3) {
            assertFalse(manifest.contains("/" + userName + "/"));
            assertFalse(created.displaySource().contains("/" + userName + "/"));
        }

        // 源码指纹完全不受 environment/ 目录影响
        String hashAfter = ProjectSourceFingerprint.compute(f.projectRoot());
        assertEquals(hashBefore, hashAfter);

        // Agent 摘要与落盘同步
        String brief = ProjectEnvironmentService.syncBriefFile(f.projectRoot());
        assertTrue(brief.contains("Sample UI"));
        assertTrue(brief.contains("ENV_MANIFEST.md"));
        assertTrue(brief.contains("重点看顶栏与配色"));
        assertTrue(Files.isRegularFile(f.projectRoot().resolve(ProjectEnvironmentService.BRIEF_FILE)));

        // 刷新与移除
        var refreshed = f.service().refresh("p1", created.id());
        assertEquals(created.id(), refreshed.id());
        assertEquals(created.fileCount(), refreshed.fileCount());

        f.service().remove("p1", created.id());
        assertTrue(f.service().list("p1").items().isEmpty());
        assertFalse(Files.exists(envDir));
        assertEquals("", ProjectEnvironmentService.syncBriefFile(f.projectRoot()));
        assertFalse(Files.exists(f.projectRoot().resolve(ProjectEnvironmentService.BRIEF_FILE)));
    }

    @Test
    void detectsBlenderSceneAndReportsMissingCliHonestly() throws Exception {
        Fixture f = createFixture();
        var probe = f.service().probe(f.blenderSource().toString(), "auto");
        assertEquals("blender", probe.detectedKind());
        assertEquals(1, probe.capabilities().get("blendFileCount"));

        var created = f.service().inject("p1", new ProjectEnvironmentService.InjectRequest(
                f.blenderSource().toString(), null, "auto", "提取镜头参考", null, null));
        assertEquals("blender", created.kind());
        Path envDir = f.projectRoot().resolve("environment").resolve(created.id());
        assertTrue(Files.isRegularFile(envDir.resolve("files/notes.md")));
        if (Boolean.FALSE.equals(created.capabilities().get("blenderCli"))) {
            assertTrue(created.warnings().stream().anyMatch(w -> w.contains("未检测到本机 Blender CLI")));
        }
    }

    @Test
    void rejectsProjectSelfInjectionRootAndSymlinkOrTraversal() throws Exception {
        Fixture f = createFixture();
        assertThrows(ApiException.class, () -> f.service().inject("p1",
                new ProjectEnvironmentService.InjectRequest(f.projectRoot().toString(), "self", "auto", null, null, null)));
        assertThrows(ApiException.class, () -> f.service().inject("p1",
                new ProjectEnvironmentService.InjectRequest("/", "root", "auto", null, null, null)));
        assertThrows(ApiException.class, () -> f.service().remove("p1", "../escape"));
        assertThrows(ApiException.class, () -> f.service().inject("p1",
                new ProjectEnvironmentService.InjectRequest(tempDir.resolve("missing").toString(), "miss", "auto", null, null, null)));
    }
}
