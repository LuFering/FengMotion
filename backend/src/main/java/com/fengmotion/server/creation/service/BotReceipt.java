package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.LocalPrivacy;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** 只从宿主核验过的任务字段构建，旧记录读取时走相同投影。 */
final class BotReceipt {
    private BotReceipt() {}

    static void attach(ObjectNode row) {
        var input = row.path("input");
        var upstream = row.withObject("/upstreamInput");
        if (!upstream.has("requirement")) upstream.put("requirement", row.path("dispatch").path("text").asText(input.path("text").asText("")));
        for (String key : List.of("sourceHash", "baseVersion", "previousTaskId", "targetFile", "targetFiles", "trackId", "userMessageId", "envId", "manifestPath", "syncedAt", "liveUrl"))
            if (row.hasNonNull(key)) upstream.set(key, row.get(key).deepCopy());
        for (String key : List.of("entry", "compositionId", "track", "missing", "replacement", "skillId", "steps", "query", "sourceId", "name", "text", "mode", "url", "label", "theme", "maxChars"))
            if (input.hasNonNull(key)) upstream.set(key, input.get(key).deepCopy());
        LocalPrivacy.scrub(upstream);
        Set<String> evidence = new LinkedHashSet<>(), artifacts = new LinkedHashSet<>();
        row.path("evidence").forEach(v -> evidence.add(v.asText()));
        row.path("downstreamArtifacts").forEach(v -> artifacts.add(v.asText()));
        for (String key : List.of("track", "entry", "replacement", "targetFile", "manifestPath", "liveUrl")) {
            if (!row.path(key).asText("").isBlank()) evidence.add(row.path(key).asText());
        }
        row.path("targetFiles").forEach(v -> evidence.add(v.asText()));
        row.path("referencedBy").forEach(v -> evidence.add(v.asText()));
        row.path("frames").forEach(v -> evidence.add("试渲帧 " + v.asText()));
        row.path("changedFiles").forEach(v -> artifacts.add(v.asText()));
        if (row.has("artifact")) artifacts.add(row.path("artifact").asText());
        if (row.has("pins")) artifacts.add("bot-tasks/" + row.path("taskId").asText() + "#pins");
        if (row.has("diff")) artifacts.add("bot-tasks/" + row.path("taskId").asText() + "#diff");
        if (row.has("copy")) artifacts.add("bot-tasks/" + row.path("taskId").asText() + "#copy");
        if (evidence.isEmpty() && row.hasNonNull("sourceHash")) evidence.add("工作稿 " + row.path("sourceHash").asText());
        var refs = row.putArray("evidence");
        evidence.stream().map(LocalPrivacy::clean).forEach(refs::add);
        var files = row.putArray("downstreamArtifacts");
        artifacts.stream().map(LocalPrivacy::clean).forEach(files::add);
        boolean patch = Set.of("delivered", "applied").contains(row.path("state").asText())
                && !"subtitle.line_length.v1".equals(row.path("capability").asText());
        boolean advice = row.path("advisory").asBoolean() || row.has("copy") ||
                Set.of("script", "polish").contains(row.path("role").asText());
        row.put("authority", patch ? "candidate_patch" : advice ? "advisory" : "fact");
    }
}
