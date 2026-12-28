package com.fengmotion.server.creation.api;

import java.nio.file.Files;
import java.nio.file.Path;
import org.springframework.web.bind.annotation.*;
import org.springframework.http.HttpStatus;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.service.ProjectWorkflowBindingService;
import com.fengmotion.server.creation.service.SkillStepProgress;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.skill.service.SkillIntegrationService;
import lombok.RequiredArgsConstructor;

/** Read-only per-project state. Static connection checks, actual progress and source use remain separate facts. */
@RestController
@RequestMapping("/api/projects/{projectId}/skill-integration")
@RequiredArgsConstructor
public class ProjectSkillIntegrationController {
    private final ProjectRepository projects;
    private final ProjectWorkflowBindingService bindings;
    private final SkillIntegrationService integrations;
    private final ProjectOperationLock operations;
    private final ObjectMapper json;
    private final com.fengmotion.server.creation.service.SkillIntegrationRuntimeService runtime;
    @PostMapping("/check") public JsonNode check(@PathVariable String projectId){return runtime.check(projectId);}
    @GetMapping public JsonNode get(@PathVariable String projectId){
        try(var lease=operations.participate(projectId)){
            var project=projects.findById(projectId).orElseThrow(()->new ApiException(HttpStatus.NOT_FOUND,"not_found","项目不存在"));
            var binding=bindings.read(projectId);var result=json.createObjectNode().put("projectId",projectId);
            if(binding==null){result.putNull("integration");return result;}
            var description=binding.integrationRevision()==null?integrations.read(binding.skillId()):integrations.revision(binding.skillId(),binding.integrationRevision());
            result.set("integration",json.valueToTree(description));Path root=Path.of(project.rootPath());
            result.set("progress",SkillStepProgress.read(root));
            result.set("runtime",runtime.read(projectId));
            var reads=result.putArray("retrievalRecords");var uses=result.putArray("usageRecords");
            readLines(root.resolve("retrieval-agent-log.md"),reads);readLines(root.resolve("reference-usage.md"),uses);
            result.put("usageVerification","agent-declared-file-present");result.put("qualityVerified",false);
            return result;
        }
    }
    private void readLines(Path file,com.fasterxml.jackson.databind.node.ArrayNode out){
        if(Files.isSymbolicLink(file)||!Files.isRegularFile(file))return;
        try{if(Files.size(file)>1048576)return;var lines=Files.readAllLines(file);for(String line:lines.subList(Math.max(0,lines.size()-200),lines.size()))try{if(!line.isBlank())out.add(json.readTree(line));}catch(Exception ignored){}}
        catch(java.io.IOException ignored){}
    }
}
