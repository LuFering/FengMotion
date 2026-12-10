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
        return validate(workspace, integration, true);
    }

    /**
     * 校验技能进度报告。
     *
     * @param strictStepGate {@code true} 为显式单步工作流作业（强制报告与防跳步硬闸门）；
     *                       {@code false} 为自然持久会话模式（仅作可选进度观测，未写或用户授权跳停点时不阻断本轮成果）。
     */
    public static JsonNode validate(Path workspace, SkillIntegration integration, boolean strictStepGate) {
        if(integration==null)return null;
        JsonNode state;
        try {
            state=read(workspace);
        } catch (ApiException failure) {
            if (!strictStepGate) return null;
            throw failure;
        }
        if(state==null){
            if(strictStepGate && integration.revision()>0&&"checked".equals(integration.status())){
                var waiting=JSON.createObjectNode().put("integrationRevision",integration.revision()).put("stepId",integration.spec().path("steps").path(0).path("id").asText())
                        .put("state","working").put("missingReport",true);
                waiting.putArray("artifacts");return waiting;
            }
            return null;
        }
        if(state.path("integrationRevision").asLong(-1)!=integration.revision()) {
            if (!strictStepGate) return null;
            throw invalid("技能进度引用了另一份接入说明");
        }
        String id=state.path("stepId").asText(),status=state.path("state").asText();
        JsonNode steps = integration.spec().path("steps");
        int currIndex = -1;
        for (int i = 0; i < steps.size(); i++) {
            if (steps.get(i).path("id").asText().equals(id)) {
                currIndex = i;
                break;
            }
        }
        if(currIndex < 0||!java.util.Set.of("working","awaiting_user","ready","skipped").contains(status)) {
            if (!strictStepGate) return null;
            throw invalid("技能进度的步骤或状态无效");
        }
        /* 禁止跳步越过未确认的 checkpoint：仅在显式单步工作流作业（strictStepGate）下硬拦截；
           自然持久会话由有记忆的 Agent 按 SKILL.md 自身停点与用户对话推进（含用户说「你看着办」）。 */
        if (strictStepGate && steps.size() >= 2) {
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
        if("skipped".equals(status)&&state.path("skippedReason").asText().isBlank()) {
            if (!strictStepGate) return null;
            throw invalid("不适用步骤须提供依据，不能直接跳过");
        }
        if(!state.path("artifacts").isArray()||state.path("artifacts").size()>40) {
            if (!strictStepGate) return null;
            throw invalid("技能进度缺少产物清单");
        }
        if (!strictStepGate && state instanceof com.fasterxml.jackson.databind.node.ObjectNode obj) {
            /* 自然对话模式下，技能步骤 outputs 常写目录（如 sketches/），模型常原样填进 artifacts：
               目录项自动展开为其中直接文件（按名排序、总计仍受 40 项上限约束），单个缺失项仅跳过，绝不因此作废整份进度导致工作台失步。 */
            com.fasterxml.jackson.databind.node.ArrayNode sanitized = JSON.createArrayNode();
            java.util.Set<String> seen = new java.util.LinkedHashSet<>();
            for (var artifact : state.path("artifacts")) {
                if (sanitized.size() >= 40) break;
                if (!artifact.isTextual()) continue;
                String raw = artifact.asText().strip();
                if (raw.endsWith("/")) raw = raw.replaceAll("/+$", "");
                if (raw.isEmpty()) continue;
                Path relative;
                try {
                    relative = com.fengmotion.server.skill.service.SkillIntegrationValidator.relative(raw);
                } catch (RuntimeException badPath) {
                    continue;
                }
                Path file = workspace;
                boolean symlink = false;
                for (Path part : relative) {
                    file = file.resolve(part);
                    if (Files.isSymbolicLink(file)) { symlink = true; break; }
                }
                if (symlink) continue;
                if (Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) {
                    String norm = relative.toString().replace('\\', '/');
                    if (seen.add(norm)) sanitized.add(norm);
                } else if (Files.isDirectory(file, LinkOption.NOFOLLOW_LINKS)) {
                    try (var children = Files.list(file)) {
                        for (Path child : children.sorted().toList()) {
                            if (sanitized.size() >= 40) break;
                            if (!Files.isRegularFile(child, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(child)) continue;
                            String name = child.getFileName().toString();
                            if (name.startsWith(".")) continue;
                            String norm = relative.resolve(name).toString().replace('\\', '/');
                            if (seen.add(norm)) sanitized.add(norm);
                        }
                    } catch (IOException ignored) { }
                }
            }
            com.fasterxml.jackson.databind.node.ObjectNode copy = obj.deepCopy();
            copy.set("artifacts", sanitized);
            return copy;
        }
        for(var artifact:state.path("artifacts")) {
            if(!artifact.isTextual()) {
                throw invalid("技能产物路径无效");
            }
            Path relative;
            try {
                relative=com.fengmotion.server.skill.service.SkillIntegrationValidator.relative(artifact.asText());
            } catch (RuntimeException badPath) {
                throw badPath;
            }
            Path file=workspace;
            for(Path part:relative){file=file.resolve(part);if(Files.isSymbolicLink(file)) { throw invalid("技能产物路径不安全"); }}
            if(!Files.isRegularFile(file,LinkOption.NOFOLLOW_LINKS)) {
                throw invalid("技能声称产出的文件不存在："+artifact.asText());
            }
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
