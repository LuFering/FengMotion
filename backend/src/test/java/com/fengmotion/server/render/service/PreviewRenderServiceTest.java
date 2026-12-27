package com.fengmotion.server.render.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Instant;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.IntConsumer;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.service.ProjectFilmConfig;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.store.ProjectRepository;

class PreviewRenderServiceTest {
    @TempDir
    Path tempDir;

    private record Fixture(PreviewRenderService service, ProjectFilmRenderer renderer,
                           ProjectWorktreeService worktrees, Path root) {}

    private Fixture createFixture() throws Exception {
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

        ProjectFilmRenderer renderer = mock(ProjectFilmRenderer.class);
        ProjectWorktreeService worktrees = mock(ProjectWorktreeService.class);
        ProjectOperationLock lock = new ProjectOperationLock();

        String initialHash = ProjectWorktreeService.fingerprint(root);
        when(worktrees.read("p1")).thenReturn(new ProjectWorktreeService.State("p1", 1, initialHash, null, true, "dirty", false, null));

        return new Fixture(new PreviewRenderService(projects, configs, renderer, worktrees, lock), renderer, worktrees, root);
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
