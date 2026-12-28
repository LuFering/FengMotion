package com.fengmotion.server.creation.api;

import com.fengmotion.server.creation.service.ProductionService;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.*;
import java.util.Map;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api")
public class ProductionController {
    private final ProductionService production;

    @GetMapping("/production/skills")
    public Map<String, ProductionService.PackageStatus> skills() { return production.skills(); }

    @GetMapping("/projects/{projectId}/production")
    public ProductionService.Facts facts(@PathVariable String projectId) { return production.facts(projectId); }

    public record Extraction(long version) {}
    @PostMapping("/projects/{projectId}/production/extract")
    public ProductionService.Recipe extract(@PathVariable String projectId, @RequestBody Extraction input) {
        return production.extract(projectId, input.version());
    }
}
