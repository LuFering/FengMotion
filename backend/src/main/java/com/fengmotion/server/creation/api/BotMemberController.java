package com.fengmotion.server.creation.api;

import com.fengmotion.server.creation.service.BotRegistry;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequiredArgsConstructor
public class BotMemberController {
    private final BotRegistry registry;

    @PostMapping("/api/bot-members/sync")
    public Map<String, Boolean> sync(@RequestBody BotRegistry.Profiles profiles) {
        registry.sync(profiles);
        return Map.of("saved", true);
    }
}
