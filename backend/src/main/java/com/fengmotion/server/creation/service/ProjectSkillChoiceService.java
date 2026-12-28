package com.fengmotion.server.creation.service;

import java.nio.file.Path;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.skill.service.SkillCatalog;

/**
 * 项目当前沿用的技能（契约 skills.md §3.1）。
 *
 * <p>输入框的技能选择只存在前端内存里，刷新后会回到默认；但后端在请求不带 skill 时仍沿用项目记下的技能。
 * 这里把「沿用的是哪个」读给前端，控件就能显示「沿用：xxx」，与回复上的标注一致（第九轮 F1）。</p>
 */
@Service
public class ProjectSkillChoiceService {
    private final ProjectRepository projects;
    /** 可用技能清单；旧装配没有它时一律视为没有沿用。 */
    private SkillCatalog skills;
    private ProjectWorkflowBindingService bindings;

    public ProjectSkillChoiceService(ProjectRepository projects) {
        this.projects = projects;
    }

    @Autowired(required = false)
    public void setSkillCatalog(SkillCatalog skills) { this.skills = skills; }

    @Autowired(required = false)
    public void setWorkflowBindings(ProjectWorkflowBindingService bindings) { this.bindings = bindings; }

    /**
     * 读项目沿用的选择。
     *
     * @param projectId 项目 ID
     * @return 沿用的技能；没有沿用（从未选过、记的技能已停用或删除）时 skillId 为 null
     */
    public Choice read(String projectId) {
        var project = projects.findById(projectId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
        if (project.rootPath() == null || project.rootPath().isBlank()) return new Choice(null, null);
        Path root = Path.of(project.rootPath()).toAbsolutePath().normalize();
        if (bindings != null) {
            var binding = bindings.read(projectId);
            if (binding != null) return new Choice(binding.skillId(), binding.name(), binding.available(),
                    binding.unavailableReason(), binding.workflowId());
        } else {
            // 旧装配仍认独立绑定，不能因没有注入新服务而静默显示旧 skill-choice 或内置默认。
            var binding = ProjectWorkflowBindingService.readStored(root).orElse(null);
            if (binding != null) {
                try {
                    var skill = ProjectWorkflowBindingService.requireCatalogSkill(binding, skills);
                    return new Choice(skill.id(), skill.name(), true, null, binding.workflowId());
                } catch (ApiException failure) {
                    return new Choice(binding.skillId(), binding.name(), false, failure.getMessage(), binding.workflowId());
                }
            }
        }
        return SkillBrief.kept(root, skills).map(k -> new Choice(k.skillId(), k.name())).orElse(new Choice(null, null));
    }

    /**
     * 返回给前端的沿用选择。
     *
     * @param skillId 技能 id；{@code none} 表示此前选了「不用技能」；null 表示没有沿用
     * @param name    技能名（只有 skillId 是技能 id 时才有）
     */
    public record Choice(String skillId, String name, boolean available, String unavailableReason, String boundWorkflowId) {
        public Choice(String skillId, String name) { this(skillId, name, true, null, null); }
    }
}
