package com.fengmotion.server.creation.api;

import org.springframework.web.bind.annotation.*;
import com.fengmotion.server.creation.service.ProjectContentService;
import lombok.RequiredArgsConstructor;

@RestController
@RequestMapping("/api/projects/{projectId}")
@RequiredArgsConstructor
public class ProjectContentController {
    private final ProjectContentService content;

    @ModelAttribute
    public void noCache(jakarta.servlet.http.HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    @GetMapping(value = "/timeline", params = "!path")
    public ProjectContentService.Timeline timeline(@PathVariable String projectId) { return content.read(projectId); }
}
