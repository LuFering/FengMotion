package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.LocalPrivacy;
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
    public record Definition(String id, String name, String role, String instruction, String harness, String model,
                             String reasoningEffort) {
        public Definition(String id, String name, String role, String instruction, String harness, String model) {
            this(id, name, role, instruction, harness, model, null);
        }
    }
    public record Profiles(List<Definition> members, List<String> removed, Long revision, ObjectNode recipes) {
        public Profiles(List<Definition> members, List<String> removed) { this(members, removed, null, null); }
    }
    private static final Definition ENVIRONMENT = new Definition("environment", "析境", "environment", "核对环境来源、界面状态和品牌资产，只整理事实。", null, null);
    private static final Definition ARCHITECT = new Definition("architect", "析木", "architect", "解读技能包，梳理制作步骤与使用条件。", null, null);

    private void defaults(ObjectNode profiles) {
        var abilities = json.createArrayNode();
        BotProjectTasks.listAbilities(abilities);
        for (var ability : abilities) {
            String role = ability.path("role").asText();
            if (!profiles.has(role)) profiles.set(role, json.valueToTree(new Definition(role,
                    ability.path("name").asText(), role, "", null, null)));
        }
        if (!profiles.has("environment")) profiles.set("environment", json.valueToTree(ENVIRONMENT));
        if (!profiles.has("architect")) profiles.set("architect", json.valueToTree(ARCHITECT));
    }

    @org.springframework.context.event.EventListener(org.springframework.boot.context.event.ApplicationReadyEvent.class)
    public synchronized void initializeMembers() { catalog(); }

    private synchronized LocalStateStore.Document catalog() {
        var current = documents.find("bot-profile", "global");
        ObjectNode profiles = current.map(d -> (ObjectNode)d.data().deepCopy()).orElseGet(json::createObjectNode);
        defaults(profiles);
        if (current.isPresent() && profiles.equals(current.get().data())) return current.get();
        return documents.put("bot-profile", "global", "@global", current.map(LocalStateStore.Document::revision).orElse(0L), profiles, false);
    }

    public synchronized ObjectNode global() {
        var doc = catalog();
        var result = json.createObjectNode().put("revision", doc.revision());
        var members = result.putArray("members");
        doc.data().forEach(m -> members.add(m.deepCopy()));
        LocalPrivacy.scrub(result);
        return result;
    }

    private ObjectNode profiles() {
        ObjectNode data = catalog().data().deepCopy();
        data.forEach(entry -> ((ObjectNode)entry).remove("recipe"));
        return data;
    }

    /** 只同步可派遣的配置字段，稿件、项目会话和运行记录仍归本机。 */
    public synchronized long sync(Profiles input) {
        if (input == null || input.members == null || input.removed == null
                || input.members.size() > 200 || input.removed.size() > 200) throw invalid();
        var doc = documents.find("bot-profile", "global");
        var profiles = doc.map(d -> (ObjectNode)d.data().deepCopy()).orElseGet(json::createObjectNode);
        profiles.remove(input.removed);
        for (var profile : input.members) {
            if (profile == null || profile.id == null || profile.role == null || profile.name == null
                    || profile.name.isBlank() || profile.name.length() > 40 || profile.instruction == null
                    || profile.instruction.length() > 16384 || !validEngine(profile)
                    || !(ROLES.contains(profile.role) && (profile.role.equals(profile.id)
                         || profile.id.matches("member-[a-f0-9-]{36}"))
                         || List.of("architect", "environment").contains(profile.id) && profile.id.equals(profile.role))) throw invalid();
            ObjectNode definition = json.valueToTree(profile);
            if (input.recipes != null && input.recipes.has(profile.id)) {
                var recipe = input.recipes.get(profile.id);
                if (!recipe.isObject() || recipe.toString().length() > 48000 || recipe.has("threads") || recipe.has("thread")
                        || !recipe.path("id").isTextual() || !recipe.path("instruction").isTextual()
                        || !recipe.path("inputs").isArray() || !recipe.path("name").isTextual()) throw invalid();
                definition.set("recipe", recipe);
            }
            profiles.set(profile.id, definition);
        }
        defaults(profiles);
        if (profiles.size() > 200) throw invalid();
        if (doc.isPresent() && doc.get().data().equals(profiles)) return doc.get().revision();
        long expected = input.revision == null ? doc.map(LocalStateStore.Document::revision).orElse(0L) : input.revision;
        var saved = documents.put("bot-profile", "global", "@global", expected, profiles, false);
        events.profilesChanged();
        return saved.revision();
    }

    static boolean validEngine(Definition body) {
        return (body.harness == null || com.fengmotion.server.harness.domain.HarnessEngine.find(body.harness).isPresent())
                && (body.model == null || body.harness != null && body.model.matches("[a-zA-Z0-9._:/-]{1,128}"))
                && (body.reasoningEffort == null || body.harness != null && body.reasoningEffort.matches("[a-zA-Z0-9_-]{1,32}"));
    }

    public record Preset(String name, int maxChars, String mode, java.util.Map<String, String> roles) {}
    public record Presets(long revision, List<Preset> items) {}

    public synchronized Presets presets() {
        var doc = documents.find("bot-profile", "presets");
        if (doc.isPresent()) return new Presets(doc.get().revision(), json.convertValue(doc.get().data(),
                new com.fasterxml.jackson.core.type.TypeReference<List<Preset>>() {}));
        var roles = java.util.Map.of("scene", "review", "media", "visual", "text", "subtitle",
                "shape", "visual", "background", "visual", "audio", "polish");
        return new Presets(0, List.of(new Preset("产品宣传", 14, "review", roles),
                new Preset("知识口播", 16, "review", roles), new Preset("双语短剧", 12, "review", roles)));
    }

    public synchronized Presets savePresets(Presets input) {
        if (input == null || input.items == null || input.items.size() != 3) throw invalid();
        var current = presets();
        for (int i = 0; i < input.items.size(); i++) {
            var item = input.items.get(i);
            if (item == null || !current.items.get(i).name.equals(item.name) || item.maxChars < 2 || item.maxChars > 80
                    || !("advisory".equals(item.mode) || "review".equals(item.mode)) || item.roles == null
                    || !item.roles.keySet().equals(current.items.get(i).roles.keySet())
                    || !item.roles.values().stream().allMatch(id -> id != null && (ROLES.contains(id) || id.isEmpty()
                    || id.matches("member-[a-f0-9-]{36}")))) throw invalid();
        }
        var saved = documents.put("bot-profile", "presets", "@global", input.revision, json.valueToTree(input.items), false);
        return new Presets(saved.revision(), input.items);
    }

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
        var shared = profiles();
        // 两位架构成员只允许只读派单，不进入轨道候选。
        result.set("environment", ((ObjectNode)shared.get("environment")).deepCopy().put("botId", "environment")
                .put("capability", BotProjectTasks.capability("environment")));
        result.set("architect", shared.has("architect") ? shared.get("architect") : json.valueToTree(ARCHITECT));
        for (var builtin : members) {
            var profile = shared.get(builtin.path("botId").asText());
            if (profile instanceof ObjectNode fields) ((ObjectNode) builtin).setAll(fields);
        }
        for (var profile : shared) {
            String id = profile.path("id").asText();
            if (id.startsWith("member-")) members.add(((ObjectNode)profile).deepCopy().put("botId", id)
                    .put("capability", BotProjectTasks.capability(profile.path("role").asText())));
        }
        for (var document : documents.list("bot-definition", project, 100)) {
            var definition = (ObjectNode)document.data();
            members.add(definition.deepCopy().put("botId", definition.path("id").asText())
                    .put("capability", BotProjectTasks.capability(definition.path("role").asText())));
        }
        var mounted = result.putArray("helpers");
        for (var doc : documents.list("bot-helper", project, 200)) mounted.add(doc.data());
        documents.find("bot-disconnect", key(project, "hidden")).ifPresent(d -> result.set("detached", d.data()));
        var bindings = result.putArray("bindings");
        var available = new java.util.HashSet<String>();
        members.forEach(m -> available.add(m.path("botId").asText()));
        for (var doc : documents.list("bot-binding", project, 200)) {
            if (available.contains(doc.data().path("botId").asText())) bindings.add(doc.data());
        }
        LocalPrivacy.scrub(result);
        return result;
    }

    public Definition member(String project, String id) {
        if (id == null) throw invalid();
        var shared = profiles().get(id);
        if ("architect".equals(id)) return shared == null ? ARCHITECT : json.convertValue(shared, Definition.class);
        if (shared != null) return json.convertValue(shared, Definition.class);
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
                || !validEngine(body)) throw invalid();
        String id = body.id == null ? "member-" + UUID.randomUUID() : body.id;
        if (!id.matches("member-[a-f0-9-]{36}")) throw invalid();
        save(project, "bot-definition", id, json.valueToTree(new Definition(id, body.name.strip(), body.role,
                body.instruction, body.harness, body.model, body.reasoningEffort)), 100);
        return roster(project);
    }

    public synchronized ObjectNode bindFree(String project, List<Binding> assignments) {
        projects.requireProject(project);
        if (assignments == null || assignments.isEmpty() || assignments.size() > 200) throw invalid();
        var occupied = new java.util.HashSet<String>();
        var roster = roster(project);
        roster.path("bindings").forEach(binding -> occupied.add(binding.path("trackId").asText()));
        var hidden = new java.util.HashSet<String>();
        roster.path("detached").forEach(task -> hidden.add(task.asText()));
        for (var task : documents.list("bot-task", project, 100)) {
            var row = task.data();
            if (!hidden.contains(task.id()) && List.of("running", "queued", "cancelling", "delivered", "awaiting_info")
                    .contains(row.path("state").asText())) occupied.add(row.path("trackId").asText());
        }
        var free = new java.util.ArrayList<Binding>();
        for (var item : assignments) {
            if (item == null || "auto".equals(item.mode) || item.track != null) throw invalid();
            validateBinding(project, item);
            if (occupied.add(item.trackId)) free.add(item);
        }
        if (documents.list("bot-binding", project, 200).size() + free.size() > 200) throw invalid();
        for (var item : free) save(project, "bot-binding", item.trackId, json.valueToTree(item), 200);
        return roster(project).put("assigned", free.size());
    }

    public synchronized ObjectNode bind(String project, Binding body) {
        projects.requireProject(project);
        validateBinding(project, body);
        save(project, "bot-binding", body.trackId, json.valueToTree(body), 200);
        return roster(project);
    }

    private void validateBinding(String project, Binding body) {
        if (body == null || body.trackId == null || body.trackId.isBlank() || body.trackId.length() > 512
                || body.maxChars < 2 || body.maxChars > 80 || body.mode == null
                || !List.of("advisory", "review", "auto").contains(body.mode)
                || body.track != null && !body.track.matches("captions/[\\p{L}\\p{M}\\p{N} _.-]{1,150}\\.(json|srt)")) throw invalid();
        var member = member(project, body.botId);
        if (!ROLES.contains(member.role)) throw invalid();
        if ("auto".equals(body.mode) && (!"subtitle".equals(member.role) || body.track == null)) throw invalid();
    }

    public record Disconnect(String trackId, String botId, List<String> taskIds, boolean keepBinding) {
        public Disconnect(String trackId, String botId, List<String> taskIds) {
            this(trackId, botId, taskIds, false);
        }
    }

    /** 解绑只撤销这条轨的授权。已交付的候选仍能在项目菜单中核对和采用。 */
    public synchronized ObjectNode disconnect(String project, Disconnect body) {
        projects.requireProject(project);
        if (body == null || body.trackId == null || body.trackId.isBlank() || body.trackId.length() > 512
                || body.taskIds != null && body.taskIds.size() > 100) throw invalid();
        var old = documents.find("bot-binding", key(project, body.trackId)).filter(d -> !d.deleted());
        if (old.isPresent() && !old.get().data().path("botId").asText().equals(body.botId))
            throw new ApiException(HttpStatus.CONFLICT, "binding_changed", "轨道已改派，请重新确认。");
        var hidden = documents.find("bot-disconnect", key(project, "hidden"));
        var ids = new java.util.LinkedHashSet<String>();
        if (body.taskIds != null) for (String task : body.taskIds) {
            if (task == null || task.length() > 64) throw invalid();
            documents.find("bot-task", task).filter(d -> project.equals(d.projectId())
                    && body.trackId.equals(d.data().path("trackId").asText())).orElseThrow(BotRegistry::invalid);
            ids.add(task);
        }
        if (!body.keepBinding) old.ifPresent(d -> documents.put("bot-binding", d.id(), project, d.revision(), d.data(), true));
        if (!ids.isEmpty()) {
            hidden.ifPresent(d -> d.data().forEach(id -> ids.add(id.asText())));
            documents.put("bot-disconnect", key(project, "hidden"), project,
                    hidden.map(LocalStateStore.Document::revision).orElse(0L), json.valueToTree(ids.stream().limit(100).toList()), false);
        }
        events.changed(project);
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
        if ((old.isEmpty() || old.get().deleted()) && documents.list(namespace, project, limit).size() >= limit) throw invalid();
        documents.put(namespace, key, project, old.map(LocalStateStore.Document::revision).orElse(0L), value, false);
        events.changed(project);
    }
}
