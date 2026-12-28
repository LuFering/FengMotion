package com.fengmotion.server.creation.api;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.fengmotion.server.creation.service.ProjectSkillChoiceService;

import lombok.RequiredArgsConstructor;

/** 项目当前沿用的技能（契约 skills.md §3.1）：只读。 */
@RestController
@RequestMapping("/api/projects/{projectId}/skill-choice")
@RequiredArgsConstructor
public class ProjectSkillChoiceController {
    private final ProjectSkillChoiceService choices;

    @GetMapping
    public ProjectSkillChoiceService.Choice read(@PathVariable String projectId) {
        return choices.read(projectId);
    }
}
