package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.Executors;

import static org.junit.jupiter.api.Assertions.*;

class BotTurnTest {
    @TempDir Path root;
    final ObjectMapper json = new ObjectMapper();
    final ArrayDeque<Runnable> queue = new ArrayDeque<>();
    final ObjectNode input = json.createObjectNode().put("botId", "subtitle").put("capability", "subtitle.line_length.v1")
            .put("key", "first").put("text", "甲🌙\r\n\r\n乙丙丁\n").put("maxChars", 2);

    private BotTurn scope() { return new BotTurn(root, "project", "chat", "request", queue::add); }
    private ObjectNode ref(ObjectNode task) { return json.createObjectNode().put("taskId", task.get("taskId").textValue()); }

    @Test void onlyEquivalentEngineeringInputsInTheSameTurnAndSourceAreReused() {
        var row = json.createObjectNode().put("projectId", "p").put("sessionId", "s").put("requestId", "r")
                .put("botId", "subtitle").put("capability", "subtitle.reflow.v1").put("sourceHash", "source").put("baseVersion", 0);
        row.putObject("input").put("track", "public/captions/main.json");
        var alias = row.deepCopy().put("taskId", "first").put("state", "awaiting_info").put("baseVersion", 0L);
        alias.putObject("input").put("maxChars", 16).put("track", "captions/main.json");
        assertTrue(BotProjectTasks.sameDispatch(row, alias));
        assertFalse(row.path("input").has("maxChars"));
        for (String field : List.of("projectId", "sessionId", "requestId", "botId", "capability", "sourceHash", "previousTaskId"))
            assertFalse(BotProjectTasks.sameDispatch(row, alias.deepCopy().put(field, "other")), field);
        assertFalse(BotProjectTasks.sameDispatch(row, alias.deepCopy().put("baseVersion", 1)));
        alias.withObject("input").put("maxChars", 10);
        assertFalse(BotProjectTasks.sameDispatch(row, alias));
        alias.withObject("input").put("maxChars", 16).put("track", "captions/other.json");
        assertFalse(BotProjectTasks.sameDispatch(row, alias));
        row.put("botId", "visual").put("capability", "asset.repair.v1");
        row.putObject("input").put("replacement", "public/uploads/a.png").put("expectedSha256", "AA".repeat(32));
        var photo = row.deepCopy();
        photo.putObject("input").put("replacement", "uploads/a.png").put("expectedSha256", "aa".repeat(32));
        assertTrue(BotProjectTasks.sameDispatch(row, photo));
        photo.withObject("input").put("replacement", "uploads/b.png");
        assertFalse(BotProjectTasks.sameDispatch(row, photo));
    }

    @Test void adoptionNeedsAnExplicitEditAndHonoursInspectionOnlyRequests() {
        for (String instruction : List.of("只检查字幕，不要断行", "先别应用修复结果", "修好后等我确认", "请给建议，禁止写回", "preview only, fix later", "检查一下"))
            assertFalse(BotTurn.allowsAdoption(instruction), instruction);
        assertTrue(BotTurn.allowsAdoption("把字幕分成两行，不改原文。"));
        assertTrue(BotProjectTasks.mentioned("用 captions/main.json。", "captions/main.json"));
        assertFalse(BotProjectTasks.mentioned("用别的目录 other/captions/main.json", "captions/main.json"));
        assertFalse(BotProjectTasks.mentioned("用 captions/main.json.bak", "captions/main.json"));
        assertEquals("captions/main.json", BotCaptionReflow.explicitTrack("main", "选择 captions/main.json。"));
        assertEquals("main", BotCaptionReflow.explicitTrack("main", "选择 captions/main.json 还是 captions/main.srt？"));
        assertEquals("main", BotCaptionReflow.explicitTrack("main", "请检查字幕。"));
    }

    @Test void subtitleBreaksPreserveAllCodePointsAndNeverSplitWordsOrNumbers() throws Exception {
        BotCaptionReflow.verify("山风🌙茶园", "山风🌙\n茶园", 3);
        for (String bad : List.of("山风茶园", "山风🌙茶园", "山风\n🌙\n茶园", "山风🌙茶园\n"))
            assertThrows(java.io.IOException.class, () -> BotCaptionReflow.verify("山风🌙茶园", bad, 3));
        for (String bad : List.of("12\n%", "A\nI", "茶园\n，清晨"))
            assertThrows(java.io.IOException.class, () -> BotCaptionReflow.verify(bad.replace("\n", ""), bad, 10));
    }

    @Test void submitsOnceAndVerifiesRealFileWithoutEchoingText() throws Exception {
        try (var bots = scope()) {
            var list = bots.invoke("fm_bot_list", json.createObjectNode());
            assertEquals("小字", list.at("/bots/0/name").asText());
            var task = bots.invoke("fm_bot_dispatch", input);
            var ref = ref(task);
            assertEquals("queued", task.path("state").asText());
            assertFalse(bots.invoke("fm_bot_result", ref).has("report"));
            assertEquals(task, bots.invoke("fm_bot_dispatch", input.deepCopy()));
            assertEquals("task_idempotency_conflict", bots.invoke("fm_bot_dispatch", input.deepCopy().put("text", "other")).path("error").asText());
            assertEquals(1, queue.size());
            queue.remove().run();
            assertFalse(bots.invoke("fm_bot_status", ref).has("report"));
            var delivered = bots.invoke("fm_bot_result", ref);
            assertEquals("delivered", delivered.path("state").asText());
            var report = json.readTree(Files.readString(root.resolve(delivered.get("artifact").textValue())));
            assertEquals(delivered.get("report"), report);
            assertEquals("[2,0,3]", report.get("lengths").toString());
            assertEquals("[3]", report.get("overLimitLines").toString());
            assertFalse(report.toString().contains("甲"));
            assertEquals("request", report.get("requestId").asText());
            assertEquals("delivered", bots.invoke("fm_bot_cancel", ref).path("state").asText());
            assertEquals(ref, ref(bots.invoke("fm_bot_dispatch", input)));
            assertTrue(queue.isEmpty());
        }
    }

    @Test void retrievalRefusesChangedMissingOrRedirectedReports() throws Exception {
        try (var bots = scope()) {
            var ref = ref(bots.invoke("fm_bot_dispatch", input));
            queue.remove().run();
            var result = bots.invoke("fm_bot_result", ref);
            var file = root.resolve(result.get("artifact").textValue());
            var original = Files.readString(file);
            Files.writeString(file, original + " ");
            assertUnavailable(bots, ref);
            Files.delete(file);
            assertUnavailable(bots, ref);
            var copy = Files.writeString(root.resolve("another-report.json"), original);
            Files.createSymbolicLink(file, copy);
            assertUnavailable(bots, ref);
            assertTrue(queue.isEmpty());
        }
    }

    private static void assertUnavailable(BotTurn bots, ObjectNode ref) {
        var result = bots.invoke("fm_bot_result", ref);
        assertEquals("report_unavailable", result.path("error").asText());
        assertFalse(result.has("report"));
        assertFalse(result.has("artifact"));
        assertEquals("delivered", bots.invoke("fm_bot_status", ref).path("state").asText());
    }

    @Test void rejectsForeignAccessAndStopsOnExplicitOrParentCancel() {
        var a = scope();
        try (var b = new BotTurn(root.resolve("other"), "other", "chat", "other-request", queue::add)) {
            var first = ref(a.invoke("fm_bot_dispatch", input));
            for (String tool : List.of("status", "cancel", "result")) {
                assertEquals("task_not_found", b.invoke("fm_bot_" + tool, first).path("error").asText());
            }
            for (int i = 0; i < 2; i++) assertEquals("cancelled", a.invoke("fm_bot_cancel", first).path("state").asText());
            assertFalse(a.invoke("fm_bot_result", first).has("artifact"));
            a.invoke("fm_bot_dispatch", input.deepCopy().put("key", "other"));
            a.close();
            assertEquals("turn_closed", a.invoke("fm_bot_dispatch", input).path("error").asText());
            queue.forEach(Runnable::run);
            assertFalse(Files.exists(root.resolve(".fengmotion")));
        }
    }

    @Test void interruptedWorkerCannotPublishALateSuccess() throws Exception {
        var started = new CountDownLatch(1);
        var interrupted = new CountDownLatch(1);
        var finish = new CountDownLatch(1);
        try (var executor = Executors.newSingleThreadExecutor();
             var bots = new BotTurn(root, "project", "chat", "request", executor, (text, limit) -> {
                 started.countDown();
                 try {
                     finish.await(5, TimeUnit.SECONDS);
                 } catch (InterruptedException stopped) {
                     interrupted.countDown();
                     try { finish.await(5, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
                 }
                 return SubtitleLineReport.check(text, limit);
             })) {
            var task = ref(bots.invoke("fm_bot_dispatch", input));
            assertTrue(started.await(3, TimeUnit.SECONDS));
            assertEquals("cancelling", bots.invoke("fm_bot_cancel", task).path("state").asText());
            assertTrue(interrupted.await(3, TimeUnit.SECONDS));
            finish.countDown();
            executor.submit(() -> {}).get(3, TimeUnit.SECONDS);
            assertEquals("cancelled", bots.invoke("fm_bot_status", task).path("state").asText());
            assertFalse(bots.invoke("fm_bot_result", task).has("artifact"));
            assertFalse(Files.exists(root.resolve(".fengmotion")));
        }
    }

    @Test void validatesCapabilityBudgetAndInputShape() {
        try (var bots = scope()) {
            for (var invalid : List.of(input.deepCopy().put("text", "x\n".repeat(257)),
                    input.deepCopy().put("text", " ".repeat(16385)), input.deepCopy().put("key", "../other"),
                    input.deepCopy().put("path", "/path"), input.deepCopy().put("maxChars", 0),
                    input.deepCopy().put("maxChars", 1.2), input.deepCopy().put("capability", "write"))) {
                assertTrue(bots.invoke("fm_bot_dispatch", invalid).has("error"));
            }
            assertTrue(queue.isEmpty());
            for (int i = 0; i < 8; i++) assertFalse(bots.invoke("fm_bot_dispatch", input.deepCopy().put("key", "k" + i)).has("error"));
            assertEquals("task_budget_exceeded", bots.invoke("fm_bot_dispatch", input).path("error").asText());
        }
    }

    @Test void unsafeReportDirectoryFailsClosed() throws Exception {
        var outside = Files.createDirectory(root.resolve("outside"));
        Files.createSymbolicLink(root.resolve(".fengmotion"), outside);
        try (var bots = scope()) {
            var ref = ref(bots.invoke("fm_bot_dispatch", input));
            queue.remove().run();
            var failed = bots.invoke("fm_bot_result", ref);
            assertEquals("failed", failed.path("state").asText());
            assertFalse(failed.has("artifact"));
            assertFalse(Files.exists(outside.resolve("bot-reports")));
        }
    }

    @Test void onlyExplicitCodexDraftCanEnableToolsAndSkillResolutionPreservesOptIn() throws Exception {
        var body = json.createObjectNode().put("sessionId", "chat").put("userMessageId", "user")
                .put("requestId", "request").put("outputMode", "draft").put("harness", "codex").put("botDispatch", true);
        var valid = json.treeToValue(body, CreateRequest.class).withSkill("none").withSkillStep(null);
        assertTrue(valid.botDispatch());
        valid.validateOutputMode();
        for (var invalid : List.of(body.deepCopy().put("outputMode", "ask"), body.deepCopy().put("harness", "claude"),
                body.deepCopy().put("sessionId", ""), body.deepCopy().put("skillStep", "step"))) {
            assertThrows(ApiException.class, () -> json.treeToValue(invalid, CreateRequest.class).validateOutputMode());
        }
        var precise = body.deepCopy().put("sourceHash", "files=0;sha256=empty").put("baseVersion", 0);
        precise.putObject("target").put("file", "src/Card.tsx").put("line", 1).put("column", 2).put("code", "<Title />");
        var error = assertThrows(ApiException.class, () -> json.treeToValue(precise, CreateRequest.class).validateOutputMode());
        assertEquals("capability_unavailable", error.getCode());
        body.remove("botDispatch");
        assertFalse(json.valueToTree(json.treeToValue(body, CreateRequest.class)).has("botDispatch"));
    }
}
