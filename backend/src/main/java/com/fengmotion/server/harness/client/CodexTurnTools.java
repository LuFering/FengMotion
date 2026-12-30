package com.fengmotion.server.harness.client;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;

/** One parent's tool scope. Thread registration survives resume, authority never does. */
public interface CodexTurnTools extends AutoCloseable {
    ArrayNode definitions();
    boolean supports(String name);
    String instructions();
    ObjectNode invoke(String tool, JsonNode arguments);
    @Override void close();

    static ObjectNode trace(ObjectNode result) {
        // Record only trusted identifiers and status, never the supplied subtitle text.
        ObjectNode trace = JsonNodeFactory.instance.objectNode();
        for (String field : new String[]{"taskId", "state", "capability", "botId", "engine", "model", "phase", "elapsedMs"}) {
            if (result.has(field)) trace.set(field, result.get(field));
        }
        if (result.has("error")) trace.put("error", result.has("capability") ? "task_failed" : result.path("error").asText());
        return trace;
    }

    static boolean accepts(CodexTurnTools tools, String threadId, String turnId, JsonNode params) {
        return tools != null && turnId != null && !params.path("callId").asText("").isBlank()
                && !params.hasNonNull("namespace") && threadId.equals(params.path("threadId").textValue())
                && turnId.equals(params.path("turnId").textValue()) && tools.supports(params.path("tool").asText(""));
    }

    static ObjectNode respond(CodexTurnTools tools, String threadId, String turnId,
                              JsonNode params, DshSdkSession.Listener listener) {
        var json = JsonNodeFactory.instance;
        String name = params.path("tool").asText("");
        String callId = params.path("callId").asText("");
        ObjectNode result;
        if (!accepts(tools, threadId, turnId, params)) {
            result = json.objectNode().put("error", "capability_unavailable");
        } else {
            result = tools.invoke(name, params.path("arguments"));
            if (("fm_bot_result".equals(name) || "fm_bot_list".equals(name)) && !result.has("error")) {
                result = result.deepCopy().put("formatHint", "JSON 对象。JS 若收到字符串先 JSON.parse，再读 bots / copy / report 等字段。");
            }
            var trace = trace(result);
            listener.onToolCall(callId, name, trace.toString());
            listener.onToolResult(callId, trace.toString(), result.has("error"));
        }
        var response = json.objectNode().put("success", !result.has("error"));
        response.putArray("contentItems").addObject().put("type", "inputText").put("text", result.toString());
        return response;
    }
}
