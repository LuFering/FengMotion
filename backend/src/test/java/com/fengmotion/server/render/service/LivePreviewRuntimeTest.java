package com.fengmotion.server.render.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.Mockito.*;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.function.BooleanSupplier;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.service.ProjectFilmConfig;
import com.fengmotion.server.project.service.SourceWriteGuard;

class LivePreviewRuntimeTest {
    @TempDir Path temporary;
    private final HttpClient http = HttpClient.newHttpClient();
    private final ObjectMapper json = new ObjectMapper();

    @Test void missingReadySignalTimesOutIndependentlyOfNodeStartup() throws Exception {
        Process process = mock(Process.class);
        when(process.isAlive()).thenReturn(true);
        Path stdout = Files.createFile(temporary.resolve("silent.log"));
        var preview = new LivePreviewProcess(process, stdout, temporary.resolve("stderr.log"), json);

        var failure = assertTimeoutPreemptively(Duration.ofSeconds(2), () ->
                assertThrows(ApiException.class, () -> preview.awaitReady(Duration.ofMillis(500))));
        assertEquals("live_preview_start_timeout", failure.getCode());

        // 预览在超时与清理之间自行退出时，不再扫描系统进程。
        when(process.isAlive()).thenReturn(false);
        preview.stop();
        verify(process, never()).descendants();
    }

    @Test void onlyADeadChildCanReleaseThePreviewLease() {
        assertTrue(LivePreviewProcess.exitedChild("123 (esbuild) Z 1 123 123 0"));
        assertTrue(LivePreviewProcess.exitedChild("123 (child) with spaces) X 1 123 123 0"));
        for (String state : List.of("R", "S", "D", "T", "I")) {
            assertFalse(LivePreviewProcess.exitedChild("123 (runner) Z test) " + state + " 1 123 123 0"));
        }
        assertFalse(LivePreviewProcess.exitedChild(""));
        assertFalse(LivePreviewProcess.exitedChild("123 (esbuild)"));
    }

    @Test void capabilityProbeIncludesTheActualBundlerDependencies() throws Exception {
        Path script = Files.createDirectories(temporary.resolve("shell"));
        Files.writeString(script.resolve("server.mjs"), "");
        Path modules = Files.createDirectory(temporary.resolve("modules"));
        for (String dependency : List.of("react", "react-dom", "remotion", "@remotion/player", "@babel/parser")) {
            Files.createDirectories(modules.resolve(dependency));
            Files.writeString(modules.resolve(dependency).resolve("package.json"), "{}");
        }
        var launcher = new LivePreviewLauncher(json, script.toString(), "", modules.toString(), "node", temporary.toString());
        assertTrue(launcher.unavailableReason().contains("@babel/core"));
        Files.createDirectories(modules.resolve("@babel/core"));
        Files.writeString(modules.resolve("@babel/core/package.json"), "{}");
        assertTrue(launcher.unavailableReason().contains("esbuild"));
        Files.createDirectories(modules.resolve("esbuild"));
        Files.writeString(modules.resolve("esbuild/package.json"), "{}");
        assertNull(launcher.unavailableReason());
    }

    @Test void shotAssemblyPreviewUsesSharedAssemblerAndTracksConfigurationChanges() throws Exception {
        Path frontend=Path.of("../frontend").toAbsolutePath().normalize();
        Path modules=frontend.resolve("node_modules");
        assumeTrue(Files.isDirectory(modules.resolve("@remotion/player")));
        Path root=Files.createDirectories(temporary.resolve("shots"));
        Files.createDirectories(root.resolve("src/shots"));
        Files.writeString(root.resolve("src/shots/intro.tsx"),"import React from 'react';export const Shot=()=> <div>Shot original</div>;");
        Files.writeString(root.resolve("film.config.json"),"{\"format\":\"shot-timeline-v1\",\"width\":640,\"height\":360,\"fps\":30,\"shots\":[{\"id\":\"intro\",\"sourceId\":\"intro\",\"label\":\"Intro\",\"frames\":60}]}");
        var launcher=new LivePreviewLauncher(json,frontend.resolve("live-preview").toString(),Path.of("remotion").toAbsolutePath().toString(),modules.toString(),"node",temporary.resolve("data").toString());
        var process=launcher.launch(root,new ProjectFilmConfig(json).read(root));
        try {
            String url=process.awaitReady(Duration.ofSeconds(30));
            assertTrue(text(url+"bundle.js").contains("Shot original"));
            Files.writeString(root.resolve("src/shots/intro.tsx"),"import React from 'react';export const Shot=()=> <div>Shot updated</div>;");
            await(()->text(url+"bundle.js").contains("Shot updated"));
            String config=Files.readString(root.resolve("film.config.json"));
            Files.writeString(root.resolve("film.config.json"),config.replace("Intro","New shot label"));
            await(()->text(url+"bundle.js").contains("New shot label"));
            assertFalse(Files.exists(root.resolve(".fengmotion-shot-entry.tsx")));
        } finally { process.stop(); }
    }

    @Test void historicalRuntimeRejectsEditsAndUndo() throws Exception {
        Path frontend=Path.of("../frontend").toAbsolutePath().normalize();
        Path modules=frontend.resolve("node_modules");
        assumeTrue(Files.isDirectory(modules.resolve("@remotion/player")));
        Path root=Files.createDirectories(temporary.resolve("history"));
        Files.writeString(root.resolve("index.tsx"),"import React from 'react';import {Composition,registerRoot} from 'remotion';registerRoot(()=> <Composition id='Main' component={()=> <div>Original</div>} width={640} height={360} fps={30} durationInFrames={60}/>);");
        String before=Files.readString(root.resolve("index.tsx"));
        var launcher=new LivePreviewLauncher(json,frontend.resolve("live-preview").toString(),"",modules.toString(),"node",temporary.resolve("data").toString());
        var process=launcher.launch(root,new ProjectFilmConfig.FilmConfig("index.tsx","Main",640,360,30),true);
        try {
            String url=process.awaitReady(Duration.ofSeconds(30));
            String html=text(url);
            var token=java.util.regex.Pattern.compile("window\\.__fmToken\\s*=\\s*\"([0-9a-f]+)\"").matcher(html);
            assertTrue(token.find());
            for(String route:List.of("edit","undo")) {
                var response=http.send(HttpRequest.newBuilder(URI.create(url+"api/"+route))
                        .header("Content-Type","application/json").header("x-fm-token",token.group(1))
                        .POST(HttpRequest.BodyPublishers.ofString("{}")).build(),HttpResponse.BodyHandlers.ofString());
                assertEquals(422,response.statusCode());
                assertEquals("preview_read_only",json.readTree(response.body()).path("error").path("code").asText());
            }
            assertEquals(before,Files.readString(root.resolve("index.tsx")));
        } finally { process.stop(); }
    }

    @Test void packagedShellBuildsHotReloadsAndRecoversFromCompilationErrors() throws Exception {
        Path frontend = Path.of("../frontend").toAbsolutePath().normalize();
        Path modules = frontend.resolve("node_modules");
        assumeTrue(Files.isDirectory(modules.resolve("@remotion/player")), "requires shared frontend runtime dependencies");
        Path shell = temporary.resolve("resources/live-preview");
        try (var entries = Files.walk(frontend.resolve("live-preview"))) {
            for (Path source : entries.toList()) {
                Path destination = shell.resolve(frontend.resolve("live-preview").relativize(source));
                if (Files.isDirectory(source)) Files.createDirectories(destination);
                else Files.copy(source, destination);
            }
        }
        Path root = Files.createDirectories(temporary.resolve("project"));
        Path fixtures = Path.of("src/test/shot-replacement/fixtures");
        Files.copy(fixtures.resolve("host.tsx"), root.resolve("index.tsx"));
        Files.copy(fixtures.resolve("Chart.tsx"), root.resolve("Shot.tsx"));
        Files.copy(fixtures.resolve("Frame.tsx"), root.resolve("Frame.tsx"));
        Files.copy(fixtures.resolve("theme.json"), root.resolve("theme.json"));
        Files.writeString(root.resolve("canvas.json"), "{\"width\":960,\"height\":540,\"fps\":30,\"durationInFrames\":120}");
        var launcher = new LivePreviewLauncher(json, shell.toString(), "", modules.toString(), "node", temporary.resolve("data").toString());
        var config = new ProjectFilmConfig.FilmConfig("index.tsx", "PilotShot", 960, 540, 30);
        var process = launcher.launch(root, config);
        try {
            String url = process.awaitReady(Duration.ofSeconds(30));
            assertTrue(process.healthy(url));
            var invalid=http.send(HttpRequest.newBuilder(URI.create(url+"%E0%A4%41")).GET().build(),HttpResponse.BodyHandlers.ofString());
            assertEquals(400,invalid.statusCode());
            assertTrue(process.healthy(url));
            String original = text(url + "bundle.js");
            assertTrue(original.contains("Caffeine per serving"));
            assertTrue(original.contains("data-fm-src"));
            String source = Files.readString(root.resolve("Shot.tsx"));
            Files.writeString(root.resolve("Shot.tsx"), source.replace("Caffeine per serving", "Local preview updated"));
            await(() -> text(url + "bundle.js").contains("Local preview updated"));
            String updated = text(url + "bundle.js");
            Files.writeString(root.resolve("Shot.tsx"), "export const Shot = (");
            await(() -> !buildError(url).isBlank());
            assertEquals(updated, text(url + "bundle.js"));
            assertTrue(process.alive());
            Files.writeString(root.resolve("Shot.tsx"), source.replace("Caffeine per serving", "Recovered preview"));
            await(() -> text(url + "bundle.js").contains("Recovered preview"));
            assertEquals("", buildError(url));
        } finally { process.stop(); }
        assertFalse(process.alive());
    }

    @Test void wrapperPidCanDifferAndPreviewExitsWhenItsParentIsForciblyKilled() throws Exception {
        Path frontend = Path.of("../frontend").toAbsolutePath().normalize();
        Path modules = frontend.resolve("node_modules");
        assumeTrue(Files.isDirectory(modules.resolve("@remotion/player")), "requires shared frontend runtime dependencies");
        Path root = Files.createDirectories(temporary.resolve("wrapped-project"));
        Files.writeString(root.resolve("index.tsx"), """
                import React from 'react';
                import { Composition, registerRoot } from 'remotion';
                registerRoot(() => <Composition id="Main" component={() => <div>Wrapped preview</div>}
                    width={960} height={540} fps={30} durationInFrames={60} />);
                """);
        Path stdout = temporary.resolve("wrapped.stdout");
        Path stderr = temporary.resolve("wrapped.stderr");
        Process wrapper = new ProcessBuilder("node", "src/test/resources/live-preview/wrapper.mjs",
                frontend.resolve("live-preview/server.mjs").toString(), "--project", root.toString(),
                "--entry", "index.tsx", "--composition", "Main", "--node-modules", modules.toString(),
                "--host", "127.0.0.1", "--port", "0")
                .redirectOutput(stdout.toFile()).redirectError(stderr.toFile()).start();
        var preview = new LivePreviewProcess(wrapper, stdout, stderr, json);
        List<ProcessHandle> children = List.of();
        try {
            String url = preview.awaitReady(Duration.ofSeconds(30));
            var signal = json.readTree(Files.readString(stdout).lines().findFirst().orElseThrow());
            long previewPid = signal.path("pid").asLong();
            assertNotEquals(wrapper.pid(), previewPid);
            assertTrue(text(url + "bundle.js").contains("Wrapped preview"));
            children = wrapper.descendants().toList();
            wrapper.destroyForcibly();
            assertTrue(wrapper.waitFor(3, java.util.concurrent.TimeUnit.SECONDS));
            await(() -> {
                try {
                    http.send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofMillis(500)).GET().build(),
                            HttpResponse.BodyHandlers.discarding());
                    return false;
                } catch (java.io.IOException stopped) { return true; }
                catch (InterruptedException interrupted) { throw new AssertionError(interrupted); }
            });
            assertTrue(Files.readString(stderr).contains("启动进程已退出"));
        } finally {
            preview.stop();
            children.stream().filter(ProcessHandle::isAlive).forEach(ProcessHandle::destroyForcibly);
        }
    }

    @Test void backendWorkingDirectoryFindsSharedDependenciesWhenConfigurationIsEmpty() throws Exception {
        Path frontend = Path.of("../frontend").toAbsolutePath().normalize();
        assumeTrue(Files.isDirectory(frontend.resolve("node_modules/@remotion/player")));
        Path root = Files.createDirectories(temporary.resolve("default-project"));
        Files.writeString(root.resolve("index.tsx"), """
                import React from 'react';
                import { Composition, registerRoot } from 'remotion';
                registerRoot(() => <Composition id="Main" component={() => <div>Default dependencies</div>}
                    width={960} height={540} fps={30} durationInFrames={60} />);
                """);
        var launcher = new LivePreviewLauncher(json, "", "", "", "node", temporary.resolve("data").toString());
        var config = new ProjectFilmConfig.FilmConfig("index.tsx", "Main", 960, 540, 30);
        var preview = launcher.launch(root, config);
        try {
            assertTrue(text(preview.awaitReady(Duration.ofSeconds(30)) + "bundle.js").contains("Default dependencies"));
        } finally { preview.stop(); }
        var invalid = new LivePreviewLauncher(json, frontend.resolve("live-preview").toString(), "",
                temporary.resolve("missing-dependencies").toString(), "node", temporary.resolve("data").toString());
        assertEquals("live_preview_unavailable", assertThrows(com.fengmotion.server.common.ApiException.class,
                () -> invalid.launch(root, config)).getCode());
    }

    @Test void manualPreviewEditsAndJavaWritesShareTheSameGuard() throws Exception {
        Path frontend = Path.of("../frontend").toAbsolutePath().normalize();
        Path modules = frontend.resolve("node_modules");
        assumeTrue(Files.isDirectory(modules.resolve("@remotion/player")));
        Path root = Files.createDirectories(temporary.resolve("guarded"));
        String source = "import React from 'react'; import {Composition,registerRoot} from 'remotion'; "
                + "const Main=()=> <h1>Original</h1>; registerRoot(()=> <Composition id='Main' component={Main} width={960} height={540} fps={30} durationInFrames={60}/>);";
        Files.writeString(root.resolve("index.tsx"), source);
        Path logs = Files.createDirectories(temporary.resolve("data/logs/live-preview"));
        for (int index = 0; index < 45; index++) Files.writeString(logs.resolve(java.util.UUID.randomUUID() + ".stderr.log"), "previous");
        Path unrelated = Files.writeString(logs.resolve("notes.txt"), "keep");
        var launcher = new LivePreviewLauncher(json, frontend.resolve("live-preview").toString(), "", modules.toString(), "node", temporary.resolve("data").toString());
        var preview = launcher.launch(root, new ProjectFilmConfig.FilmConfig("index.tsx", "Main", 960, 540, 30));
        try {
            String url = preview.awaitReady(Duration.ofSeconds(30));
            var match = java.util.regex.Pattern.compile("window\\.__fmToken\\s*=\\s*\"([0-9a-f]+)\"").matcher(text(url));
            assertTrue(match.find());
            String token = match.group(1);
            var edit = json.createObjectNode().put("src", "index.tsx:1:" + (source.indexOf("<h1") + 1))
                    .put("value", "Manual edit").put("expect", "Original");
            edit.putArray("path").add("#children");
            try (var guard = SourceWriteGuard.acquire(root)) {
                assertEquals(409, previewApi(url, token, "edit", edit).statusCode());
                assertEquals(source, Files.readString(root.resolve("index.tsx")));
            }
            assertEquals(200, previewApi(url, token, "edit", edit).statusCode());
            assertTrue(Files.readString(root.resolve("index.tsx")).contains("Manual edit"));
            try (var guard = SourceWriteGuard.acquire(root)) {
                assertEquals(409, previewApi(url, token, "undo", json.createObjectNode()).statusCode());
            }
            assertEquals(200, previewApi(url, token, "undo", json.createObjectNode()).statusCode());
            assertEquals(source, Files.readString(root.resolve("index.tsx")));
            assertFalse(Files.exists(root.resolve(".fengmotion/source-write.lock")));
            Files.createDirectory(root.resolve("untracked"));
            Files.writeString(root.resolve("untracked/Other.tsx"), source);
            for (String invalid : List.of("untracked/Other.tsx", root.resolve("index.tsx").toString(), "src/../index.tsx")) {
                var rejected = edit.deepCopy().put("src", invalid + ":1:" + (source.indexOf("<h1") + 1));
                assertEquals(422, previewApi(url, token, "edit", rejected).statusCode());
            }
            assertEquals(source, Files.readString(root.resolve("untracked/Other.tsx")));
            Path outside=Files.writeString(temporary.resolve("outside.tsx"),"export const Outside=()=> <h1>Private</h1>;");
            Files.createSymbolicLink(root.resolve("linked.tsx"),outside);
            var escaped=edit.deepCopy().put("src","linked.tsx:1:27");
            assertEquals(422,previewApi(url,token,"edit",escaped).statusCode());
            assertTrue(Files.readString(outside).contains("Private"));
            Files.createDirectories(root.resolve("public"));
            Files.createSymbolicLink(root.resolve("public/private.txt"),outside);
            var response=http.send(HttpRequest.newBuilder(URI.create(url+"public/private.txt")).GET().build(),HttpResponse.BodyHandlers.ofString());
            assertEquals(404,response.statusCode());
        } finally { preview.stop(); }
        try (var entries = Files.list(logs)) { assertTrue(entries.filter(file -> file.toString().endsWith(".log")).count() <= 40); }
        assertEquals("keep", Files.readString(unrelated));
    }

    private HttpResponse<String> previewApi(String url, String token, String route, Object payload) throws Exception {
        var request = HttpRequest.newBuilder(URI.create(url + "api/" + route)).timeout(Duration.ofSeconds(5))
                .header("Content-Type", "application/json").header("x-fm-token", token)
                .header("Origin", url.substring(0, url.length() - 1))
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(payload))).build();
        return http.send(request, HttpResponse.BodyHandlers.ofString());
    }

    private String text(String url) {
        try {
            return http.send(HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(2)).GET().build(),
                    HttpResponse.BodyHandlers.ofString()).body();
        } catch (Exception failure) { throw new AssertionError(failure); }
    }

    @Test void actualScriptReportsMissingBabelParserBeforeBuilding() throws Exception {
        Path frontend = Path.of("../frontend").toAbsolutePath().normalize();
        Path modules = Files.createDirectories(temporary.resolve("node_modules"));
        for (String name : List.of("esbuild", "@babel/core")) {
            Path stub = Files.createDirectories(modules.resolve(name));
            Files.writeString(stub.resolve("index.js"), "module.exports = {};");
        }
        Path root = Files.createDirectories(temporary.resolve("project"));
        Files.writeString(root.resolve("index.tsx"), "export default null;");
        var launcher = new LivePreviewLauncher(json, frontend.resolve("live-preview").toString(), "", modules.toString(),
                "node", temporary.resolve("data").toString());
        var preview = launcher.launch(root, new ProjectFilmConfig.FilmConfig("index.tsx", "Main", 960, 540, 30));
        try {
            var failure = assertThrows(com.fengmotion.server.common.ApiException.class,
                    () -> preview.awaitReady(Duration.ofSeconds(10)));
            assertEquals("live_preview_unavailable", failure.getCode());
            try (var logs = Files.list(temporary.resolve("data/logs/live-preview"))) {
                Path stdout = logs.filter(file -> file.toString().endsWith(".stdout.log")).findFirst().orElseThrow();
                var signal = json.readTree(Files.readString(stdout).lines().findFirst().orElseThrow());
                assertEquals("dependency_missing", signal.path("code").asText());
                assertTrue(signal.path("message").asText().contains("@babel/parser"));
            }
        } finally { preview.stop(); }
    }

    private String buildError(String url) {
        try {
            var response = http.send(HttpRequest.newBuilder(URI.create(url + "events")).timeout(Duration.ofSeconds(2))
                    .GET().build(), HttpResponse.BodyHandlers.ofInputStream());
            try (var reader = new java.io.BufferedReader(new java.io.InputStreamReader(response.body()))) {
                assertEquals("event: hello", reader.readLine());
                return json.readTree(reader.readLine().substring(6)).path("error").asText("");
            }
        } catch (Exception failure) { throw new AssertionError(failure); }
    }

    private static void await(BooleanSupplier check) throws Exception {
        long end = System.nanoTime() + Duration.ofSeconds(15).toNanos();
        while (System.nanoTime() < end) {
            if (check.getAsBoolean()) return;
            Thread.sleep(100);
        }
        fail("preview did not rebuild within 15 seconds");
    }
}
