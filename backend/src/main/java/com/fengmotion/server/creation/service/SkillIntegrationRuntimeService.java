package com.fengmotion.server.creation.service;

import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.List;
import java.time.Instant;
import org.springframework.stereotype.Service;
import org.springframework.http.HttpStatus;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.service.ProjectFilmConfig;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.service.ProjectSourceSnapshots;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.render.service.ProjectFilmRenderer;
import lombok.RequiredArgsConstructor;

/** Explicit technical check of an existing generated project; never runs during import. */
@Service
@RequiredArgsConstructor
public class SkillIntegrationRuntimeService {
    private final ProjectRepository projects;
    private final ProjectOperationLock operations;
    private final ProjectWorkflowBindingService bindings;
    private final ProjectSourceSnapshots snapshots;
    private final ProjectFilmConfig configs;
    private final ProjectFilmRenderer renderer;
    private final ObjectMapper json;
    public JsonNode check(String projectId){
        operations.acquireIdleConfiguration(projectId);
        try {
            Path root=root(projectId);String hash=ProjectWorktreeService.fingerprint(root);
            var binding=ProjectWorkflowBindingService.readStored(root).orElseThrow(()->new ApiException(HttpStatus.CONFLICT,"workflow_binding_missing","请先应用工作流到项目"));
            bindings.requireForCreation(projectId,root);
            var result=json.createObjectNode().put("projectId",projectId).put("sourceHash",hash).put("skillId",binding.skillId())
                    .put("checkedAt",Instant.now().toString()).put("qualityVerified",false);
            if(binding.integrationRevision()!=null)result.put("integrationRevision",binding.integrationRevision());
            var checks=result.putArray("checks");
            if(!Files.isRegularFile(root.resolve(ProjectFilmConfig.FILE_NAME))){
                result.put("state","not-generated");checks.addObject().put("label","实际工程").put("status","unverified").put("message","尚未生成视频工程；这不表示导入失败");return result;
            }
            String snapshot=snapshots.captureVerified(root,hash);
            try(var workspace=snapshots.createWorkspace(root,snapshot,hash)) {
                var config=configs.read(workspace.path());var meta=renderer.inspectMeta(workspace.path(),config);
                int middle=meta.durationInFrames()/2,last=meta.durationInFrames()-1;
                Path first=workspace.path().resolve(".fengmotion/integration-check/a"),second=workspace.path().resolve(".fengmotion/integration-check/b");
                var frames=java.util.stream.Stream.of(0,middle,last).distinct().sorted().toList();
                renderer.renderStills(workspace.path(),config,frames,first);
                renderer.renderStills(workspace.path(),config,List.of(middle),second);
                for(int frame:frames)requirePng(first.resolve(String.format("frame-%05d.png",frame)));
                Path repeated=second.resolve(String.format("frame-%05d.png",middle));requirePng(repeated);
                boolean deterministic=java.util.Arrays.equals(Files.readAllBytes(first.resolve(String.format("frame-%05d.png",middle))),Files.readAllBytes(repeated));
                checks.addObject().put("label","首、中、尾画面").put("status","passed").put("message","已在独立副本实际渲染，未重出整片或新增版本");
                checks.addObject().put("label","重复定位").put("status",deterministic?"passed":"missing").put("message",deterministic?"重复定位同一时间的PNG一致":"重复定位同一时间画面不同，需要核查随机数或播放时钟");
                checks.addObject().put("label","声音、元素编辑与成片质量").put("status","unverified").put("message","本次只检查技术出图；声音、可编辑范围和审美仍需实际制作与审阅");
                checks.addObject().put("label","技能完整执行与驱动声明采用").put("status","unverified").put("message","本次只验证当前工程能出图，未据此证明所有技能步骤或声明的驱动已被采用");
                result.put("state",deterministic?"frames-passed":"failed").put("durationInFrames",meta.durationInFrames()).put("fps",meta.fps());
                if(!hash.equals(ProjectWorktreeService.fingerprint(root)))throw new ApiException(HttpStatus.CONFLICT,"source_changed","检查期间工作稿发生变化，请重新检查");
                Path target=record(root),temp=Files.createTempFile(target.getParent(),".integration-check-",".tmp");
                try{Files.writeString(temp,result.toPrettyString());Files.move(temp,target,StandardCopyOption.REPLACE_EXISTING,StandardCopyOption.ATOMIC_MOVE);}finally{Files.deleteIfExists(temp);}
                return result;
            }catch(java.io.IOException error){throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR,"integration_check_failed","技术检查没有取得完整输出，请核对运行环境");}
            finally{snapshots.discard(root,snapshot);}
        }finally{operations.release(projectId);}
    }
    public JsonNode read(String projectId){
        Path root=root(projectId),file=record(root);if(!Files.isRegularFile(file))return null;
        try{var result=(com.fasterxml.jackson.databind.node.ObjectNode)json.readTree(Files.readString(file));
            var binding=ProjectWorkflowBindingService.readStored(root).orElse(null);
            boolean same=binding!=null&&binding.skillId().equals(result.path("skillId").asText())&&java.util.Objects.equals(binding.integrationRevision(),result.has("integrationRevision")?result.path("integrationRevision").asLong():null);
            result.put("stale",!same||!ProjectWorktreeService.fingerprint(root).equals(result.path("sourceHash").asText()));return result;
        }catch(java.io.IOException failure){throw new ApiException(HttpStatus.CONFLICT,"integration_check_invalid","技术检查记录损坏，请重新检查");}
    }
    private Path root(String id){return ProjectWorktreeService.root(projects.findById(id).orElseThrow(()->new ApiException(HttpStatus.NOT_FOUND,"not_found","项目不存在")));}
    private Path record(Path root){Path dir=root.resolve(".fengmotion"),file=dir.resolve("integration-check.json");if(Files.isSymbolicLink(dir)||Files.isSymbolicLink(file))throw new ApiException(HttpStatus.CONFLICT,"integration_check_invalid","检查记录路径不安全");return file;}
    private static void requirePng(Path file)throws java.io.IOException{if(!Files.isRegularFile(file)||Files.size(file)<8)throw new java.io.IOException("missing frame");try(var in=Files.newInputStream(file)){if(!java.util.Arrays.equals(in.readNBytes(8),new byte[]{(byte)137,80,78,71,13,10,26,10}))throw new java.io.IOException("invalid frame");}}
}
