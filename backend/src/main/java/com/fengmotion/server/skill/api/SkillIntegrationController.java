package com.fengmotion.server.skill.api;

import org.springframework.web.bind.annotation.*;
import com.fengmotion.server.skill.domain.SkillIntegration;
import com.fengmotion.server.skill.service.SkillIntegrationService;
import com.fengmotion.server.common.ApiException;
import org.springframework.http.HttpStatus;
import lombok.RequiredArgsConstructor;

@RestController
@RequestMapping("/api/skills/{id}/integration")
@RequiredArgsConstructor
public class SkillIntegrationController {
    private final SkillIntegrationService service;
    @GetMapping public SkillIntegration get(@PathVariable String id){return service.read(id);}
    @GetMapping("/revisions/{revision}") public SkillIntegration revision(@PathVariable String id,@PathVariable long revision){return service.revision(id,revision);}
    @PutMapping public SkillIntegration save(@PathVariable String id,@RequestBody SkillIntegrationService.Save request){return service.save(id,request);}
    @PostMapping("/check") public SkillIntegration check(@PathVariable String id,@RequestBody CheckRequest request){
        if(request==null||request.expectedRevision()==null)throw new ApiException(HttpStatus.BAD_REQUEST,"integration_invalid","缺少接入修订号");
        return service.check(id,request.expectedRevision());
    }
    public record CheckRequest(Long expectedRevision, com.fengmotion.server.harness.client.NativeHarnesses.Selection engine, String feedback) { }
    @PostMapping("/generate")
    public SkillIntegration generate(@PathVariable String id, @RequestBody CheckRequest request) {
        if (request == null || request.expectedRevision() == null)
            throw new ApiException(HttpStatus.BAD_REQUEST, "integration_invalid", "缺少接入修订号");
        return service.generate(id, request.expectedRevision(), request.engine(), request.feedback());
    }
    @PostMapping("/prepare") public SkillIntegration prepare(@PathVariable String id,@RequestBody CheckRequest request){
        if(request==null||request.expectedRevision()==null)throw new ApiException(HttpStatus.BAD_REQUEST,"integration_invalid","缺少接入修订号");return service.propose(id,request.expectedRevision(),request.engine(),request.feedback());
    }
}
