package com.fengmotion.server.render.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Instant;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.IntConsumer;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.ApiExceptionHandler;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.service.ProjectFilmConfig;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.render.api.PreviewRenderController;

class PreviewRenderServiceTest {
    @TempDir
    Path tempDir;

    private record Fixture(PreviewRenderService service, ProjectFilmRenderer renderer,
                           ProjectWorktreeService worktrees, Path root) {}

    private final ProjectOperationLock lock = new ProjectOperationLock();
    private PreviewRenderService service;

    @AfterEach void close() throws InterruptedException {
        if (service != null) {
            service.shutdown();
            awaitCleanup();
        }
    }

    private Fixture createFixture() throws Exception {
        return createFixture(mock(ProjectFilmRenderer.class));
    }

    private Fixture createFixture(ProjectFilmRenderer renderer) throws Exception {
        Path root = tempDir.resolve("proj");
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("film.config.json"),
                "{\"entry\":\"src/index.tsx\",\"compositionId\":\"Main\",\"width\":1280,\"height\":720,\"fps\":30}");
        Files.writeString(root.resolve("src/index.tsx"), "export const ok = true;\n");

        ProjectRepository projects = mock(ProjectRepository.class);
        Project project = mock(Project.class);
        when(project.rootPath()).thenReturn(root.toString());
        when(projects.findById("p1")).thenReturn(Optional.of(project));

        ProjectFilmConfig configs = mock(ProjectFilmConfig.class);
        when(configs.read(root)).thenReturn(new ProjectFilmConfig.FilmConfig("src/index.tsx", "Main", 1280, 720, 30));

        ProjectWorktreeService worktrees = mock(ProjectWorktreeService.class);
        when(worktrees.read("p1")).thenAnswer(inv -> new ProjectWorktreeService.State(
                "p1", 1, ProjectWorktreeService.fingerprint(root), null, true, "dirty", lock.isBusy("p1"), null));
        service = new PreviewRenderService(projects, configs, renderer, worktrees, lock);
        return new Fixture(service, renderer, worktrees, root);
    }

    @Test
    void rendersPreviewCachesPrunesAndHitsCacheWithoutRerendering() throws Exception {
        Fixture f = createFixture();
        String hash = ProjectWorktreeService.fingerprint(f.root());
        String key = PreviewRenderService.hashKey(hash);
        Path cacheDir = f.root().resolve(PreviewRenderService.CACHE_DIR);
        Files.createDirectories(cacheDir);
        for (int i = 1; i <= 3; i++) {
            Path old = cacheDir.resolve(String.format("%016x.mp4", i));
            Files.writeString(old, "old-" + i);
            Files.setLastModifiedTime(old, FileTime.from(Instant.now().minusSeconds(100 - i)));
        }

        when(f.renderer().renderWithProgress(eq(f.root()), any(), any(), eq(ProjectFilmRenderer.Quality.PREVIEW), any()))
                .thenAnswer(inv -> {
                    Path out = inv.getArgument(2);
                    IntConsumer onProgress = inv.getArgument(4);
                    onProgress.accept(55);
                    Files.write(out, "fake-mp4-bytes".getBytes());
                    return new ProjectFilmRenderer.Result(out, 150, 1280, 720, 30.0, null);
                });

        PreviewRenderService.Status started = f.service().start("p1");
        assertEquals("rendering", started.state());

        PreviewRenderService.Status ready = awaitState(f.service(), "p1", "ready");
        assertEquals("ready", ready.state());
        assertEquals("/projects/p1/preview-render/video/" + key + ".mp4", ready.videoPath());
        assertEquals(5.0, ready.durationSeconds());
        assertEquals(1280, ready.width());
        assertTrue(Files.exists(cacheDir.resolve(key + ".mp4")));
        assertTrue(Files.notExists(cacheDir.resolve("0000000000000001.mp4")));

        long cachedCount;
        try (var stream = Files.list(cacheDir)) {
            cachedCount = stream.filter(p -> p.toString().endsWith(".mp4")).count();
        }
        assertEquals(PreviewRenderService.MAX_CACHED_FILES, cachedCount);

        // 缓存命中直接返回 ready，不再调用渲染器
        PreviewRenderService.Status hit = f.service().start("p1");
        assertEquals("ready", hit.state());
        assertEquals("/projects/p1/preview-render/video/" + key + ".mp4", hit.videoPath());
        verify(f.renderer(), times(1)).renderWithProgress(eq(f.root()), any(), any(),
                eq(ProjectFilmRenderer.Quality.PREVIEW), any());
    }

    @Test
    void cancelInterruptsActiveRenderAndCleansTempFile() throws Exception {
        Fixture f = createFixture();
        CountDownLatch entered = new CountDownLatch(1);
        CountDownLatch interrupted = new CountDownLatch(1);
        when(f.renderer().renderWithProgress(eq(f.root()), any(), any(), eq(ProjectFilmRenderer.Quality.PREVIEW), any()))
                .thenAnswer(inv -> {
                    Path out = inv.getArgument(2);
                    Files.write(out, "partial".getBytes());
                    entered.countDown();
                    try {
                        Thread.sleep(10_000);
                    } catch (InterruptedException e) {
                        interrupted.countDown();
                        throw new RuntimeException("interrupted", e);
                    }
                    return new ProjectFilmRenderer.Result(out, 30, 1280, 720, 30.0, null);
                });

        PreviewRenderService.Status started = f.service().start("p1");
        assertEquals("rendering", started.state());
        assertTrue(entered.await(3, TimeUnit.SECONDS));

        PreviewRenderService.Status cancelled = f.service().cancel("p1");
        assertEquals("cancelled", cancelled.state());
        assertTrue(interrupted.await(3, TimeUnit.SECONDS));

        Path cacheDir = f.root().resolve(PreviewRenderService.CACHE_DIR);
        Thread.sleep(150);
        try (var stream = Files.list(cacheDir)) {
            assertEquals(0, stream.count());
        }
    }

    @Test
    void resolveVideoRejectsInvalidNameAndSymlink() throws Exception {
        Fixture f = createFixture();
        Path cacheDir = f.root().resolve(PreviewRenderService.CACHE_DIR);
        Files.createDirectories(cacheDir);
        assertThrows(ApiException.class, () -> f.service().resolveVideo("p1", "../secret.mp4"));
        assertThrows(ApiException.class, () -> f.service().resolveVideo("p1", "not-hex.mp4"));

        Path external = tempDir.resolve("outside.mp4");
        Files.writeString(external, "x");
        Path link = cacheDir.resolve("0123456789abcdef.mp4");
        Files.createSymbolicLink(link, external);
        assertThrows(ApiException.class, () -> f.service().resolveVideo("p1", "0123456789abcdef.mp4"));
    }

    @Test
    void backgroundResultIsSharedWithManualPreviewAndSurvivesScopedCleanup() throws Exception {
        Fixture f = createFixture();
        String hash = ProjectWorktreeService.fingerprint(f.root());
        when(f.renderer().renderWithProgress(any(), any(), any(), eq(ProjectFilmRenderer.Quality.BACKGROUND), any()))
                .thenAnswer(inv -> {
                    Path output = inv.getArgument(2);
                    Files.writeString(output, "background");
                    return new ProjectFilmRenderer.Result(output, 120, 1280, 720, 30);
                });
        f.service().startBackground("p1", hash, "workbench");
        var ready = awaitState(f.service(), "p1", "ready");
        assertEquals("ready", ready.state());
        assertEquals(ready, f.service().cancelBackground("p1", "workbench"));
        assertEquals(ready, f.service().start("p1"));
        assertEquals(hash, ProjectWorktreeService.fingerprint(f.root()));
        verify(f.renderer(), times(1)).renderWithProgress(any(), any(), any(), any(), any());
    }

    @Test
    void httpCancellationCanOvertakeStartAndNeverCancelsManualOrNewerWork() throws Exception {
        var f = createFixture();
        var mvc = MockMvcBuilders.standaloneSetup(new PreviewRenderController(f.service()))
                .setControllerAdvice(new ApiExceptionHandler()).build();
        String url = "/api/projects/p1/preview-render";
        String hash = ProjectWorktreeService.fingerprint(f.root());
        mvc.perform(post(url).param("background", "true").param("sourceHash", "stale"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error.code").value("source_changed"));
        mvc.perform(delete(url).param("background", "true").param("requestId", " "))
                .andExpect(status().isBadRequest());
        mvc.perform(delete(url).param("background", "true").param("requestId", "old"))
                .andExpect(status().isOk());
        mvc.perform(post(url).param("background", "true").param("requestId", "old").param("sourceHash", hash))
                .andExpect(status().isOk()).andExpect(jsonPath("$.state").value("cancelled"));
        verifyNoInteractions(f.renderer());

        CountDownLatch entered = new CountDownLatch(1);
        when(f.renderer().renderWithProgress(any(), any(), any(), any(), any())).thenAnswer(inv -> {
            entered.countDown();
            Thread.sleep(10_000);
            throw new AssertionError("expected interrupt");
        });
        mvc.perform(post(url).param("background", "true").param("requestId", "new").param("sourceHash", hash))
                .andExpect(status().isOk()).andExpect(jsonPath("$.state").value("rendering"));
        assertTrue(entered.await(3, TimeUnit.SECONDS));
        mvc.perform(delete(url).param("background", "true").param("requestId", "old"))
                .andExpect(jsonPath("$.state").value("rendering"));
        mvc.perform(get(url)).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.sourceHash").value(hash));
        mvc.perform(delete(url).param("background", "true").param("requestId", "new"))
                .andExpect(jsonPath("$.state").value("cancelled"));
        mvc.perform(post(url)).andExpect(jsonPath("$.state").value("rendering"));
        mvc.perform(delete(url).param("background", "true"))
                .andExpect(jsonPath("$.state").value("rendering"));
        mvc.perform(delete(url)).andExpect(jsonPath("$.state").value("cancelled"));
    }

    @Test
    void preemptionDoesNotWaitForLateResultOrLetItOverwriteSameHashRetry() throws Exception {
        var f = createFixture();
        var started = new CountDownLatch(1);
        var interrupted = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(f.renderer().renderWithProgress(any(), any(), any(), any(), any())).thenAnswer(inv -> {
            Path output = inv.getArgument(2);
            if (inv.getArgument(3) == ProjectFilmRenderer.Quality.BACKGROUND) {
                Files.writeString(output, "partial");
                started.countDown();
                try {
                    Thread.sleep(10_000);
                } catch (InterruptedException ignored) {
                    interrupted.countDown();
                    assertTrue(release.await(5, TimeUnit.SECONDS));
                }
                inv.<IntConsumer>getArgument(4).accept(99);
                Files.writeString(output, "obsolete");
            } else {
                Files.writeString(output, "manual");
            }
            return new ProjectFilmRenderer.Result(output, 120, 1280, 720, 30);
        });
        String hash = ProjectWorktreeService.fingerprint(f.root());
        f.service().startBackground("p1", hash, "silent");
        assertTrue(started.await(3, TimeUnit.SECONDS));
        assertFalse(lock.isBusy("p1"));
        try (var reader = lock.participate("p1"); var other = lock.participateForeground("p2")) {
            assertEquals("rendering", f.service().inspect("p1").state());
        }
        lock.acquire("p1");
        try {
            assertTrue(interrupted.await(3, TimeUnit.SECONDS));
            assertEquals("cancelled", f.service().inspect("p1").state());
            assertEquals("project_busy", assertThrows(ApiException.class,
                    () -> f.service().startBackground("p1", hash, "during")).getCode());
        } finally {
            lock.release("p1");
        }
        try {
            f.service().start("p1");
            assertEquals("ready", awaitState(f.service(), "p1", "ready").state());
        } finally {
            release.countDown();
        }
        awaitCleanup();
        var ready = f.service().inspect("p1");
        assertEquals(4.0, ready.durationSeconds());
        assertEquals("manual", Files.readString(f.service().resolveVideo("p1", PreviewRenderService.hashKey(hash) + ".mp4")));
        try (var files = Files.list(f.root().resolve(PreviewRenderService.CACHE_DIR))) {
            assertEquals(1, files.count());
        }
    }

    @Test
    void externalEditWithoutPollingInterruptsRealNodeAndItsChildAndRemovesTempFile() throws Exception {
        Files.writeString(tempDir.resolve("render-project.mjs"), """
                import {spawn} from 'node:child_process';
                import {writeFileSync} from 'node:fs';
                const child = spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 20000)']);
                writeFileSync(process.argv[process.argv.indexOf('--out')+1], 'partial');
                writeFileSync('processes.txt', process.pid + ' ' + child.pid);
                setTimeout(()=>{}, 20000);
                """);
        var renderer = new ProjectFilmRenderer(new ObjectMapper());
        ReflectionTestUtils.setField(renderer, "nodeBinary", "node");
        ReflectionTestUtils.setField(renderer, "remotionDir", tempDir.toString());
        ReflectionTestUtils.setField(renderer, "timeoutSeconds", 60L);
        var f = createFixture(renderer);
        f.service().startBackground("p1", null, null);
        Path pids = f.root().resolve("processes.txt");
        for (int i = 0; i < 250 && !Files.exists(pids); i++) Thread.sleep(20);
        assertTrue(Files.exists(pids));
        Files.writeString(f.root().resolve("src/index.tsx"), "export const ok = false;");
        for (String value : Files.readString(pids).split(" ")) {
            var handle = ProcessHandle.of(Long.parseLong(value));
            if (handle.isPresent()) handle.get().onExit().get(5, TimeUnit.SECONDS);
        }
        awaitCleanup();
        assertEquals("idle", f.service().inspect("p1").state());
        try (var files = Files.list(f.root().resolve(PreviewRenderService.CACHE_DIR))) {
            assertEquals(0, files.count());
        }
    }

    private void awaitCleanup() throws InterruptedException {
        for (int i = 0; i < 250; i++) {
            try (var deletion = lock.beginDeletion("p1")) {
                return;
            } catch (ApiException busy) {
                assertEquals("project_busy", busy.getCode());
                Thread.sleep(20);
            }
        }
        throw new AssertionError("preview worker did not release project");
    }

    private static PreviewRenderService.Status awaitState(PreviewRenderService service, String projectId, String target)
            throws InterruptedException {
        long deadline = System.currentTimeMillis() + 5_000;
        PreviewRenderService.Status status = service.inspect(projectId);
        while (!target.equals(status.state()) && System.currentTimeMillis() < deadline) {
            Thread.sleep(50);
            status = service.inspect(projectId);
        }
        return status;
    }
}
