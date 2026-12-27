package com.fengmotion.server.harness.client;

import static org.junit.jupiter.api.Assertions.fail;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.io.PipedInputStream;
import java.io.PipedOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.harness.client.DshSdkSession.Listener;
import com.fengmotion.server.harness.service.HarnessService.ModelEntry;

class AcpSessionTest {

    @TempDir
    Path dir;

    private final ObjectMapper json = new ObjectMapper();

    @Test
    void runsNewSessionWithReadbackConfigAndMapsEventsAndPermissionRejection() throws Exception {
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            String method = frame.path("method").asText("");
            if ("initialize".equals(method)) {
                proc.send(response(frame, initializeResult(1, true, "/test", true, true, false)));
            } else if ("session/new".equals(method)) {
                proc.send(response(frame, newSessionResult("sess-1", modelAndEffort("provider/a", "low"))));
            } else if ("session/set_config_option".equals(method)) {
                String configId = frame.path("params").path("configId").asText("");
                String value = frame.path("params").path("value").asText("");
                if ("model".equals(configId) && "provider/b".equals(value)) {
                    proc.send(response(frame, configResult(
                            modelOption("provider/b"),
                            effortOption("effort", "default", List.of("low", "medium", "high", "default")))));
                } else if ("effort".equals(configId) && "high".equals(value)) {
                    proc.send(response(frame, configResult(
                            modelOption("provider/b"),
                            effortOption("effort", "high", List.of("low", "medium", "high", "default")))));
                } else {
                    proc.send(error(frame, -32602, "unexpected config"));
                }
            } else if ("session/prompt".equals(method)) {
                proc.send(updateFrame("sess-1", textUpdate("agent_message_chunk", "Hel")));
                proc.send(updateFrame("sess-1", textUpdate("agent_thought_chunk", "thinking...")));
                ObjectNode toolCall = json.createObjectNode();
                toolCall.put("sessionUpdate", "tool_call");
                toolCall.put("toolCallId", "tool-1");
                toolCall.put("title", "Read file");
                toolCall.put("kind", "read");
                toolCall.putObject("rawInput").put("path", "a.txt");
                proc.send(updateFrame("sess-1", toolCall));
                ObjectNode toolUpdate = json.createObjectNode();
                toolUpdate.put("sessionUpdate", "tool_call_update");
                toolUpdate.put("toolCallId", "tool-1");
                toolUpdate.put("status", "completed");
                ArrayNode content = toolUpdate.putArray("content");
                content.addObject().put("type", "content")
                        .putObject("content").put("type", "text").put("text", "file body");
                proc.send(updateFrame("sess-1", toolUpdate));
                ObjectNode usageUpdate = json.createObjectNode();
                usageUpdate.put("sessionUpdate", "usage_update");
                usageUpdate.put("used", 250);
                usageUpdate.put("size", 200000);
                usageUpdate.putObject("cumulativeUsage").put("inputTokens", 95).put("outputTokens", 8);
                proc.send(updateFrame("sess-1", usageUpdate));

                ObjectNode permission = json.createObjectNode();
                permission.put("jsonrpc", "2.0");
                permission.put("id", 900);
                permission.put("method", "session/request_permission");
                ObjectNode pp = permission.putObject("params");
                pp.put("sessionId", "sess-1");
                pp.putObject("toolCall").put("toolCallId", "tool-1").put("title", "Edit file");
                ArrayNode permissionOptions = pp.putArray("options");
                permissionOptions.addObject().put("optionId", "allow-1").put("name", "Allow")
                        .put("kind", "allow_once");
                permissionOptions.addObject().put("optionId", "reject-1").put("name", "Reject")
                        .put("kind", "reject_once");
                proc.send(permission);
                JsonNode permissionResponse = proc.readFrame();
                assertTrue(permissionResponse != null && permissionResponse.path("id").asInt() == 900);

                ObjectNode unsupported = json.createObjectNode();
                unsupported.put("jsonrpc", "2.0");
                unsupported.put("id", 901);
                unsupported.put("method", "fs/write_text_file");
                unsupported.putObject("params").put("sessionId", "sess-1")
                        .put("path", "/tmp/x").put("content", "x");
                proc.send(unsupported);
                JsonNode unsupportedResponse = proc.readFrame();
                assertTrue(unsupportedResponse != null
                        && unsupportedResponse.path("id").asInt() == 901
                        && unsupportedResponse.path("error").path("code").asInt() == -32601);

                proc.send(updateFrame("sess-1", textUpdate("agent_message_chunk", "lo")));
                ObjectNode result = json.createObjectNode();
                result.put("stopReason", "end_turn");
                ObjectNode usage = result.putObject("usage");
                usage.put("inputTokens", 100);
                usage.put("outputTokens", 20);
                usage.put("cachedReadTokens", 10);
                usage.put("cachedWriteTokens", 5);
                usage.put("totalTokens", 120);
                proc.send(response(frame, result));
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        RecordingListener listener = new RecordingListener();
        try {
            AcpSession session = new AcpSession(channel, json);
            NativeHarnesses.RunResult result = session.run(
                    new NativeHarnesses.Selection("opencode", "provider/b", "high"),
                    dir, "hello", null,
                    List.of(new DshSdkSession.InlineImage("aGVsbG8=", "image/png")),
                    listener, Duration.ofSeconds(5), null);

            assertEquals("Hello", result.answer());
            assertEquals("sess-1", result.sessionId());
            assertFalse(result.resumed());
            assertEquals(List.of("Hel", "lo"), listener.textDeltas);
            assertEquals("Hello", listener.assistantMessages.getFirst().split("\\|", -1)[0]);
            assertEquals("thinking...", listener.assistantMessages.getFirst().split("\\|", -1)[1]);
            assertEquals(List.of("thinking..."), listener.thinkingDeltas);
            assertEquals(1, listener.toolCalls.size());
            assertTrue(listener.toolCalls.getFirst().startsWith("tool-1:Read file:"));
            assertTrue(listener.toolCalls.getFirst().contains("a.txt"));
            assertEquals(List.of("tool-1:file body:false"), listener.toolResults);
            assertEquals(List.of(200000L), listener.contextWindows);
            assertEquals(List.of(250L), listener.contextUsed);
            assertEquals(List.of(new Listener.TokenUsage(85, 20, 10, 5, 120)), listener.usages);
            assertEquals(List.of("false|null"), listener.turnEnded);
            assertEquals(1, listener.idleCount);
            assertEquals(List.of("sess-1"), listener.nativeSessions);
            assertTrue(listener.diagnostics.contains("selection:OpenCode · provider/b · high"));
            assertTrue(listener.diagnostics.stream().anyMatch(d -> d.startsWith("permission:已拒绝权限请求")));

            List<JsonNode> frames = fake.frames();
            JsonNode initialize = find(frames, "initialize", 0);
            assertEquals(1, initialize.path("params").path("protocolVersion").asInt());
            assertFalse(initialize.path("params").path("clientCapabilities").path("fs")
                    .path("readTextFile").asBoolean(true));
            assertFalse(initialize.path("params").path("clientCapabilities").path("terminal").asBoolean(true));
            assertEquals("FengMotion", initialize.path("params").path("clientInfo").path("name").asText());

            JsonNode newSession = find(frames, "session/new", 0);
            assertEquals(dir.toAbsolutePath().normalize().toString(),
                    newSession.path("params").path("cwd").asText());
            assertTrue(newSession.path("params").path("mcpServers").isArray());

            JsonNode setModel = find(frames, "session/set_config_option", 0);
            assertEquals("model", setModel.path("params").path("configId").asText());
            assertEquals("provider/b", setModel.path("params").path("value").asText());
            assertEquals("sess-1", setModel.path("params").path("sessionId").asText());
            JsonNode setEffort = find(frames, "session/set_config_option", 1);
            assertEquals("effort", setEffort.path("params").path("configId").asText());
            assertEquals("high", setEffort.path("params").path("value").asText());

            JsonNode prompt = find(frames, "session/prompt", 0);
            JsonNode blocks = prompt.path("params").path("prompt");
            assertEquals("text", blocks.get(0).path("type").asText());
            assertEquals("hello", blocks.get(0).path("text").asText());
            assertEquals("image", blocks.get(1).path("type").asText());
            assertEquals("aGVsbG8=", blocks.get(1).path("data").asText());
            assertEquals("image/png", blocks.get(1).path("mimeType").asText());

            JsonNode permissionReply = findByRawId(frames, 900);
            assertEquals("selected", permissionReply.path("result").path("outcome").path("outcome").asText());
            assertEquals("reject-1", permissionReply.path("result").path("outcome").path("optionId").asText());
            assertEquals(-32601, findByRawId(frames, 901).path("error").path("code").asInt());
            assertEquals(1, countMethod(frames, "session/prompt"));
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void resumesWithSessionLoadWithoutReplayingHistory() throws Exception {
        ArrayNode initialOptions = modelAndEffort("provider/a", "low");
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            String method = frame.path("method").asText("");
            if ("initialize".equals(method)) {
                proc.send(response(frame, initializeResult(1, true, "/test", true, false, false)));
            } else if ("session/load".equals(method)) {
                proc.send(updateFrame("old-session", textUpdate("agent_message_chunk", "OLD HISTORY")));
                ObjectNode result = json.createObjectNode();
                result.set("configOptions", initialOptions);
                proc.send(response(frame, result));
            } else if ("session/set_config_option".equals(method)) {
                String configId = frame.path("params").path("configId").asText("");
                String value = frame.path("params").path("value").asText("");
                proc.send(response(frame, configResult(
                        modelOption("provider/a"),
                        effortOption("effort", "effort".equals(configId) ? value : "low",
                                List.of("low", "medium", "high")))));
                assertTrue(List.of("model", "effort").contains(configId));
            } else if ("session/prompt".equals(method)) {
                proc.send(updateFrame("old-session", textUpdate("agent_message_chunk", "NEW")));
                for (int used : List.of(250, 270)) {
                    var update = json.createObjectNode().put("sessionUpdate", "usage_update").put("used", used);
                    update.putObject("usage").put("inputTokens", 200).put("outputTokens", used - 200);
                    proc.send(updateFrame("old-session", update));
                }
                ObjectNode result = json.createObjectNode();
                result.put("stopReason", "end_turn");
                proc.send(response(frame, result));
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        RecordingListener listener = new RecordingListener();
        AtomicBoolean fallbackCalled = new AtomicBoolean(false);
        try {
            AcpSession session = new AcpSession(channel, json);
            NativeHarnesses.RunResult result = session.run(
                    new NativeHarnesses.Selection("opencode", "provider/a", "low"),
                    dir, "follow up", () -> {
                        fallbackCalled.set(true);
                        return "should-not-be-used";
                    }, List.of(), listener, Duration.ofSeconds(5), "old-session");

            assertEquals("NEW", result.answer());
            assertEquals("old-session", result.sessionId());
            assertTrue(result.resumed());
            assertEquals(List.of("NEW"), listener.textDeltas);
            assertEquals("NEW|", listener.assistantMessages.getFirst());
            assertEquals(List.of(250L, 270L), listener.contextUsed);
            assertEquals(List.of(new Listener.TokenUsage(200, 70, -1, -1, 270)), listener.usages);
            assertFalse(fallbackCalled.get());
            assertTrue(listener.diagnostics.stream().noneMatch(d -> d.startsWith("session_reset")));
            List<JsonNode> frames = fake.frames();
            assertEquals(0, countMethod(frames, "session/new"));
            assertEquals(0, countMethod(frames, "session/resume"));
            assertEquals(1, countMethod(frames, "session/load"));
            assertEquals("old-session", find(frames, "session/load", 0)
                    .path("params").path("sessionId").asText());
            assertEquals("follow up", find(frames, "session/prompt", 0)
                    .path("params").path("prompt").get(0).path("text").asText());
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void resumesWithSessionResumeWhenAdvertised() throws Exception {
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            String method = frame.path("method").asText("");
            if ("initialize".equals(method)) {
                proc.send(response(frame, initializeResult(1, false, "/test", false, true, false)));
            } else if ("session/resume".equals(method)) {
                proc.send(response(frame, json.createObjectNode()));
            } else if ("session/prompt".equals(method)) {
                proc.send(updateFrame("resume-session", textUpdate("agent_message_chunk", "resumed")));
                proc.send(response(frame, promptResult("end_turn")));
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        RecordingListener listener = new RecordingListener();
        AtomicBoolean fallbackCalled = new AtomicBoolean(false);
        try {
            AcpSession session = new AcpSession(channel, json);
            NativeHarnesses.RunResult result = session.run(
                    new NativeHarnesses.Selection("opencode", null, null),
                    dir, "again", () -> {
                        fallbackCalled.set(true);
                        return "fallback";
                    }, List.of(), listener, Duration.ofSeconds(5), "resume-session");

            assertEquals("resumed", result.answer());
            assertTrue(result.resumed());
            assertEquals("resume-session", result.sessionId());
            assertFalse(fallbackCalled.get());
            assertTrue(listener.diagnostics.stream().noneMatch(d -> d.startsWith("session_reset")));
            List<JsonNode> frames = fake.frames();
            assertEquals(1, countMethod(frames, "session/resume"));
            assertEquals(0, countMethod(frames, "session/load"));
            assertEquals(0, countMethod(frames, "session/new"));
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void fallsBackToNewSessionWithFallbackPromptWhenResumeFails() throws Exception {
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            String method = frame.path("method").asText("");
            if ("initialize".equals(method)) {
                proc.send(response(frame, initializeResult(1, true, "/test", false, false, false)));
            } else if ("session/load".equals(method)) {
                proc.send(updateFrame("missing-session",
                        textUpdate("agent_message_chunk", "STALE REPLAY")));
                proc.send(error(frame, -32002, "session not found"));
            } else if ("session/new".equals(method)) {
                proc.send(response(frame, newSessionResult("new-session", json.createArrayNode())));
            } else if ("session/prompt".equals(method)) {
                proc.send(updateFrame("new-session", textUpdate("agent_message_chunk", "fresh")));
                proc.send(response(frame, promptResult("end_turn")));
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        RecordingListener listener = new RecordingListener();
        AtomicBoolean fallbackCalled = new AtomicBoolean(false);
        try {
            AcpSession session = new AcpSession(channel, json);
            NativeHarnesses.RunResult result = session.run(
                    new NativeHarnesses.Selection("opencode", null, null),
                    dir, "original", () -> {
                        fallbackCalled.set(true);
                        return "original + project context";
                    }, List.of(), listener, Duration.ofSeconds(5), "missing-session");

            assertEquals("fresh", result.answer());
            assertEquals("new-session", result.sessionId());
            assertFalse(result.resumed());
            assertEquals(List.of("fresh"), listener.textDeltas);
            assertTrue(fallbackCalled.get());
            assertTrue(listener.diagnostics.stream()
                    .anyMatch(d -> d.equals("session_reset:上一段对话的引擎会话已失效，本轮重新开始会话并附上项目上下文。")));
            List<JsonNode> frames = fake.frames();
            assertEquals(1, countMethod(frames, "session/load"));
            assertEquals(1, countMethod(frames, "session/new"));
            assertEquals(1, countMethod(frames, "session/prompt"));
            assertEquals("original + project context", find(frames, "session/prompt", 0)
                    .path("params").path("prompt").get(0).path("text").asText());
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void refusesUnconfirmedConfigReadbackWithoutSendingPrompt() throws Exception {
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            String method = frame.path("method").asText("");
            if ("initialize".equals(method)) {
                proc.send(response(frame, initializeResult(1, false, "/test", false, false, false)));
            } else if ("session/new".equals(method)) {
                proc.send(response(frame, newSessionResult("sess-1", modelAndEffort("provider/a", "low"))));
            } else if ("session/set_config_option".equals(method)) {
                proc.send(response(frame, configResult(
                        modelOption("provider/a"),
                        effortOption("effort", "low", List.of("low", "medium", "high")))));
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        RecordingListener listener = new RecordingListener();
        try {
            AcpSession session = new AcpSession(channel, json);
            IOException failure = assertThrows(IOException.class, () -> session.run(
                    new NativeHarnesses.Selection("opencode", "provider/b", "high"),
                    dir, "should not send", null, List.of(), listener, Duration.ofSeconds(5), null));
            assertTrue(failure.getMessage().contains("未生效"), failure.getMessage());
            assertTrue(failure.getMessage().contains("configId=model"), failure.getMessage());
            List<JsonNode> frames = fake.frames();
            assertEquals(0, countMethod(frames, "session/prompt"));
            assertEquals(1, countMethod(frames, "session/set_config_option"));
            assertTrue(listener.assistantMessages.isEmpty());
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void verifiesModelAgainAfterChangingEffort() throws Exception {
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            switch (frame.path("method").asText()) {
                case "initialize" -> proc.send(response(frame, initializeResult(1, false, "/test", false, false, false)));
                case "session/new" -> proc.send(response(frame, newSessionResult("new", modelAndEffort("provider/a", "low"))));
                case "session/set_config_option" -> proc.send(response(frame, configResult(
                        modelOption("provider/b"), effortOption("effort", "high", List.of("low", "high")))));
                default -> throw new AssertionError("unexpected request");
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        RecordingListener listener = new RecordingListener();
        try {
            var session = new AcpSession(channel, json);
            IOException failure = assertThrows(IOException.class, () -> session.run(
                    new NativeHarnesses.Selection("opencode", "provider/a", "high"), dir, "hello",
                    null, List.of(), listener, Duration.ofSeconds(5), null));
            assertTrue(failure.getMessage().contains("模型配置未生效"));
            assertTrue(listener.nativeSessions.isEmpty());
            assertEquals(0, countMethod(fake.frames(), "session/prompt"));
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void neverCreatesReplacementSessionOnAuthFailure() throws Exception {
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            if ("initialize".equals(frame.path("method").asText())) {
                proc.send(response(frame, initializeResult(1, true, "/test", true, false, false)));
            } else {
                proc.send(error(frame, -32000, "authentication required"));
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        try {
            var session = new AcpSession(channel, json);
            IOException failure = assertThrows(IOException.class, () -> session.run(
                    new NativeHarnesses.Selection("opencode", null, null), dir, "hello",
                    () -> fail("no fallback"), List.of(), new RecordingListener(), Duration.ofSeconds(5), "old"));
            assertTrue(failure.getMessage().contains("authentication required"));
            assertEquals(0, countMethod(fake.frames(), "session/new"));
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void refusesUnsupportedEffortBeforePrompt() throws Exception {
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            String method = frame.path("method").asText("");
            if ("initialize".equals(method)) {
                proc.send(response(frame, initializeResult(1, false, "/test", false, false, false)));
            } else if ("session/new".equals(method)) {
                proc.send(response(frame, newSessionResult("sess-1", modelAndEffort("provider/a", "low"))));
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        try {
            AcpSession session = new AcpSession(channel, json);
            IOException failure = assertThrows(IOException.class, () -> session.run(
                    new NativeHarnesses.Selection("opencode", "provider/a", "ultra"),
                    dir, "should not send", null, List.of(), new RecordingListener(),
                    Duration.ofSeconds(5), null));
            assertTrue(failure.getMessage().contains("推理强度"), failure.getMessage());
            assertTrue(failure.getMessage().contains("ultra"), failure.getMessage());
            List<JsonNode> frames = fake.frames();
            assertEquals(0, countMethod(frames, "session/prompt"));
            assertEquals(0, countMethod(frames, "session/set_config_option"));
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    private ObjectNode permission(int id, String kind, String path) {
        var request = json.createObjectNode().put("jsonrpc", "2.0").put("id", id).put("method", "session/request_permission");
        var params = request.putObject("params").put("sessionId", "sess-1");
        var input = params.putObject("toolCall").put("kind", kind).put("toolCallId", "t" + id).putObject("rawInput");
        if ("execute".equals(kind)) input.put("command", path);
        else input.put("filePath", path);
        var options = params.putArray("options");
        options.addObject().put("optionId", "always").put("kind", "allow_always");
        options.addObject().put("optionId", "once").put("kind", "allow_once");
        options.addObject().put("optionId", "deny").put("kind", "reject_once");
        return request;
    }

    @Test void onlyConfinedUnambiguousFileOperationsAndTrustedChecksAreAllowedOnce() throws Exception {
        java.nio.file.Files.createSymbolicLink(dir.resolve("escape"), dir.getParent());
        var mixed = permission(15, "edit", "src/safe.ts");
        mixed.withObject("/params/toolCall").putArray("locations").addObject().put("path", "../other");
        var other = permission(16, "read", "src/a.ts");
        other.withObject("/params").put("sessionId", "other");
        String stills = "\"$FENGMOTION_NODE\" \"$FENGMOTION_REMOTION_DIR/render-project.mjs\" --project . --stills 0,75,149 --out-dir qa/passes/01";
        var cases = List.of(permission(10, "read", dir.resolve("src/a.ts").toString()), permission(11, "edit", "src/x.ts"),
                permission(12, "edit", "../file"), permission(13, "read", "escape/private"), permission(14, "delete", "src/x.ts"),
                mixed, other, permission(17, "execute", "npm install"), permission(18, "execute", "pwd"),
                permission(19, "execute", "pwd && curl https://example.invalid"), permission(20, "edit", ".fengmotion/source-snapshots/f"),
                permission(21, "edit", "./src/Main.tsx"), permission(22, "execute", stills), permission(23, "execute", stills + " && rm ../outside"),
                permission(24, "execute", "cat \"$FENGMOTION_REMOTION_DIR/kit/v2/index.ts\""), permission(25, "edit", "escape/../other"),
                permission(26, "execute", "mkdir -p qa && ffprobe public/movie.mp4"),
                permission(27, "execute", "python3 .fengmotion/skills/music/scripts/contact_sheet.py --out qa/grid.jpg"),
                permission(28, "execute", "rm -f qa/preview.png"), permission(29, "delete", "qa/temp.png"));
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            switch (frame.path("method").asText()) {
                case "initialize" -> proc.send(response(frame, initializeResult(1, false, "/test", false, false, false)));
                case "session/new" -> proc.send(response(frame, newSessionResult("sess-1", json.createArrayNode())));
                case "session/prompt" -> {
                    for (var item : cases) {
                        proc.send(item);
                        proc.readFrame();
                    }
                    proc.send(updateFrame("sess-1", textUpdate("agent_message_chunk", "ok")));
                    proc.send(response(frame, promptResult("end_turn")));
                }
            }
        });
        var channel = new DshProcess(fake, false);
        var listener = new RecordingListener();
        try {
            new AcpSession(channel, json).run(new NativeHarnesses.Selection("opencode", null, null), dir, "run",
                    null, List.of(), listener, Duration.ofSeconds(5), null);
            for (var request : cases) {
                int id = request.get("id").intValue();
                var result = findByRawId(fake.frames(), id).at("/result/outcome");
                if (id == 16) assertEquals("cancelled", result.path("outcome").asText());
                else assertEquals(java.util.Set.of(10, 11, 18, 21, 22, 24, 26, 27, 28, 29).contains(id) ? "once" : "deny",
                        result.path("optionId").asText(), request.toString());
            }
            assertTrue(listener.diagnostics.stream().anyMatch(d -> d.startsWith("permission:已拒绝权限请求")));
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void rejectsPermissionWithoutRejectOptionAndAllowsOwnerCancellationFlow() throws Exception {
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            String method = frame.path("method").asText("");
            if ("initialize".equals(method)) {
                proc.send(response(frame, initializeResult(1, false, "/test", false, false, false)));
            } else if ("session/new".equals(method)) {
                proc.send(response(frame, newSessionResult("sess-1", json.createArrayNode())));
            } else if ("session/prompt".equals(method)) {
                ObjectNode permission = json.createObjectNode();
                permission.put("jsonrpc", "2.0");
                permission.put("id", 77);
                permission.put("method", "session/request_permission");
                ObjectNode params = permission.putObject("params");
                params.put("sessionId", "sess-1");
                params.putObject("toolCall").put("toolCallId", "tool-1").put("title", "Delete file");
                params.putArray("options").addObject().put("optionId", "allow-1")
                        .put("name", "Allow once").put("kind", "allow_once");
                proc.send(permission);
                JsonNode reply = proc.readFrame();
                assertTrue(reply != null && reply.path("id").asInt() == 77);
                proc.send(updateFrame("sess-1", textUpdate("agent_message_chunk", "ok")));
                proc.send(response(frame, promptResult("end_turn")));
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        RecordingListener listener = new RecordingListener();
        try {
            AcpSession session = new AcpSession(channel, json);
            NativeHarnesses.RunResult result = session.run(
                    new NativeHarnesses.Selection("opencode", null, null), dir, "run",
                    null, List.of(), listener, Duration.ofSeconds(5), null);
            assertEquals("ok", result.answer());
            List<JsonNode> frames = fake.frames();
            JsonNode reply = findByRawId(frames, 77);
            assertEquals("cancelled", reply.path("result").path("outcome").path("outcome").asText());
            assertTrue(listener.diagnostics.stream()
                    .anyMatch(d -> d.startsWith("permission:权限请求已取消")));
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void cancelSendsSessionCancelAndWaitsForCancelledPromptTerminalState() throws Exception {
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            String method = frame.path("method").asText("");
            if ("initialize".equals(method)) {
                proc.send(response(frame, initializeResult(1, false, "/test", false, false, false)));
            } else if ("session/new".equals(method)) {
                proc.send(response(frame, newSessionResult("sess-1", json.createArrayNode())));
            } else if ("session/prompt".equals(method)) {
                proc.send(updateFrame("sess-1", textUpdate("agent_message_chunk", "partial")));
                JsonNode cancel = proc.readFrame();
                assertTrue(cancel != null && "session/cancel".equals(cancel.path("method").asText()));
                proc.send(permission(91, "edit", "src/ok.ts"));
                assertEquals("cancelled", proc.readFrame().at("/result/outcome/outcome").asText());
                proc.send(response(frame, promptResult("cancelled")));
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        ExecutorService executor = Executors.newSingleThreadExecutor();
        RecordingListener listener = new RecordingListener();
        try {
            AcpSession session = new AcpSession(channel, json);
            Future<NativeHarnesses.RunResult> future = executor.submit(() -> session.run(
                    new NativeHarnesses.Selection("opencode", null, null), dir, "cancel me",
                    null, List.of(), listener, Duration.ofSeconds(5), null));
            waitForMethod(fake, "session/prompt", 3000);
            session.cancel();
            ExecutionException failure = assertThrows(ExecutionException.class,
                    () -> future.get(3, TimeUnit.SECONDS));
            assertTrue(failure.getCause() instanceof IOException);
            assertTrue(failure.getCause().getMessage().contains("取消"), failure.getCause().getMessage());
            List<JsonNode> frames = fake.frames();
            assertEquals(1, countMethod(frames, "session/prompt"));
            assertEquals(1, countMethod(frames, "session/cancel"));
            assertEquals("sess-1", find(frames, "session/cancel", 0).path("params").path("sessionId").asText());
            assertTrue(listener.diagnostics.stream().noneMatch(d -> d.startsWith("session_reset")));
            assertEquals(List.of("true|任务已取消"), listener.turnEnded);
            assertEquals(1, listener.idleCount);
        } finally {
            executor.shutdownNow();
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void timesOutPromptBySendingCancelAndDoesNotReplayPrompt() throws Exception {
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            String method = frame.path("method").asText("");
            if ("initialize".equals(method)) {
                proc.send(response(frame, initializeResult(1, false, "/test", false, false, false)));
            } else if ("session/new".equals(method)) {
                proc.send(response(frame, newSessionResult("sess-1", json.createArrayNode())));
            }
            // session/prompt 不返回任何终态，session/cancel 仅记录不响应，模拟挂起。
        });
        DshProcess channel = new DshProcess(fake, false);
        try {
            AcpSession session = new AcpSession(channel, json);
            IOException failure = assertThrows(IOException.class, () -> session.run(
                    new NativeHarnesses.Selection("opencode", null, null), dir, "hang",
                    null, List.of(), new RecordingListener(), Duration.ofMillis(250), null));
            assertTrue(failure.getMessage().contains("超时"), failure.getMessage());
            waitForMethod(fake, "session/cancel", 1000);
            List<JsonNode> frames = fake.frames();
            assertEquals(1, countMethod(frames, "session/prompt"));
            assertEquals(1, countMethod(frames, "session/cancel"));
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void reportsProtocolVersionAndAuthErrorsWithoutPrompt() throws Exception {
        FakeProcess versionFake = new FakeProcess(json, (proc, frame) -> {
            if ("initialize".equals(frame.path("method").asText(""))) {
                proc.send(response(frame, initializeResult(2, false, "/test", true, false, false)));
            }
        });
        DshProcess versionChannel = new DshProcess(versionFake, false);
        try {
            AcpSession session = new AcpSession(versionChannel, json);
            IOException failure = assertThrows(IOException.class, () -> session.run(
                    new NativeHarnesses.Selection("opencode", null, null), dir, "x",
                    null, List.of(), new RecordingListener(), Duration.ofSeconds(5), null));
            assertTrue(failure.getMessage().contains("协议版本"), failure.getMessage());
            assertEquals(0, countMethod(versionFake.frames(), "session/new"));
        } finally {
            versionChannel.close();
            versionFake.assertNoFailure();
        }

        FakeProcess authFake = new FakeProcess(json, (proc, frame) -> {
            String method = frame.path("method").asText("");
            if ("initialize".equals(method)) {
                proc.send(response(frame, initializeResult(1, false, "/test", false, false, false)));
            } else if ("session/new".equals(method)) {
                proc.send(error(frame, -32000, "authentication required"));
            }
        });
        DshProcess authChannel = new DshProcess(authFake, false);
        try {
            AcpSession session = new AcpSession(authChannel, json);
            IOException failure = assertThrows(IOException.class, () -> session.run(
                    new NativeHarnesses.Selection("opencode", null, null), dir, "x",
                    null, List.of(), new RecordingListener(), Duration.ofSeconds(5), null));
            assertTrue(failure.getMessage().contains("-32000"), failure.getMessage());
            assertTrue(failure.getMessage().contains("authentication required"), failure.getMessage());
            assertEquals(0, countMethod(authFake.frames(), "session/prompt"));
        } finally {
            authChannel.close();
            authFake.assertNoFailure();
        }
    }

    @Test
    void rejectsImagesWhenAgentDoesNotAdvertiseImageCapability() throws Exception {
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            if ("initialize".equals(frame.path("method").asText(""))) {
                proc.send(response(frame, initializeResult(1, false, "/test", false, false, false)));
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        try {
            AcpSession session = new AcpSession(channel, json);
            IOException failure = assertThrows(IOException.class, () -> session.run(
                    new NativeHarnesses.Selection("opencode", null, null), dir, "x",
                    null, List.of(new DshSdkSession.InlineImage("abc", "image/png")),
                    new RecordingListener(), Duration.ofSeconds(5), null));
            assertTrue(failure.getMessage().contains("图片"), failure.getMessage());
            assertEquals(0, countMethod(fake.frames(), "session/new"));
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void optionsReturnsGroupedModelsRealEffortsAndDeletesTemporarySession() throws Exception {
        ArrayNode created = modelAndEffort("provider/a", "low", "effort", "low",
                List.of("low", "high"), true);
        ObjectNode refreshed = configResultWithCategoryId(
                modelOption("provider/b", true),
                effortOption("thought_effort", "medium", List.of("minimal", "medium", "max")));
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            String method = frame.path("method").asText("");
            if ("initialize".equals(method)) {
                proc.send(response(frame, initializeResult(1, false, "/test", false, false, false, true)));
            } else if ("session/new".equals(method)) {
                proc.send(response(frame, newSessionResult("temp-session", created)));
            } else if ("session/set_config_option".equals(method)) {
                assertEquals("model", frame.path("params").path("configId").asText());
                assertEquals("provider/b", frame.path("params").path("value").asText());
                proc.send(response(frame, refreshed));
            } else if ("session/delete".equals(method)) {
                proc.send(response(frame, json.createObjectNode()));
            } else if ("session/close".equals(method)) {
                proc.send(response(frame, json.createObjectNode()));
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        try {
            AcpSession session = new AcpSession(channel, json);
            List<ModelEntry> options = session.options(dir, "provider/b", Duration.ofSeconds(3));
            assertEquals(2, options.size());
            assertEquals("provider/a", options.get(0).id());
            assertEquals("Model A", options.get(0).label());
            assertFalse(options.get(0).isDefault());
            assertNull(options.get(0).reasoningEfforts());
            assertEquals("provider/b", options.get(1).id());
            assertEquals("Model B", options.get(1).label());
            assertTrue(options.get(1).isDefault());
            assertEquals(List.of("minimal", "medium", "max"), options.get(1).reasoningEfforts());
            assertNull(options.get(0).contextWindow());
            assertNull(options.get(0).maxTokens());
            List<JsonNode> frames = fake.frames();
            assertEquals(1, countMethod(frames, "session/set_config_option"));
            assertEquals("model", find(frames, "session/set_config_option", 0)
                    .path("params").path("configId").asText());
            assertEquals(1, countMethod(frames, "session/delete"));
            assertEquals(0, countMethod(frames, "session/close"));
            assertEquals("temp-session", find(frames, "session/delete", 0)
                    .path("params").path("sessionId").asText());
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void optionsUsesCurrentDefaultModelEffortsAndClosesWhenCloseAdvertised() throws Exception {
        ArrayNode created = modelAndEffort("provider/a", "low", "effort", "low",
                List.of("low", "medium"), false);
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            String method = frame.path("method").asText("");
            if ("initialize".equals(method)) {
                proc.send(response(frame, initializeResult(1, false, "/test", false, false, true)));
            } else if ("session/new".equals(method)) {
                proc.send(response(frame, newSessionResult("temp-session", created)));
            } else if ("session/close".equals(method)) {
                proc.send(response(frame, json.createObjectNode()));
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        try {
            AcpSession session = new AcpSession(channel, json);
            List<ModelEntry> options = session.options(dir, null, Duration.ofSeconds(3));
            assertEquals(2, options.size());
            assertTrue(options.get(0).isDefault());
            assertEquals(List.of("low", "medium"), options.get(0).reasoningEfforts());
            assertFalse(options.get(1).isDefault());
            assertNull(options.get(1).reasoningEfforts());
            List<JsonNode> frames = fake.frames();
            assertEquals(0, countMethod(frames, "session/set_config_option"));
            assertEquals(0, countMethod(frames, "session/delete"));
            assertEquals(1, countMethod(frames, "session/close"));
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    @Test
    void optionsDeletesTemporarySessionEvenWhenModelLookupFails() throws Exception {
        FakeProcess fake = new FakeProcess(json, (proc, frame) -> {
            String method = frame.path("method").asText("");
            if ("initialize".equals(method)) {
                proc.send(response(frame, initializeResult(1, false, "/test", false, false, false, true)));
            } else if ("session/new".equals(method)) {
                proc.send(response(frame, newSessionResult("temp-session",
                        modelAndEffort("provider/a", "low"))));
            } else if ("session/delete".equals(method)) {
                proc.send(response(frame, json.createObjectNode()));
            }
        });
        DshProcess channel = new DshProcess(fake, false);
        try {
            AcpSession session = new AcpSession(channel, json);
            IOException failure = assertThrows(IOException.class,
                    () -> session.options(dir, "provider/missing", Duration.ofSeconds(3)));
            assertTrue(failure.getMessage().contains("不在当前 ACP 会话的可选列表中"),
                    failure.getMessage());
            List<JsonNode> frames = fake.frames();
            assertEquals(0, countMethod(frames, "session/set_config_option"));
            assertEquals(1, countMethod(frames, "session/delete"));
        } finally {
            channel.close();
            fake.assertNoFailure();
        }
    }

    private ObjectNode initializeResult(int protocolVersion, boolean loadSession,
                                        String unused, boolean image, boolean resume, boolean close) {
        return initializeResult(protocolVersion, loadSession, unused, image, resume, close, false);
    }

    private ObjectNode initializeResult(int protocolVersion, boolean loadSession, String unused,
                                        boolean image, boolean resume, boolean close, boolean delete) {
        ObjectNode result = json.createObjectNode();
        result.put("protocolVersion", protocolVersion);
        ObjectNode capabilities = result.putObject("agentCapabilities");
        capabilities.put("loadSession", loadSession);
        capabilities.putObject("promptCapabilities").put("image", image);
        ObjectNode sessionCapabilities = capabilities.putObject("sessionCapabilities");
        if (resume) {
            sessionCapabilities.putObject("resume");
        }
        if (close) {
            sessionCapabilities.putObject("close");
        }
        if (delete) {
            sessionCapabilities.putObject("delete");
        }
        return result;
    }

    private ObjectNode newSessionResult(String sessionId, JsonNode configOptions) {
        ObjectNode result = json.createObjectNode();
        result.put("sessionId", sessionId);
        result.set("configOptions", configOptions);
        return result;
    }

    private ObjectNode configResult(JsonNode... options) {
        ArrayNode array = json.createArrayNode();
        for (JsonNode option : options) {
            array.add(option);
        }
        ObjectNode result = json.createObjectNode();
        result.set("configOptions", array);
        return result;
    }

    private ObjectNode configResultWithCategoryId(JsonNode... options) {
        return configResult(options);
    }

    private ArrayNode modelAndEffort(String currentModel, String currentEffort) {
        return modelAndEffort(currentModel, currentEffort, "effort", currentEffort,
                List.of("low", "medium", "high"), false);
    }

    private ArrayNode modelAndEffort(String currentModel, String currentEffort,
                                      String effortId, String ignored, List<String> efforts,
                                      boolean grouped) {
        ArrayNode options = json.createArrayNode();
        options.add(modelOption(currentModel, grouped));
        options.add(effortOption(effortId, currentEffort, efforts));
        return options;
    }

    private ObjectNode modelOption(String currentValue) {
        return modelOption(currentValue, true);
    }

    private ObjectNode modelOption(String currentValue, boolean grouped) {
        ObjectNode option = json.createObjectNode();
        option.put("id", "model");
        option.put("name", "Model");
        option.put("category", "model");
        option.put("type", "select");
        option.put("currentValue", currentValue);
        ArrayNode values = option.putArray("options");
        if (grouped) {
            ObjectNode groupA = values.addObject();
            groupA.put("group", "provider-a");
            groupA.put("name", "Provider A");
            groupA.putArray("options").addObject()
                    .put("value", "provider/a").put("name", "Model A");
            ObjectNode groupB = values.addObject();
            groupB.put("group", "provider-b");
            groupB.put("name", "Provider B");
            groupB.putArray("options").addObject()
                    .put("value", "provider/b").put("name", "Model B");
        } else {
            values.addObject().put("value", "provider/a").put("name", "Model A");
            values.addObject().put("value", "provider/b").put("name", "Model B");
        }
        return option;
    }

    private ObjectNode effortOption(String id, String currentValue, List<String> values) {
        ObjectNode option = json.createObjectNode();
        option.put("id", id);
        option.put("name", "Effort");
        option.put("category", "thought_level");
        option.put("type", "select");
        option.put("currentValue", currentValue);
        ArrayNode opts = option.putArray("options");
        for (String value : values) {
            opts.addObject().put("value", value).put("name", value);
        }
        return option;
    }

    private ObjectNode textUpdate(String type, String text) {
        ObjectNode update = json.createObjectNode();
        update.put("sessionUpdate", type);
        update.putObject("content").put("type", "text").put("text", text);
        return update;
    }

    private ObjectNode updateFrame(String sessionId, ObjectNode update) {
        ObjectNode frame = json.createObjectNode();
        frame.put("jsonrpc", "2.0");
        frame.put("method", "session/update");
        ObjectNode params = frame.putObject("params");
        params.put("sessionId", sessionId);
        params.set("update", update);
        return frame;
    }

    private ObjectNode promptResult(String stopReason) {
        ObjectNode result = json.createObjectNode();
        result.put("stopReason", stopReason);
        return result;
    }

    private ObjectNode response(JsonNode request, ObjectNode result) {
        ObjectNode frame = json.createObjectNode();
        frame.put("jsonrpc", "2.0");
        frame.set("id", request.get("id"));
        frame.set("result", result);
        return frame;
    }

    private ObjectNode error(JsonNode request, int code, String message) {
        ObjectNode frame = json.createObjectNode();
        frame.put("jsonrpc", "2.0");
        frame.set("id", request.get("id"));
        frame.putObject("error").put("code", code).put("message", message);
        return frame;
    }

    private static JsonNode find(List<JsonNode> frames, String method, int occurrence) {
        int seen = 0;
        for (JsonNode frame : frames) {
            if (method.equals(frame.path("method").asText(""))) {
                if (seen == occurrence) {
                    return frame;
                }
                seen++;
            }
        }
        throw new AssertionError("未找到第 " + occurrence + " 个 " + method + " 帧");
    }

    private static JsonNode findByRawId(List<JsonNode> frames, int id) {
        for (JsonNode frame : frames) {
            if (!frame.has("method") && frame.path("id").asInt(-1) == id) {
                return frame;
            }
        }
        throw new AssertionError("未找到响应 id=" + id);
    }

    private static int countMethod(List<JsonNode> frames, String method) {
        int count = 0;
        for (JsonNode frame : frames) {
            if (method.equals(frame.path("method").asText(""))) {
                count++;
            }
        }
        return count;
    }

    private static void waitForMethod(FakeProcess fake, String method, long timeoutMs)
            throws InterruptedException {
        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs);
        while (System.nanoTime() < deadline) {
            for (JsonNode frame : fake.frames()) {
                if (method.equals(frame.path("method").asText(""))) {
                    return;
                }
            }
            Thread.sleep(10);
        }
        throw new AssertionError("等待客户端请求超时：" + method);
    }

    private static final class RecordingListener implements Listener {
        final List<String> textDeltas = new ArrayList<>();
        final List<String> thinkingDeltas = new ArrayList<>();
        final List<String> assistantMessages = new ArrayList<>();
        final List<String> toolCalls = new ArrayList<>();
        final List<String> toolResults = new ArrayList<>();
        final List<String> diagnostics = new ArrayList<>();
        final List<Listener.TokenUsage> usages = new ArrayList<>();
        final List<Long> contextUsed = new ArrayList<>();
        @Override public void onContextUsed(long tokens) { contextUsed.add(tokens); }
        final List<Long> contextWindows = new ArrayList<>();
        final List<String> turnEnded = new ArrayList<>();
        final List<String> nativeSessions = new ArrayList<>();
        int idleCount;

        @Override public void onTurnStarted(int turn) { }
        @Override public void onStepStarted(int turn, int step) { }
        @Override public void onToolCall(String callId, String name, String arguments) {
            toolCalls.add(callId + ":" + name + ":" + arguments);
        }
        @Override public void onToolResult(String callId, String text, boolean isError) {
            toolResults.add(callId + ":" + text + ":" + isError);
        }
        @Override public void onTextDelta(String text) {
            textDeltas.add(text);
        }
        @Override public void onThinkingDelta(String text) {
            thinkingDeltas.add(text);
        }
        @Override public void onAssistantMessage(int turn, int step, String text, String reasoning) {
            fail("ACP 不应调用 DSH 专用的有序消息回调");
        }
        @Override public void onAssistantMessage(String text, String reasoning) {
            assistantMessages.add((text == null ? "" : text) + "|" + (reasoning == null ? "" : reasoning));
        }
        @Override public void onNativeSession(String sessionId) {
            nativeSessions.add(sessionId);
        }
        @Override public void onUsage(Listener.TokenUsage usage) {
            usages.add(usage);
        }
        @Override public void onContextWindow(long contextWindow) {
            contextWindows.add(contextWindow);
        }
        @Override public void onDiagnostic(String kind, String detail) {
            diagnostics.add(kind + ":" + detail);
        }
        @Override public void onTurnEnded(boolean failed, String reason) {
            turnEnded.add(failed + "|" + reason);
        }
        @Override public void onIdle() {
            idleCount++;
        }
    }

    @FunctionalInterface
    private interface Handler {
        void handle(FakeProcess fake, JsonNode frame) throws Exception;
    }

    /** 内存假 ACP 进程：stdin/stdout 走管道，帧解析与断言无需真实引擎。 */
    private static final class FakeProcess extends Process {
        private final ObjectMapper json;
        private final Handler handler;
        private final PipedInputStream childIn;
        private final PipedOutputStream parentToChild;
        private final PipedOutputStream childToParent;
        private final PipedInputStream parentFromChild;
        private final BufferedReader reader;
        private final BufferedWriter writer;
        private final List<JsonNode> received = Collections.synchronizedList(new ArrayList<>());
        private final Thread worker;
        private volatile boolean alive = true;
        private volatile Throwable failure;

        FakeProcess(ObjectMapper json, Handler handler) throws IOException {
            this.json = json;
            this.handler = handler;
            this.childIn = new PipedInputStream(65536);
            this.parentToChild = new PipedOutputStream(childIn);
            this.childToParent = new PipedOutputStream();
            this.parentFromChild = new PipedInputStream(childToParent, 65536);
            this.reader = new BufferedReader(
                    new InputStreamReader(childIn, StandardCharsets.UTF_8));
            this.writer = new BufferedWriter(
                    new OutputStreamWriter(childToParent, StandardCharsets.UTF_8));
            this.worker = new Thread(this::runWorker, "fake-acp-process");
            this.worker.setDaemon(true);
            this.worker.start();
        }

        private void runWorker() {
            try {
                String line;
                while ((line = reader.readLine()) != null) {
                    JsonNode frame = json.readTree(line);
                    received.add(frame);
                    handler.handle(this, frame);
                }
            } catch (Throwable error) {
                if (alive) {
                    failure = error;
                    closeQuietly(writer);
                }
            } finally {
                alive = false;
            }
        }

        void send(JsonNode frame) {
            try {
                synchronized (this) {
                    writer.write(frame.toString());
                    writer.write("\n");
                    writer.flush();
                }
            } catch (IOException failure) {
                throw new RuntimeException(failure);
            }
        }

        JsonNode readFrame() throws IOException {
            String line = reader.readLine();
            if (line == null) {
                return null;
            }
            JsonNode frame = json.readTree(line);
            received.add(frame);
            return frame;
        }

        List<JsonNode> frames() {
            synchronized (received) {
                return List.copyOf(received);
            }
        }

        void assertNoFailure() {
            if (failure != null) {
                throw new AssertionError("假进程处理器失败", failure);
            }
        }

        @Override public OutputStream getOutputStream() { return parentToChild; }
        @Override public InputStream getInputStream() { return parentFromChild; }
        @Override public InputStream getErrorStream() { return new ByteArrayInputStream(new byte[0]); }

        @Override public int waitFor() throws InterruptedException {
            synchronized (this) {
                while (alive) {
                    wait(100);
                }
                return 0;
            }
        }

        @Override public boolean waitFor(long timeout, TimeUnit unit) throws InterruptedException {
            long deadline = System.nanoTime() + unit.toNanos(timeout);
            synchronized (this) {
                while (alive) {
                    long remaining = deadline - System.nanoTime();
                    if (remaining <= 0) {
                        return false;
                    }
                    wait(Math.max(1L, TimeUnit.NANOSECONDS.toMillis(remaining)));
                }
                return true;
            }
        }

        @Override public int exitValue() {
            if (alive) {
                throw new IllegalThreadStateException();
            }
            return 0;
        }

        @Override public void destroy() {
            synchronized (this) {
                alive = false;
                notifyAll();
            }
            closeQuietly(reader);
            closeQuietly(writer);
            closeQuietly(parentToChild);
            closeQuietly(childIn);
            closeQuietly(childToParent);
            closeQuietly(parentFromChild);
        }

        @Override public Process destroyForcibly() {
            destroy();
            return this;
        }

        @Override public boolean isAlive() {
            return alive;
        }

        private static void closeQuietly(java.io.Closeable closeable) {
            try {
                closeable.close();
            } catch (IOException ignored) {
            }
        }
    }
}
