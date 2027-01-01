package com.fengmotion.server.project.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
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
        // 相同快照复制到另一项目也不继承授权。
        when(repo.findById("other")).thenReturn(Optional.of(project));

        var store = new com.fengmotion.server.project.store.LocalStateStore(new org.springframework.jdbc.core.JdbcTemplate(
                new org.springframework.jdbc.datasource.DriverManagerDataSource("jdbc:sqlite:" + tempDir.resolve("state.db"))),
                new com.fasterxml.jackson.databind.ObjectMapper());
        org.springframework.test.util.ReflectionTestUtils.invokeMethod(store, "init");
        return new Fixture(new ProjectEnvironmentService(repo, store), projectRoot, uiSource, blenderSource, figmaSource);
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

        // 事实简报不夹带制作与分镜建议
        String brief = ProjectEnvironmentService.syncBriefFile(f.projectRoot());
        assertTrue(brief.contains("Sample UI"));
        assertTrue(brief.contains("禁止"));
        assertFalse(brief.contains("帧驱动 Remotion 界面 Demo"));
        assertFalse(brief.contains("独立组件分层"));
        assertTrue(brief.contains("staticFile('env-assets/" + created.id() + "/sample-logo.png')"));
        assertFalse(brief.contains("活体实拍截图与 DOM 几何"));
        assertFalse(manifest.contains("帧驱动 Remotion 界面 Demo"));
        assertFalse(manifest.contains("**活体实拍图与 DOM 几何**"));

        // 仅挂载实拍和 DOM 引用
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
        assertTrue(briefWithLive.contains("活体实拍截图与 DOM 几何"));
        assertFalse(briefWithLive.contains("像素级布局与视觉对齐锚点"));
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

    @Test void singleFileGrantCannotExpandToSiblingsOrFollowForgedSnapshot() throws Exception {
        var f = createFixture();
        var service = f.service();
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        String id = service.inject("p1", new ProjectEnvironmentService.InjectRequest(
                f.blenderSource().resolve("notes.md").toString(), null, "custom", null, null, null, null)).id();
        Path index = f.projectRoot().resolve(ProjectEnvironmentService.META_INDEX_REL);
        var stored = json.readTree(Files.readString(index));
        assertFalse(stored.get(0).has("sourcePath"));
        ((com.fasterxml.jackson.databind.node.ObjectNode) stored.get(0)).put("sourcePath", f.uiSource().toString());
        Files.writeString(index, stored.toString());
        assertEquals(1, service.query("p1", id, "env_list", json.createObjectNode()).path("entries").size());
        assertTrue(service.query("p1", id, "env_read", json.createObjectNode().put("relativePath", "notes.md"))
                .path("content").asText().contains("主光"));
        assertThrows(ApiException.class, () -> service.query("p1", id, "env_read",
                json.createObjectNode().put("relativePath", "frontend/package.json")));
        service.scout("p1", id);
        assertFalse(Files.readString(index).contains("sourcePath"));
        assertThrows(ApiException.class, () -> service.captureLive("p1", id,
                new ProjectEnvironmentService.CaptureRequest("http:opaque", null, null, null, null)));
    }

    @Test void sourceToolsRequireGrantAndBoundReads() throws Exception {
        var f = createFixture();
        Path root = f.uiSource();
        Files.writeString(root.resolve("main.tsx"), "first\nconst route = '/welcome'\n" + root + " " + System.getProperty("user.name") + "\n" + "a".repeat(40000));
        Files.writeString(root.resolve(".env.local"), "hidden");
        Files.writeString(root.resolve("credentials.json"), "hidden");
        Files.writeString(root.resolve("key.pem"), "hidden");
        Files.createSymbolicLink(root.resolve("outside"), f.blenderSource());
        var service = f.service();
        String id = service.inject("p1", new ProjectEnvironmentService.InjectRequest(root.toString(), null, "product-ui",
                "分镜建议", null, null, null)).id();
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        var args = json.createObjectNode();
        var listed = service.query("p1", id, "env_list", args).toString();
        assertTrue(listed.contains("main.tsx"));
        assertFalse(listed.contains("credentials") || listed.contains("outside") || listed.contains(".env") || listed.contains("pem"));
        assertTrue(service.query("p1", id, "env_list", args.put("maxEntries", 1)).path("truncated").asBoolean());
        assertFalse(service.query("p1", id, "env_list", json.createObjectNode().put("subdir", "frontend")).toString().contains("node_modules"));
        var read = service.query("p1", id, "env_read", json.createObjectNode().put("relativePath", "main.tsx").put("startLine", 2));
        assertTrue(read.path("truncated").asBoolean());
        assertTrue(read.path("content").asText().startsWith("const route"));
        assertFalse(read.toString().contains(root.toString()) || read.toString().contains(System.getProperty("user.name")));
        assertTrue(read.path("content").asText().getBytes(java.nio.charset.StandardCharsets.UTF_8).length <= 32768);
        var hits = service.query("p1", id, "env_search", json.createObjectNode().put("query", "welcome")).path("hits");
        assertEquals(2, hits.get(0).path("line").asInt());
        for (String path : List.of("../secret.txt", "frontend/../main.tsx", ".env.local", "key.pem", "credentials.json",
                "outside/notes.md", "frontend/dist/app.js", root.resolve("main.tsx").toString())) {
            assertThrows(ApiException.class, () -> service.query("p1", id, "env_read", json.createObjectNode().put("relativePath", path)));
        }
        for (String path : List.of("outside", "..", "frontend/node_modules"))
            assertThrows(ApiException.class, () -> service.query("p1", id, "env_search", json.createObjectNode().put("query", "notes").put("subdir", path)));
        assertThrows(ApiException.class, () -> service.query("p1", "unknown", "env_list", json.createObjectNode()));
        assertEquals("environment_denied", assertThrows(ApiException.class, () ->
                service.query("other", id, "env_list", json.createObjectNode())).getCode());
        assertThrows(ApiException.class, () -> service.query("p1", id, "env_list", json.createObjectNode().put("envId", "other")));
        Files.writeString(root.resolve("Added.tsx"), "export const AddedPage = 42");
        Files.writeString(root.resolve("lines.txt"), "short\n".repeat(400));
        var bounded = service.query("p1", id, "env_read", json.createObjectNode().put("relativePath", "lines.txt").put("startLine", 20));
        assertEquals(219, bounded.path("endLine").asInt());
        assertTrue(bounded.path("truncated").asBoolean());
        var facts = service.scout("p1", id);
        assertEquals("fact", facts.at("/index/authority").asText());
        assertEquals("fact", facts.at("/interactions/authority").asText());
        assertTrue(facts.toString().contains("/welcome"));
        assertTrue(facts.toString().contains("AddedPage"));
        String brief = ProjectEnvironmentService.buildPromptBrief(f.projectRoot());
        assertTrue(brief.contains("env-fact-index.json") && brief.contains("interaction-map.json"));
        assertFalse(brief.contains("分镜建议") || facts.toString().contains(root.toString()));
        assertFalse(Files.readString(f.projectRoot().resolve(ProjectEnvironmentService.META_INDEX_REL)).contains(root.toString()));
        service.remove("p1", id);
        assertThrows(ApiException.class, () -> service.query("p1", id, "env_list", json.createObjectNode()));
    }
    @Test void libraryApiReusesAndRevokesPrivateGrants() throws Exception {
        var f = createFixture();
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        var mvc = org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(
                new com.fengmotion.server.project.api.EnvironmentSourceController(f.service()),
                new com.fengmotion.server.project.api.ProjectEnvironmentController(f.service()))
                .setControllerAdvice(new com.fengmotion.server.common.ApiExceptionHandler())
                .alwaysDo(result -> {
                    String body = result.getResponse().getContentAsString();
                    assertFalse(body.contains(tempDir.toString()) || body.contains("normalizedPath") || body.contains("sourcePath"));
                }).build();
        String base = "/api/environment-sources";
        String env = "/api/projects/{id}/environments";
        String raw = json.createObjectNode().put("sourcePath", f.uiSource().toString()).put("name", "Demo").toString();
        mvc.perform(post(base + "/probe").contentType("application/json").content(raw)).andExpect(status().isOk());
        var response = mvc.perform(post(base).contentType("application/json").content(raw)).andExpect(status().isCreated())
                .andReturn().getResponse();
        String id = json.readTree(response.getContentAsByteArray()).path("sourceId").asText();
        mvc.perform(patch(base + "/" + id).contentType("application/json").content(raw)).andExpect(status().isBadRequest());
        mvc.perform(patch(base + "/" + id).contentType("application/json").content(json.createObjectNode().put("name", "Studio").put("defaultMaxFiles", 15).toString()))
                .andExpect(status().isOk());
        var body = json.createObjectNode().put("sourceId", id);
        mvc.perform(post(env + "/attach", "p1").contentType("application/json").content(body.deepCopy().put("sourcePath", "bad").toString()))
                .andExpect(status().isBadRequest());
        mvc.perform(post(env + "/attach", "p1").contentType("application/json")
                .content(body.deepCopy().put("sourceId", "src-" + java.util.UUID.randomUUID()).toString())).andExpect(status().isForbidden());
        var attached = new java.util.HashMap<String, String>();
        for (String project : List.of("p1", "other")) {
            var item = json.readTree(mvc.perform(post(env + "/attach", project).contentType("application/json").content(body.toString()))
                    .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
            assertEquals("Studio", item.path("name").asText());
            assertEquals(15, item.path("maxFiles").asInt());
            attached.put(project, item.path("id").asText());
            assertEquals(attached.get(project), f.service().attach(project, body).id());
        }
        mvc.perform(get(base)).andExpect(status().isOk());
        assertEquals(List.of("other", "p1"), f.service().library().list().items().getFirst().attachedProjectIds());
        mvc.perform(delete(base + "/" + id)).andExpect(status().isNoContent());
        assertTrue(f.service().library().list().items().isEmpty());
        for (var pair : attached.entrySet()) {
            String item = env + "/" + pair.getValue();
            mvc.perform(post(item + "/env_list", pair.getKey()).contentType("application/json").content("{}")).andExpect(status().isForbidden());
            mvc.perform(post(item + "/refresh", pair.getKey())).andExpect(status().isForbidden());
            mvc.perform(post(item + "/capture", pair.getKey())).andExpect(status().isForbidden());
            assertTrue(Files.exists(f.projectRoot().resolve("environment/" + pair.getValue() + "/ENV_MANIFEST.md")));
        }
    }

    @Test void staleAndDiffFollowRealSourceAndIgnoreGeneratedFiles() throws Exception {
        var f = createFixture();
        Path source = Files.createDirectory(tempDir.resolve("pilot"));
        Path app = Files.writeString(source.resolve("App.tsx"), "export function App(){}");
        Path removed = Files.writeString(source.resolve("old.txt"), "old");
        var service = f.service();
        var env = service.inject("p1", new ProjectEnvironmentService.InjectRequest(source.toString(),
                "Demo", "product-ui", null, null, null, null, true));
        assertEquals("fresh", service.list("p1").items().getFirst().syncStatus());
        Files.writeString(app, "export function App(){return 42}");
        assertEquals("stale", service.list("p1").items().getFirst().syncStatus());
        Files.delete(removed);
        Files.writeString(source.resolve("New.tsx"), "export const NewPage = {path:'/new'}");
        Files.writeString(source.resolve("logo.png"), "asset");
        var diff = service.refresh("p1", env.id()).refreshDiff();
        assertEquals("fact", diff.authority());
        assertEquals(List.of("App.tsx"), diff.modifiedFiles().samples());
        assertEquals(List.of("old.txt"), diff.removedFiles().samples());
        assertEquals(List.of("New.tsx", "logo.png"), diff.addedFiles().samples());
        assertEquals(List.of("/new"), diff.addedRoutes().samples());
        assertEquals(List.of("NewPage"), diff.addedComponents().samples());
        assertEquals(List.of("logo.png"), diff.addedAssets().samples());
        assertTrue(service.facts("p1", env.id()).at("/index/refreshDiff/hasChanges").asBoolean());
        assertFalse(service.refresh("p1", env.id()).refreshDiff().hasChanges());
        assertEquals("fresh", service.list("p1").items().getFirst().syncStatus());
        Files.move(source, tempDir.resolve("moved"));
        assertEquals("source_missing", service.list("p1").items().getFirst().syncStatus());
        assertFalse(service.library().list().items().getFirst().available());
        service.revokeSource(env.sourceId());
        assertEquals("unlinked", service.list("p1").items().getFirst().syncStatus());
    }

    @Test void trackedSourceSurvivesLargeTreesAndSlowChecks() throws Exception {
        var f = createFixture();
        var source = Files.createDirectory(tempDir.resolve("large"));
        for (int i = 0; i < 620; i++) Files.writeString(source.resolve("misc" + i + ".ts"), "export {}");
        var asset = Files.write(source.resolve("logo.png"), new byte[300000]);
        var app = Files.writeString(Files.createDirectory(source.resolve("focus")).resolve("App.tsx"), "export const Page = 1");
        var service = f.service();
        var env = service.inject("p1", new ProjectEnvironmentService.InjectRequest(source.toString(),
                "Demo", "product-ui", null, List.of("focus"), 10, null, true));
        var time = Files.getLastModifiedTime(app);
        Files.writeString(app, "export const Page = 2");
        Files.setLastModifiedTime(app, time);
        var work = new java.util.ArrayList<Runnable>();
        var checking = service.list("p1", work::add, 1).items().getFirst();
        assertEquals(env.sourceId(), checking.sourceId());
        assertEquals("checking", checking.syncStatus());
        work.forEach(Runnable::run);
        var stale = service.list("p1").items().getFirst();
        assertEquals("stale", stale.syncStatus());
        org.junit.jupiter.api.Assertions.assertNotEquals(env.sourceFingerprint(), stale.sourceFingerprint());
        assertEquals(List.of("focus/App.tsx"), service.refresh("p1", env.id()).refreshDiff().modifiedFiles().samples());
        assertEquals("fresh", service.list("p1").items().getFirst().syncStatus());
        var stamp = Files.getLastModifiedTime(asset);
        var bytes = Files.readAllBytes(asset);
        bytes[bytes.length - 1] = 1;
        Files.write(asset, bytes);
        Files.setLastModifiedTime(asset, stamp);
        assertEquals("stale", service.list("p1").items().getFirst().syncStatus());
        assertEquals(List.of("logo.png"), service.refresh("p1", env.id()).refreshDiff().modifiedFiles().samples());
        assertEquals("fresh", service.list("p1").items().getFirst().syncStatus());
    }

    @Test
    void captureImageReadsPersistedFileWithoutGrantAndRejectsInternalSymlinks() throws Exception {
        Fixture f = createFixture();
        var service = f.service();
        var created = service.inject("p1", new ProjectEnvironmentService.InjectRequest(
                f.uiSource().toString(), "UI", "product-ui", null, null, null, null));
        Path capDir = f.projectRoot().resolve("public/env-assets").resolve(created.id()).resolve("live-captures");
        Files.createDirectories(capDir);
        byte[] png = new byte[]{(byte) 137, 80, 78, 71, 13, 10, 26, 10};
        String capId = "cap-a1b2c3d4";
        Files.write(capDir.resolve(capId + ".png"), png);
        Path indexFile = f.projectRoot().resolve(ProjectEnvironmentService.META_INDEX_REL);
        String raw = Files.readString(indexFile).replace(
                "\"liveCaptures\" : [ ]",
                "\"liveCaptures\":[{\"id\":\"" + capId + "\",\"label\":\"首页\",\"theme\":\"dark\","
                        + "\"imageStaticPath\":\"env-assets/" + created.id() + "/live-captures/" + capId + ".png\","
                        + "\"domPath\":\"environment/" + created.id() + "/files/live-captures/" + capId + "-dom.json\","
                        + "\"width\":1440,\"height\":900,\"nodeCount\":1,\"capturedAt\":\"2026-12-31T00:00:00Z\"}]"
        ).replace(
                "\"liveCaptures\":[]",
                "\"liveCaptures\":[{\"id\":\"" + capId + "\",\"label\":\"首页\",\"theme\":\"dark\","
                        + "\"imageStaticPath\":\"env-assets/" + created.id() + "/live-captures/" + capId + ".png\","
                        + "\"domPath\":\"environment/" + created.id() + "/files/live-captures/" + capId + "-dom.json\","
                        + "\"width\":1440,\"height\":900,\"nodeCount\":1,\"capturedAt\":\"2026-12-31T00:00:00Z\"}]"
        );
        Files.writeString(indexFile, raw);
        // 撤销来源绑定后（模拟历史项目无 grants 记录），已落盘的实拍截图仍可查看。
        if (created.sourceId() != null) service.revokeSource(created.sourceId());
        org.junit.jupiter.api.Assertions.assertArrayEquals(png, service.captureImage("p1", created.id(), capId));
        assertThrows(ApiException.class, () -> service.captureImage("p1", created.id(), "cap-deadbeef"));
        assertThrows(ApiException.class, () -> service.captureImage("p1", created.id(), "../escape"));
        // 内部符号链接仍必须拒绝。
        Path outside = Files.write(tempDir.resolve("secret.png"), png);
        Files.delete(capDir.resolve(capId + ".png"));
        Files.createSymbolicLink(capDir.resolve(capId + ".png"), outside);
        assertThrows(ApiException.class, () -> service.captureImage("p1", created.id(), capId));
    }
}
