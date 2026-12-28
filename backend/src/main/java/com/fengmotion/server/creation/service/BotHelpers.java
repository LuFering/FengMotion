package com.fengmotion.server.creation.service;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.skill.service.SkillCatalog;
import com.fengmotion.server.skill.service.SkillIntegrationService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.util.HashSet;
import java.util.Set;

/** 挂载只引用已核对的文字说明。文件、命令和资源不会装入成员的工作副本。 */
@Service
@RequiredArgsConstructor
public class BotHelpers {
    private final SkillCatalog catalog;
    private final SkillIntegrationService integrations;
    public record Mount(String botId, String skillId, long revision, String name, String packageId) {}
    public record Resolved(Mount mount, String notes) {}

    Resolved resolve(BotRegistry.Definition member, String skillId, long revision) {
        var skill = catalog.find(skillId).filter(s -> s.enabled() && !s.builtin()).orElseThrow(BotHelpers::invalid);
        var integration = integrations.requireExecutable(skillId, revision);
        var spec = integration.spec();
        if (!"helper".equals(spec.path("purpose").asText()) || !Set.of("subtitle", "visual").contains(member.role())
                || !skill.packageId().equals(integration.source().packageId()) || spec.path("questions").size() > 0) throw invalid();
        var recommended = new HashSet<String>();
        var notes = new StringBuilder(spec.path("overview").asText(""));
        for (var step : spec.path("steps")) {
            String role = step.path("recommendedBot").asText("");
            if (Set.of("subtitle", "visual").contains(role)) recommended.add(role);
            if (role.isEmpty() || role.equals(member.role()) || "director".equals(role))
                notes.append('\n').append(step.path("instruction").asText(""));
        }
        if (!recommended.isEmpty() && !recommended.contains(member.role())) throw invalid();
        if (notes.toString().isBlank()) notes.append(skill.description());
        if (notes.toString().isBlank()) throw invalid();
        return new Resolved(new Mount(member.id(), skill.id(), revision, skill.name(), skill.packageId()),
                notes.substring(0, Math.min(notes.length(), 4000)));
    }
    private static ApiException invalid() {
        return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "helper_unavailable", "请核对辅助技能、启用状态、固定修订与成员专长。");
    }
}
