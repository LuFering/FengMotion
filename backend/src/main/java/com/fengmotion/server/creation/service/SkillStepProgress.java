package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.skill.domain.SkillIntegration;
import org.springframework.http.HttpStatus;

/** A request-local progress report is a claim, not user approval or a runtime test. */
public final class SkillStepProgress {
    private static final ObjectMapper JSON=new ObjectMapper();
    private static final String FILE=".fengmotion/skill-progress.json";
    private SkillStepProgress() { }
    public static void prepare(Path root,Path workspace,SkillIntegration integration){
        if(integration==null)return;
        var old=read(root);if(old==null||old.path("integrationRevision").asLong(-1)!=integration.revision())return;
        try {Files.writeString(workspace.resolve(".fengmotion/integrations/previous-progress.json"),old.toPrettyString());}
        catch(IOException failure){throw invalid("无法带入上一轮技能进度");}
    }
    public static JsonNode validate(Path workspace,SkillIntegration integration){
        if(integration==null)return null;
        JsonNode state=read(workspace);
        if(state==null){
            if(integration.revision()>0&&"checked".equals(integration.status())){
                var waiting=JSON.createObjectNode().put("integrationRevision",integration.revision()).put("stepId",integration.spec().path("steps").path(0).path("id").asText())
                        .put("state","working").put("missingReport",true);
                waiting.putArray("artifacts");return waiting;
            }
            return null;
        }
        if(state.path("integrationRevision").asLong(-1)!=integration.revision())throw invalid("技能进度引用了另一份接入说明");
        String id=state.path("stepId").asText(),status=state.path("state").asText();
        JsonNode steps = integration.spec().path("steps");
        int currIndex = -1;
        for (int i = 0; i < steps.size(); i++) {
            if (steps.get(i).path("id").asText().equals(id)) {
                currIndex = i;
                break;
            }
        }
        if(currIndex < 0||!java.util.Set.of("working","awaiting_user","ready","skipped").contains(status))throw invalid("技能进度的步骤或状态无效");
        /* 禁止跳步越过未确认的 checkpoint：多步技能不能在一轮里从 s0 直跳到 s7-review:ready。 */
        if (steps.size() >= 2) {
            JsonNode previous = readPrevious(workspace, integration.revision());
            int prevIndex = -1;
            boolean prevDone = false;
            if (previous != null) {
                String prevId = previous.path("stepId").asText("");
                String prevState = previous.path("state").asText("");
                prevDone = "ready".equals(prevState) || "skipped".equals(prevState);
                for (int i = 0; i < steps.size(); i++) {
                    if (steps.get(i).path("id").asText().equals(prevId)) {
                        prevIndex = i;
                        break;
                    }
                }
            }
            int scanFrom = prevIndex < 0 ? 0 : (prevDone ? prevIndex + 1 : prevIndex);
            for (int i = scanFrom; i < currIndex; i++) {
                JsonNode skipped = steps.get(i);
                if (skipped.path("checkpoint").asBoolean()) {
                    String title = skipped.path("title").asText(skipped.path("id").asText());
                    throw new ApiException(HttpStatus.CONFLICT, "skill_progress_step_skipped",
                            "不能跳过确认点步骤「" + title + "」（" + skipped.path("id").asText()
                                    + "）直接推进到「" + id + "」；请按工作流逐关完成并等待用户确认");
                }
            }
        }
        if("skipped".equals(status)&&state.path("skippedReason").asText().isBlank())throw invalid("不适用步骤须提供依据，不能直接跳过");
        if(!state.path("artifacts").isArray()||state.path("artifacts").size()>40)throw invalid("技能进度缺少产物清单");
        for(var artifact:state.path("artifacts")) {
            if(!artifact.isTextual())throw invalid("技能产物路径无效");
            Path relative=com.fengmotion.server.skill.service.SkillIntegrationValidator.relative(artifact.asText());Path file=workspace;
            for(Path part:relative){file=file.resolve(part);if(Files.isSymbolicLink(file))throw invalid("技能产物路径不安全");}
            if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS))throw invalid("技能声称产出的文件不存在："+artifact.asText());
        }
        return state;
    }
    public static void save(Path root,JsonNode state){
        if(state==null)return;Path file=safe(root);Path temporary=null;
        try{Files.createDirectories(file.getParent());temporary=Files.createTempFile(file.getParent(),".skill-progress-",".tmp");Files.writeString(temporary,state.toPrettyString());Files.move(temporary,file,StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);}
        catch(IOException failure){throw invalid("技能进度保存失败");}
        finally{if(temporary!=null)try{Files.deleteIfExists(temporary);}catch(IOException ignored){}}
    }
    public static JsonNode read(Path root){
        Path file=safe(root);if(!Files.exists(file,LinkOption.NOFOLLOW_LINKS))return null;
        try{if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)||Files.size(file)>65536)throw invalid("技能进度文件无效");return JSON.readTree(Files.readString(file));}
        catch(IOException failure){throw invalid("技能进度读取失败");}
    }
    private static JsonNode readPrevious(Path workspace, long integrationRevision) {
        Path file = workspace.resolve(".fengmotion/integrations/previous-progress.json");
        if (!Files.exists(file, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(file)) return null;
        try {
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > 65536) return null;
            JsonNode node = JSON.readTree(Files.readString(file));
            return node.path("integrationRevision").asLong(-1) == integrationRevision ? node : null;
        } catch (IOException | RuntimeException ignored) {
            return null;
        }
    }

    private static Path safe(Path root){Path file=root.resolve(FILE);if(Files.isSymbolicLink(root.resolve(".fengmotion"))||Files.isSymbolicLink(file))throw invalid("技能进度路径不安全");return file;}
    private static ApiException invalid(String message){return new ApiException(HttpStatus.CONFLICT,"skill_progress_invalid",message);}
}
