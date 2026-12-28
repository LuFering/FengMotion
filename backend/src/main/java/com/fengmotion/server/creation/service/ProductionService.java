package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.ProjectSceneRepository;
import com.fengmotion.server.skill.service.SkillCatalog;
import com.fengmotion.server.skill.service.SkillIntegrationService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.util.*;

/** 读取已有台账。模板只输出白名单槽位和角色，不复制原稿、文件名、成员指令或任务正文。 */
@Service
@RequiredArgsConstructor
public class ProductionService {
    private final LocalStateStore documents;
    private final ProjectWorktreeService worktrees;
    private final ProjectSceneRepository scenes;
    private final SkillCatalog catalog;
    private final SkillIntegrationService integrations;
    private final ProjectWorkflowBindingService bindings;

    public record PackageStatus(int total, int checked, int mounted) {}
    public Map<String, PackageStatus> skills() {
        var mounts = documents.mountedMembersByPackage();
        Map<String, PackageStatus> result = new LinkedHashMap<>();
        for (var skill : catalog.list()) {
            if (skill.builtin()) continue;
            var pkg = skill.packageId();
            var old = result.getOrDefault(pkg, new PackageStatus(0, 0, mounts.getOrDefault(pkg, 0)));
            boolean ready = false;
            if (skill.enabled()) try {
                var current = integrations.read(skill.id());
                ready = "checked".equals(current.status()) && current.executionReady();
            } catch (ApiException unavailable) { /* 损坏的说明不能计入已核对数 */ }
            result.put(pkg, new PackageStatus(old.total + 1, old.checked + (ready ? 1 : 0), old.mounted));
        }
        return result;
    }

    public record Turn(String requestId, String state, String workflowId, String nodeId, String updatedAt) {}
    public record Facts(ProjectWorktreeService.State source, Turn turn, boolean hasDraft, boolean reviewed) {}
    public Facts facts(String project) {
        var source = worktrees.read(project);
        Turn turn = null;
        boolean hasDraft = false;
        for (var doc : documents.list("creation-request", project, 40)) {
            var request = doc.data().path("request");
            if ("ask".equals(request.path("outputMode").textValue())) continue;
            String state = doc.data().path("state").asText();
            if (turn == null) turn = new Turn(doc.id(), state, request.path("workflow").path("id").textValue(),
                    request.path("workflow").path("nodeId").textValue(), doc.updatedAt());
            if ("edited".equals(state) || "rendered".equals(state)) { hasDraft = true; break; }
        }
        boolean reviewed = documents.list("bot-task", project, 50).stream().map(LocalStateStore.Document::data)
                .filter(row -> "review".equals(row.path("role").textValue()) && source.version() == row.path("baseVersion").asLong(-1)
                        && source.sourceHash().equals(row.path("afterHash").asText(row.path("sourceHash").textValue())))
                .findFirst().map(row -> Set.of("unchanged", "applied").contains(row.path("state").asText())
                        && row.path("frames").size() > 0 && row.path("pins").size() == 0).orElse(false);
        return new Facts(source, turn, hasDraft, reviewed);
    }

    public record Recipe(String brief, List<String> slots, List<String> roles, String skillId, Long integrationRevision) {}
    public Recipe extract(String project, long version) {
        var source = worktrees.read(project);
        if (version < 1 || source.version() != version || source.artifactPath() == null || source.artifactPath().isBlank())
            throw new ApiException(HttpStatus.CONFLICT, "production_version_changed", "请打开最新出片版本后再提炼工作流。");
        var film = scenes.findVersion(project, version).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "version_unavailable", "当前版本不可用。"));
        var slots = new LinkedHashSet<String>();
        var fields = new LinkedHashSet<>(List.of("主题"));
        identifyFields(fields, film.prompt());
        String usedSkill = null;
        for (var doc : documents.list("creation-request", project, 100)) {
            if (!Set.of("edited", "rendered").contains(doc.data().path("state").asText())) continue;
            var req = doc.data().path("request");
            if (req.path("skillStep").isMissingNode()) identifyFields(fields, req.path("intent").asText());
            if (usedSkill == null) usedSkill = doc.data().path("result").path("skill").path("id").textValue();
            for (JsonNode ref : req.path("references")) {
                String kind = (ref.path("kind").asText() + " " + ref.path("mimeType").asText() + " " + ref.path("mediaType").asText()).toLowerCase(Locale.ROOT);
                slots.add(kind.contains("audio") ? "音频" : kind.contains("image") ? "图片" : kind.contains("video") ? "视频" :
                        kind.contains("reference") ? "参考片" : kind.contains("fx") ? "技法" : "参考资料");
            }
        }
        var roles = new LinkedHashSet<String>();
        var tasks = documents.list("bot-task", project, 100);
        for (var doc : tasks.reversed()) {
            var row = doc.data();
            if (Set.of("reviewed", "applied", "unchanged").contains(row.path("state").asText())) addRole(roles, row.path("role").asText());
        }
        var roster = new HashMap<String, String>();
        for (var doc : documents.list("bot-definition", project, 100)) roster.put(doc.data().path("id").asText(), doc.data().path("role").asText());
        for (var doc : documents.list("bot-binding", project, 200)) {
            String id = doc.data().path("botId").asText();
            addRole(roles, roster.getOrDefault(id, id));
        }
        var binding = bindings.read(project);
        String skill = binding != null && binding.available() ? binding.skillId() : usedSkill;
        Long revision = binding != null && binding.available() ? binding.integrationRevision() : null;
        if (skill != null) {
            var found = catalog.find(skill).filter(SkillCatalog.AvailableSkill::enabled);
            if (found.isEmpty()) skill = null;
            else if (!found.get().builtin()) {
                try {
                    var spec = revision == null ? integrations.read(skill) : integrations.revision(skill, revision);
                    if (!spec.executionReady() || !"video".equals(spec.spec().path("purpose").asText())) skill = null;
                    else revision = spec.revision();
                } catch (ApiException unavailable) { skill = null; }
            }
        }
        fields.add("风格");
        String brief = String.join("\n", fields.stream().map(field -> field + "［待填写］").toList());
        if (!slots.isEmpty()) brief += "\n准备素材［" + String.join("、", slots) + "］";
        return new Recipe(brief, List.copyOf(slots), List.copyOf(roles), skill, skill == null ? null : revision);
    }

    private static void identifyFields(Set<String> fields, String input) {
        if (input == null) return;
        for (String field : List.of("受众", "画幅", "时长", "场景", "镜头", "节奏", "配色", "旁白", "口播", "字幕", "配乐", "片尾"))
            if (input.contains(field)) fields.add(field);
    }
    private static void addRole(Set<String> roles, String role) {
        if (Set.of("script", "polish", "subtitle", "visual", "review").contains(role)) roles.add(role);
    }
}
