package com.fengmotion.server.fx.service.preview;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.fx.service.preview.FxPreviewRuntime.Scene;

/** 调度逻辑：用一个按同样协议回报的假渲染进程，不打包、不开浏览器。 */
class FxPreviewRenderJobsTest {
    private static final String FAKE_WORKER = String.join("\n",
            "const fs = require('fs'), path = require('path')",
            "const rl = require('readline').createInterface({ input: process.stdin })",
            "const delay = Number(process.env.FAKE_DELAY_MS || 200), order = process.env.FAKE_ORDER",
            "const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n')",
            "say({ type: 'ready', scenes: 0, bundle: 'fake', browser: 'fake', ms: 0 })",
            "const q = []; let cur = null",
            "function next() {",
            "  if (cur || !q.length) return",
            "  const c = q.shift(); cur = { id: c.id }",
            "  say({ type: 'progress', id: c.id, percent: 50 })",
            "  cur.timer = setTimeout(() => {",
            "    fs.mkdirSync(path.dirname(c.out), { recursive: true }); fs.writeFileSync(c.out, 'mp4:' + c.path)",
            "    fs.appendFileSync(order, c.path + '\\n')",
            "    say({ type: 'done', id: c.id, ok: true, frames: 30, width: 640, height: 360 }); cur = null; next()",
            "  }, delay)",
            "}",
            "rl.on('line', (l) => { const c = JSON.parse(l)",
            "  if (c.cmd === 'render') { q.push(c); next() }",
            "  else if (c.cmd === 'cancel' && cur && cur.id === c.id) { clearTimeout(cur.timer); say({ type: 'done', id: c.id, ok: false, cancelled: true, error: 'cancelled' }); cur = null; next() }",
            "  else if (c.cmd === 'quit') process.exit(0) })",
            "rl.on('close', () => process.exit(0))");

    @TempDir Path dir;
    private FxPreviewRenderJobs jobs;

    private static final class FakeRuntime extends FxPreviewRuntime {
        final List<Scene> scenes;
        final Path script;
        final Path order;
        final long delayMs;
        FakeRuntime(List<Scene> scenes, Path script, Path order, long delayMs) {
            super(new ObjectMapper());
            this.scenes = scenes; this.script = script; this.order = order; this.delayMs = delayMs;
        }
        @Override public List<Scene> list() { return scenes; }
        @Override public Process startWorker(Path log) throws IOException {
            Files.createDirectories(log.getParent());
            ProcessBuilder builder = new ProcessBuilder("node", script.toString()).redirectError(log.toFile());
            builder.environment().put("FAKE_DELAY_MS", String.valueOf(delayMs));
            builder.environment().put("FAKE_ORDER", order.toString());
            return builder.start();
        }
    }

    private static Scene scene(String path) {
        try {
            byte[] digest = java.security.MessageDigest.getInstance("SHA-256").digest(path.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return new Scene(FxPreviewStore.key("p", path), "p", path, java.util.HexFormat.of().formatHex(digest));
        } catch (java.security.NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private Path order() { return dir.resolve("order.txt"); }

    private FxPreviewRenderJobs jobs(List<Scene> scenes, long delayMs) throws IOException {
        Path script = dir.resolve("fake-worker.cjs");
        Files.writeString(script, FAKE_WORKER);
        Files.writeString(order(), "");
        ObjectMapper json = new ObjectMapper();
        jobs = new FxPreviewRenderJobs(new FakeRuntime(scenes, script, order(), delayMs),
                new FxPreviewStore(json, dir.resolve("data").toString()), json);
        return jobs;
    }

    @AfterEach
    void close() { if (jobs != null) jobs.close(); }

    private static void await(BooleanSupplier condition, long ms) throws InterruptedException {
        long deadline = System.currentTimeMillis() + ms;
        while (!condition.getAsBoolean()) {
            if (System.currentTimeMillis() > deadline) fail("等待超时");
            Thread.sleep(50);
        }
    }

    private String state(String path) {
        return jobs.snapshot().items().stream().filter(item -> item.path().equals(path))
                .map(FxPreviewRenderJobs.Item::state).findFirst().orElse("none");
    }

    private List<String> rendered() throws IOException {
        return Files.readAllLines(order()).stream().filter(line -> !line.isBlank()).toList();
    }

    @Test
    void hoverRequestJumpsAheadOfBatchAndFinishedScenesAreNotRenderedAgain() throws Exception {
        List<Scene> scenes = List.of(scene("s1"), scene("s2"), scene("s3"), scene("s4"));
        jobs(scenes, 200);
        assertEquals(4, jobs.startBatch(List.of()).total());
        assertEquals("queued", jobs.request("p", "s4").state());
        await(() -> scenes.stream().allMatch(s -> "ready".equals(state(s.path()))), 15000);

        List<String> order = rendered();
        assertEquals(4, order.size(), "每条只渲染一次");
        assertTrue(order.indexOf("s4") < order.indexOf("s2") && order.indexOf("s4") < order.indexOf("s3"), "悬停插队应排在剩余批量之前：" + order);
        assertEquals(4, jobs.snapshot().cachedCount());

        assertEquals(0, jobs.startBatch(List.of()).total(), "指纹未变，不再排队");
        assertEquals("ready", jobs.request("p", "s1").state());
        Thread.sleep(400);
        assertEquals(4, rendered().size());
    }

    @Test
    void pauseStopsOnlyBatchWhileHoverRequestsStillRender() throws Exception {
        List<Scene> scenes = List.of(scene("a1"), scene("a2"), scene("a3"), scene("a4"));
        jobs(scenes, 200);
        jobs.startBatch(List.of());
        assertTrue(jobs.pause().paused());
        jobs.request("p", "a4");
        await(() -> "ready".equals(state("a4")), 15000);
        Thread.sleep(800);
        /* 暂停时最多把手上那一条批量做完 */
        assertTrue(rendered().size() <= 2, "暂停后批量不应继续：" + rendered());
        assertTrue(jobs.snapshot().batch().remaining() > 0);

        assertFalse(jobs.resume().paused());
        await(() -> scenes.stream().allMatch(s -> "ready".equals(state(s.path()))), 15000);
        assertFalse(jobs.snapshot().batch().active());
    }

    @Test
    void cancelBatchStopsCurrentRenderAndClearsQueue() throws Exception {
        List<Scene> scenes = List.of(scene("c1"), scene("c2"), scene("c3"));
        jobs(scenes, 3000);
        jobs.startBatch(List.of());
        await(() -> jobs.snapshot().current() != null, 15000);
        jobs.cancelBatch();
        await(() -> jobs.snapshot().current() == null, 5000);
        Thread.sleep(500);

        assertTrue(rendered().isEmpty(), "取消后不应有视频落盘：" + rendered());
        assertFalse(jobs.snapshot().batch().active());
        assertEquals(0, jobs.snapshot().cachedCount());
        scenes.forEach(s -> assertEquals("none", state(s.path())));
    }
}
