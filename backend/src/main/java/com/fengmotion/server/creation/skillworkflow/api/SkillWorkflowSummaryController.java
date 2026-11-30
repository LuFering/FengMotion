package com.fengmotion.server.creation.skillworkflow.api;

import java.util.List;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.fengmotion.server.creation.skillworkflow.domain.SkillWorkflowSummary;
import com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService;

import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;

/**
 * 批量只读读取多个项目的来源技能步骤进度摘要（供工作流列表卡片展示真实进度与产物预览）。
 */
@RestController
@RequestMapping("/api/skill-workflows")
@RequiredArgsConstructor
public class SkillWorkflowSummaryController {
    private final SkillWorkflowService workflows;

    @ModelAttribute
    public void noCache(HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
    }

    public record SummariesResponse(List<SkillWorkflowSummary> items) { }

    @GetMapping("/summaries")
    public SummariesResponse summaries(@RequestParam(name = "projectIds", required = false) List<String> projectIds) {
        return new SummariesResponse(workflows.summarize(projectIds));
    }
}
