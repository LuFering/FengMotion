package com.fengmotion.server.creation.api;

import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.creation.service.BotSessions;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/bot-sessions")
public class BotSessionController {
    private final BotSessions sessions;

    @GetMapping("/stream")
    public SseEmitter stream(@RequestParam(required = false) String projectId) {
        return sessions.subscribe(projectId);
    }

    @PostMapping
    public ObjectNode start(@RequestBody BotSessions.Input input) { return sessions.start(input); }

    @PostMapping("/{id}/decision")
    public ObjectNode decide(@PathVariable String id, @RequestBody BotSessions.Vote vote) { return sessions.vote(id, vote); }

    @PostMapping("/{id}/stop")
    public void stop(@PathVariable String id) { sessions.stop(id); }

    @PostMapping("/revoke")
    public void revoke(@RequestParam(required = false) String projectId, @RequestBody BotSessions.Grant grant) {
        sessions.revoke(projectId, grant);
    }
}
