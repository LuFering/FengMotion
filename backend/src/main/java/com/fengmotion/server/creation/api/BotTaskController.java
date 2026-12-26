package com.fengmotion.server.creation.api;

import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.creation.service.BotProjectTasks;
import lombok.RequiredArgsConstructor;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/projects/{projectId}/bot-tasks")
public class BotTaskController {
    private final BotProjectTasks tasks;

    @GetMapping
    public Map<String, List<ObjectNode>> list(@PathVariable String projectId, jakarta.servlet.http.HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        return Map.of("items", tasks.list(projectId));
    }

    public record Adoption(String sourceHash) { }

    @PostMapping("/{id}/apply")
    public ObjectNode apply(@PathVariable String projectId, @PathVariable String id, @RequestBody Adoption body) {
        return tasks.apply(projectId, id, body.sourceHash());
    }

    @PostMapping("/{id}/cancel")
    public ObjectNode cancel(@PathVariable String projectId, @PathVariable String id) {
        return tasks.cancel(projectId, id);
    }
}
