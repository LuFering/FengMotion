package com.fengmotion.server.creation.api;

import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.creation.service.BotProjectTasks;
import com.fengmotion.server.creation.service.BotRegistry;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import lombok.RequiredArgsConstructor;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/projects/{projectId}/bot-tasks")
public class BotTaskController {
    private final BotProjectTasks tasks;

    private final BotRegistry registry;

    @GetMapping(path = "/stream", produces = "text/event-stream")
    public SseEmitter stream(@PathVariable String projectId, jakarta.servlet.http.HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        return tasks.subscribe(projectId);
    }

    @PostMapping
    public ObjectNode dispatch(@PathVariable String projectId, @RequestBody BotProjectTasks.Dispatch body) {
        return tasks.dispatch(projectId, body);
    }

    @GetMapping("/{id}/previews")
    public com.fasterxml.jackson.databind.JsonNode previews(@PathVariable String projectId, @PathVariable String id,
                                                           jakarta.servlet.http.HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        return tasks.previews(projectId, id);
    }

    @GetMapping("/crew")
    public ObjectNode roster(@PathVariable String projectId) { return registry.roster(projectId); }

    @PostMapping("/members")
    public ObjectNode define(@PathVariable String projectId, @RequestBody BotRegistry.Definition member) {
        return registry.define(projectId, member);
    }

    @PostMapping("/helpers")
    public ObjectNode mount(@PathVariable String projectId, @RequestBody BotRegistry.Mount body) {
        return registry.mount(projectId, body);
    }

    @PostMapping("/bindings/disconnect")
    public ObjectNode disconnect(@PathVariable String projectId, @RequestBody BotRegistry.Disconnect body) {
        return registry.disconnect(projectId, body);
    }

    @PostMapping("/bindings/free")
    public ObjectNode bindFree(@PathVariable String projectId, @RequestBody List<BotRegistry.Binding> bindings) {
        return registry.bindFree(projectId, bindings);
    }

    @PostMapping("/bindings")
    public ObjectNode bind(@PathVariable String projectId, @RequestBody BotRegistry.Binding binding) {
        return registry.bind(projectId, binding);
    }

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
