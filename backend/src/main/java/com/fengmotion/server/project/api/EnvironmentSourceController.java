package com.fengmotion.server.project.api;

import com.fengmotion.server.project.service.ProjectEnvironmentService;
import com.fengmotion.server.project.service.EnvironmentLibrary.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/environment-sources")
@RequiredArgsConstructor
public class EnvironmentSourceController {
    private final ProjectEnvironmentService environments;

    @ModelAttribute
    public void noStore(jakarta.servlet.http.HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
    }

    @GetMapping public Sources list() { return environments.library().list(); }

    @PostMapping("/probe")
    public ProjectEnvironmentService.ProbeResult probe(@RequestBody ProjectEnvironmentService.ProbeRequest request) {
        return environments.probe(request.sourcePath(), request.kind());
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public SourceView register(@RequestBody Registration request) {
        return environments.library().register(request);
    }

    @PatchMapping("/{id}")
    public SourceView edit(@PathVariable String id, @RequestBody ObjectNode changes) {
        return environments.library().edit(id, changes);
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void remove(@PathVariable String id) { environments.revokeSource(id); }
}
