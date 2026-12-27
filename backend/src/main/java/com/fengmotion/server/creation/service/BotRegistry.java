package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.store.LocalStateStore;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;

/** 自定义成员只能复用已注册的执行器；规则数据不能增加文件权限或传入命令。 */
@Service
@RequiredArgsConstructor
public class BotRegistry {
    private final LocalStateStore documents;
    private final ObjectMapper json;
    private final BotEvents events;
    private final ProjectFilmRenderService projects;
    private final BotHelpers helpers;
    private static final List<String> ROLES = List.of("review", "visual", "subtitle", "script", "polish");
    public record Definition(String id, String name, String role, String instruction, String harness, String model) {}
    public record Binding(String trackId, String botId, int maxChars, String mode, String track) {}

    private static String key(String project, String id) {
        return UUID.nameUUIDFromBytes((project + "\n" + id).getBytes(StandardCharsets.UTF_8)).toString();
    }

    private static ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_arguments", "请核对成员、轨道、模型和委托规则。");
    }

    public ObjectNode roster(String project) {
        projects.requireProject(project);
        var result = json.createObjectNode();
        var members = result.putArray("members");
        BotProjectTasks.listAbilities(members);
        for (var document : documents.list("bot-definition", project, 100)) {
            var definition = (ObjectNode)document.data();
            members.add(definition.deepCopy().put("botId", definition.path("id").asText())
                    .put("capability", BotProjectTasks.capability(definition.path("role").asText())));
        }
        var mounted = result.putArray("helpers");
        for (var doc : documents.list("bot-helper", project, 200)) mounted.add(doc.data());
        var bindings = result.putArray("bindings");
        for (var doc : documents.list("bot-binding", project, 200)) bindings.add(doc.data());
        return result;
    }

    public Definition member(String project, String id) {
        if (id == null) throw invalid();
        if (ROLES.contains(id)) return new Definition(id, null, id, "", null, null);
        return documents.find("bot-definition", key(project, id)).filter(d -> project.equals(d.projectId()) && !d.deleted())
                .map(d -> json.convertValue(d.data(), Definition.class)).orElseThrow(() ->
                        new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "capability_unavailable", "本项目没有此成员。"));
    }

    Binding binding(String project, String track) {
        if (track == null) return null;
        return documents.find("bot-binding", key(project, track)).filter(d -> project.equals(d.projectId()) && !d.deleted())
                .map(d -> json.convertValue(d.data(), Binding.class)).orElse(null);
    }

    public record Mount(String botId, String skillId, long revision, boolean remove) {}

    public synchronized ObjectNode mount(String project, Mount body) {
        projects.requireProject(project);
        if (body == null || body.skillId == null || body.skillId.isBlank() || body.revision < 1) throw invalid();
        var member = member(project, body.botId);
        String id = member.id() + "/" + body.skillId;
        var previous = documents.find("bot-helper", key(project, id)).filter(d -> project.equals(d.projectId()) && !d.deleted());
        if (body.remove) {
            previous.ifPresent(doc -> {
                if (doc.data().path("revision").asLong() != body.revision) throw invalid();
                documents.put("bot-helper", doc.id(), project, doc.revision(), doc.data(), true);
                events.changed(project);
            });
        } else {
            var helper = helpers.resolve(member, body.skillId, body.revision);
            save(project, "bot-helper", id, json.valueToTree(helper.mount()), 200);
        }
        return roster(project);
    }

    BotHelpers.Resolved helper(String project, Definition member, JsonNode selection) {
        if (!selection.has("helperId") && !selection.has("helperRevision")) return null;
        String skillId = selection.path("helperId").asText("");
        if (skillId.isBlank() || !selection.path("helperRevision").isIntegralNumber()) throw invalid();
        long revision = selection.get("helperRevision").longValue();
        var saved = documents.find("bot-helper", key(project, member.id() + "/" + skillId))
                .filter(d -> project.equals(d.projectId()) && !d.deleted() && revision == d.data().path("revision").asLong())
                .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "helper_changed", "成员技能挂载已变化，请重新选择。"));
        var resolved = helpers.resolve(member, skillId, revision);
        if (!saved.data().path("packageId").asText().equals(resolved.mount().packageId())) throw invalid();
        return resolved;
    }

    public synchronized ObjectNode define(String project, Definition body) {
        projects.requireProject(project);
        if (body == null || body.name == null || body.name.isBlank() || body.name.length() > 32
                || body.role == null || !ROLES.contains(body.role) || body.instruction == null || body.instruction.length() > 600
                || body.harness != null && com.fengmotion.server.harness.domain.HarnessEngine.find(body.harness).isEmpty()
                || body.model != null && (body.harness == null || !body.model.matches("[a-zA-Z0-9._:/-]{1,128}"))) throw invalid();
        String id = body.id == null ? "member-" + UUID.randomUUID() : body.id;
        if (!id.matches("member-[a-f0-9-]{36}")) throw invalid();
        save(project, "bot-definition", id, json.valueToTree(new Definition(id, body.name.strip(), body.role,
                body.instruction, body.harness, body.model)), 100);
        return roster(project);
    }

    public synchronized ObjectNode bind(String project, Binding body) {
        projects.requireProject(project);
        if (body == null || body.trackId == null || body.trackId.isBlank() || body.trackId.length() > 512
                || body.maxChars < 2 || body.maxChars > 80 || body.mode == null
                || !List.of("advisory", "review", "auto").contains(body.mode)
                || body.track != null && !body.track.matches("captions/[\\p{L}\\p{M}\\p{N} _.-]{1,150}\\.(json|srt)")) throw invalid();
        var member = member(project, body.botId);
        if ("auto".equals(body.mode) && (!"subtitle".equals(member.role) || body.track == null)) throw invalid();
        save(project, "bot-binding", body.trackId, json.valueToTree(body), 200);
        return roster(project);
    }

    /** 仅跟随此次采用前仍指向同一字幕的绑定，保留期间修改过的模式和字数。 */
    synchronized void followApplied(String project, JsonNode row) {
        if (!row.hasNonNull("trackId") || !row.hasNonNull("outputTrack")) return;
        var old = binding(project, row.path("trackId").asText());
        if (old == null || old.track == null || !old.botId.equals(row.path("botId").asText())
                || !old.track.equals(row.path("track").asText())) return;
        bind(project, new Binding(old.trackId, old.botId, old.maxChars, old.mode, row.path("outputTrack").asText()));
    }

    private void save(String project, String namespace, String id, JsonNode value, int limit) {
        String key = key(project, id);
        var old = documents.find(namespace, key);
        if (old.isEmpty() && documents.list(namespace, project, limit).size() >= limit) throw invalid();
        documents.put(namespace, key, project, old.map(LocalStateStore.Document::revision).orElse(0L), value, false);
        events.changed(project);
    }
}
