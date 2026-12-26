package com.fengmotion.server.creation.api;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import com.fasterxml.jackson.databind.node.NullNode;
import com.fengmotion.server.creation.service.ProjectWorkflowBindingService;

import lombok.RequiredArgsConstructor;

/** 项目默认工作流；接口只保存绑定，不自动执行工作流或删除旧内容。 */
@RestController
@RequestMapping("/api/projects/{projectId}/workflow-binding")
@RequiredArgsConstructor
public class ProjectWorkflowBindingController {
    private final ProjectWorkflowBindingService bindings;

    @ModelAttribute
    public void noCache(jakarta.servlet.http.HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
    }

    @GetMapping
    public Object read(@PathVariable String projectId) {
        var binding = bindings.read(projectId);
        return binding == null ? NullNode.getInstance() : binding;
    }

    @PutMapping
    public ProjectWorkflowBindingService.Binding put(@PathVariable String projectId,
            @RequestBody ProjectWorkflowBindingService.Request request,
            @RequestParam(value = "expectedWorkflowId", required = false) String expectedWorkflowId) {
        return expectedWorkflowId == null
                ? bindings.put(projectId, request)
                : bindings.put(projectId, request, expectedWorkflowId);
    }

    @DeleteMapping
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable String projectId,
            @RequestParam(value = "expectedWorkflowId", required = false) String expectedWorkflowId) {
        if (expectedWorkflowId == null) bindings.delete(projectId);
        else bindings.delete(projectId, expectedWorkflowId);
    }

    /** 按所选技能同步工作流绑定：传技能 ID 绑定对应工作流；传 null / auto / none 解绑以使用通用工作流。 */
    @PostMapping("/by-skill")
    public Object syncBySkill(@PathVariable String projectId,
            @RequestBody(required = false) SkillBindingRequest request,
            @RequestParam(value = "expectedWorkflowId", required = false) String expectedWorkflowId) {
        String skillId = request == null ? null : request.skillId();
        var binding = expectedWorkflowId == null ? bindings.syncBySkill(projectId, skillId)
                : bindings.syncBySkill(projectId, skillId, expectedWorkflowId);
        return binding == null ? NullNode.getInstance() : binding;
    }

    public record SkillBindingRequest(String skillId) { }
}
