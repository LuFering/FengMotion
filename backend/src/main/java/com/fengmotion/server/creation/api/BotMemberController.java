package com.fengmotion.server.creation.api;

import com.fengmotion.server.creation.service.BotRegistry;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;
import com.fengmotion.server.creation.service.BotTrial;
import org.springframework.web.bind.annotation.GetMapping;

@RestController
@RequiredArgsConstructor
public class BotMemberController {
    private final BotRegistry registry;

    private final BotTrial trial;

    @GetMapping("/api/bot-members")
    public com.fasterxml.jackson.databind.node.ObjectNode members() { return registry.global(); }

    @GetMapping("/api/bot-members/presets")
    public BotRegistry.Presets presets() { return registry.presets(); }

    @PostMapping("/api/bot-members/presets")
    public BotRegistry.Presets save(@RequestBody BotRegistry.Presets input) { return registry.savePresets(input); }

    @PostMapping("/api/bot-members/trial")
    public BotTrial.Result trial(@RequestBody BotTrial.Sample sample) { return trial.run(sample); }

    @PostMapping("/api/bot-members/sync")
    public Map<String, Object> sync(@RequestBody BotRegistry.Profiles profiles) {
        return Map.of("saved", true, "revision", registry.sync(profiles));
    }
}
