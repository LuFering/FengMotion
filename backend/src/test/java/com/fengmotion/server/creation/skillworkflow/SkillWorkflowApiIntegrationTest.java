package com.fengmotion.server.creation.skillworkflow;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.creation.service.CreateAgentRunner;
import com.fengmotion.server.creation.service.ProjectWorkflowBindingService;
import com.fengmotion.server.creation.store.CreationTaskStore;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.skill.domain.SkillPackage;
import com.fengmotion.server.skill.service.SkillCatalog;
import com.fengmotion.server.skill.service.SkillIntegrationService;
import com.fengmotion.server.skill.service.SkillInventoryScanner;
import com.fengmotion.server.skill.store.SkillPackageRepository;

/** Real HTTP -> job -> candidate -> archive -> confirmation; only the model call is replaced. */
@SpringBootTest(properties = "fengmotion.workflow.dir=../frontend/workflow-v0.1.2")
@AutoConfigureMockMvc
@ActiveProfiles("test")
class SkillWorkflowApiIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired CreationTaskStore tasks;
    @Autowired ObjectMapper json;
    @Autowired ProjectRepository projects;
    @Autowired SkillPackageRepository packages;
    @Autowired SkillCatalog catalog;
    @Autowired SkillIntegrationService integrations;
    @Autowired ProjectWorkflowBindingService bindings;
    @Autowired LocalStateStore documents;
    @MockBean CreateAgentRunner agent;

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void realCandidateArtifactsSurviveAndConfirmedInputIsReadableByTheNextStep(boolean initialized) throws Exception {
        String pid=UUID.randomUUID().toString(),pkgId=UUID.randomUUID().toString(),wid="wf-step-"+pid;
        Path root=Files.createDirectories(Path.of("target/skill-api-integration/projects").resolve(pid).toAbsolutePath());
        Files.createDirectories(root.resolve("src"));Files.writeString(root.resolve("src/index.tsx"),"export const Main=()=>null;");
        Files.writeString(root.resolve("AGENTS.md"),"Make only the requested step.");
        String original = initialized ? "已有项目需求" : "做一个简单片头";
        if (initialized) Files.writeString(root.resolve("prompt.original.md"), original);
        projects.save(new Project(pid,"步骤集成夹具","general",null,root.toString(),Instant.now()));
        Path pkg=Files.createDirectories(Path.of("target/fengmotion-test-skill-packages").resolve(pkgId).toAbsolutePath());
        Files.writeString(pkg.resolve("SKILL.md"),"---\nname: step-integration-fixture\ndescription: test source steps\n---\n## Plan\nWrite a plan and await approval.\n## Continue\nRead the plan and write the next result.\n");
        var report=new SkillInventoryScanner().scan(pkg);
        packages.save(new SkillPackage(pkgId,"fixture","step-"+pkgId,null,"a".repeat(40),"",pkg.toString(),report.files().size(),Files.size(pkg.resolve("SKILL.md")),report,Instant.now()));
        var skill=catalog.list().stream().filter(s->pkgId.equals(s.packageId())).findFirst().orElseThrow();
        var spec=json.readTree("""
            {"schemaVersion":1,"purpose":"video","execution":"remotion","tracks":"none","roles":["workflow"],
             "inputs":[],"requirements":[],"steps":[
              {"id":"plan","title":"确认方向","instruction":"写方向小稿","sourceRef":"SKILL.md#L5-L6","checkpoint":true,"outputs":["plan.md"],"allowedWrites":["styles/plan.md"]},
              {"id":"next","title":"接着制作","instruction":"读取已确认的方向小稿","sourceRef":"SKILL.md#L7-L8","checkpoint":false,"outputs":["result.md"],"allowedWrites":["styles/next.md"]}],
             "reviewChecks":[{"id":"qa","label":"核对已确认方向","sourceRef":"SKILL.md#L5-L8"}],"outputs":[{"kind":"project","label":"工程"}]}
            """);
        var checked=integrations.check(skill.id(),integrations.save(skill.id(),new SkillIntegrationService.Save(0,spec)).revision());
        assertTrue(checked.executionReady());
        var workflow=json.createObjectNode().put("id",wid).put("name","步骤集成流程").put("projectId",pid).put("sourceSkillId",skill.id()).put("sourceIntegrationRevision",checked.revision());
        workflow.putObject("sourceSkillMeta").put("source",skill.source()).put("commitSha",skill.commitSha()).put("skillPath",skill.skillPath()).put("packageId",skill.packageId());
        documents.put("workflow",wid,pid,0,workflow,false);
        bindings.put(pid,new ProjectWorkflowBindingService.Request(wid,"步骤集成流程",skill.id()));
        AtomicInteger calls=new AtomicInteger();AtomicReference<Path> candidate=new AtomicReference<>();
        when(agent.run(any(),any(),any(),any(),any(),any(),any(),any())).thenAnswer(invocation->{
            Path workspace=invocation.getArgument(0);String prompt=invocation.getArgument(1),requestId=invocation.getArgument(6);
            assertEquals(original, Files.readString(workspace.resolve("prompt.original.md")).strip());
            assertEquals(original, Files.readString(root.resolve("prompt.original.md")).strip());
            candidate.set(workspace);int call=calls.incrementAndGet();String step=call==1?"plan":"next";
            assertTrue(prompt.contains(step));assertTrue(prompt.contains(call==1?"写方向小稿":"读取已确认的方向小稿"));assertNotEquals(root,workspace);
            if(call==2){
                try(var files=Files.walk(workspace.resolve(".fengmotion"))){
                    assertTrue(files.filter(Files::isRegularFile).filter(p->p.getFileName().toString().endsWith(".md")).anyMatch(p->{try{return Files.readString(p).contains("FIRST-STEP-CONTENT");}catch(Exception error){return false;}}),"confirmed file must be physically copied into next candidate");
                }
            }
            // Outside source-snapshot roots, to catch the closed-candidate loss regression.
            Path file=workspace.resolve("styles/"+step+".md");Files.createDirectories(file.getParent());Files.writeString(file,call==1?"FIRST-STEP-CONTENT":"SECOND-STEP-CONTENT");
            var progress=json.createObjectNode().put("requestId",requestId).put("integrationRevision",checked.revision()).put("stepId",step).put("state","ready");progress.putArray("artifacts").add("styles/"+step+".md");
            Files.writeString(workspace.resolve(".fengmotion/skill-progress.json"),progress.toString());
            return new CreateAgentRunner.AgentOutcome("步骤成果已准备",1,false,false,false,"before","after");
        });
        String base="/api/projects/"+pid+"/skill-workflow";
        var initial=read(base);assertEquals("pending",initial.path("steps").get(0).path("status").asText());
        assertFalse(Files.exists(root.resolve(".fengmotion/skill-workflow.json")),"GET must not initialize ledger on disk");
        var initialSummaries=read("/api/skill-workflows/summaries?projectIds="+pid+",missing-project-id");
        assertEquals(1,initialSummaries.path("items").size(),"unknown/unbound projects must be skipped without error");
        assertEquals("idle",initialSummaries.path("items").get(0).path("overallStatus").asText());
        assertEquals(2,initialSummaries.path("items").get(0).path("stepsTotal").asInt());
        assertEquals(0,initialSummaries.path("items").get(0).path("completedCount").asInt());
        assertFalse(initialSummaries.path("items").get(0).has("checkpointCount"));
        assertFalse(Files.exists(root.resolve(".fengmotion/skill-workflow.json")),"summaries must remain read-only");
        var run=json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",initial.path("revision").asLong()).put("integrationRevision",checked.revision()).put("stepId","plan").put("instruction","做一个简单片头");
        mvc.perform(post(base+"/run").contentType("application/json").content(run.deepCopy().put("integrationRevision",checked.revision()+1).toString())).andExpect(status().isConflict());
        assertEquals(0,calls.get());
        assertEquals(initialized, Files.exists(root.resolve("prompt.original.md")), "读取和被拒的提交不初始化需求");
        postOk(base+"/run",run);var waiting=awaitStatus(base,0,"completed");assertEquals(1,calls.get());assertFalse(Files.exists(candidate.get()));
        var waitingSummaries=read("/api/skill-workflows/summaries?projectIds="+pid);
        assertEquals("next",waitingSummaries.path("items").get(0).path("currentStepId").asText());
        postOk(base+"/run",run);assertEquals(1,calls.get(),"duplicate run must not start another model call");
        JsonNode artifact=waiting.path("steps").get(0).path("artifacts").get(0);assertNotNull(artifact);
        String text=mvc.perform(get(base+"/artifacts").param("stepId","plan").param("path",artifact.path("path").asText())).andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);assertEquals("FIRST-STEP-CONTENT",text);
        var done=waiting;
        assertFalse(done.path("steps").get(0).has("checkpoint"));
        assertEquals("pending",done.path("steps").get(1).path("status").asText());
        for (String route : java.util.List.of("/confirm", "/activate")) {
            mvc.perform(post(base+route).contentType("application/json").content("{}")).andExpect(status().isNotFound());
        }
        mvc.perform(get(base+"/candidate")).andExpect(status().isNotFound());
        assertEquals(1,calls.get());
        var next=run.deepCopy().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",done.path("revision").asLong()).put("stepId","next").put("instruction","继续下一步");
        postOk(base+"/run",next);var finished=awaitStatus(base,1,"completed");assertEquals(2,calls.get());assertEquals("completed",finished.path("steps").get(0).path("status").asText());
        assertEquals(0, read("/api/projects/" + pid + "/workflow/unsaved-replies").size());
        assertFalse(finished.path("canRender").asBoolean(),"missing film.config.json must keep canRender=false");
        assertTrue(finished.path("renderReadyReason").asText().contains("film.config.json"));
        Files.writeString(root.resolve("film.config.json"),"{\"width\":1920,\"height\":1080,\"fps\":30,\"durationInFrames\":90}");
        var doneSummaries=read("/api/skill-workflows/summaries?projectIds="+pid);
        assertEquals("completed",doneSummaries.path("items").get(0).path("overallStatus").asText());
        assertEquals(2,doneSummaries.path("items").get(0).path("completedCount").asInt());
        assertFalse(doneSummaries.path("items").get(0).path("canRender").asBoolean(),"changing root files after final step invalidates fingerprint until rerun");
        assertFalse(Files.exists(root.resolve("renders")),"steps must not create a rendered version");
        Path archived=root.resolve(artifact.path("path").asText());Files.writeString(archived,"CHANGED");
        var invalidated=read(base);assertEquals("needs_input",invalidated.path("steps").get(0).path("status").asText());assertEquals("stale",invalidated.path("steps").get(1).path("status").asText());
        String unchangedSource=Files.readString(root.resolve("src/index.tsx"));
        doAnswer(invocation->{
            Path workspace=invocation.getArgument(0);Files.writeString(workspace.resolve("src/index.tsx"),"export const Main=()=> 'not allowed in planning';");
            return new CreateAgentRunner.AgentOutcome("越界模拟",1,true,true,true,"before","after");
        }).when(agent).run(any(),any(),any(),any(),any(),any(),any(),any());
        postOk(base+"/run",run.deepCopy().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",invalidated.path("revision").asLong()));
        awaitStatus(base,0,"failed");
        assertEquals(unchangedSource,Files.readString(root.resolve("src/index.tsx")),"out-of-scope candidate must never overwrite the project");
    }

    @Test void skipOptionalStepIsIdempotentAndEffectiveAllowedProtectsCoreSources() throws Exception {
        var merged = com.fengmotion.server.creation.service.StepWriteGuard.effectiveAllowed(
                List.of(), List.of("public/poster.png 首帧海报", "evidence/audio-mix.json 混音报告", "src/index.tsx", "film.config.json"));
        assertTrue(merged.contains("public/poster.png"));
        assertTrue(merged.contains("evidence/audio-mix.json"));
        assertFalse(merged.contains("src/index.tsx"), "core src/ must never be auto-allowed from outputs");
        assertFalse(merged.contains("film.config.json"), "film.config.json must never be auto-allowed from outputs");

        String pid=UUID.randomUUID().toString(),pkgId=UUID.randomUUID().toString(),wid="wf-skip-"+pid;
        Path root=Files.createDirectories(Path.of("target/skill-api-integration/projects").resolve(pid).toAbsolutePath());
        Files.createDirectories(root.resolve("src"));Files.writeString(root.resolve("src/index.tsx"),"export const Main=()=>null;");
        Files.writeString(root.resolve("film.config.json"),"{\"width\":1920,\"height\":1080,\"fps\":30,\"durationInFrames\":90}");
        projects.save(new Project(pid,"跳过与引用夹具","general",null,root.toString(),Instant.now()));
        Path pkg=Files.createDirectories(Path.of("target/fengmotion-test-skill-packages").resolve(pkgId).toAbsolutePath());
        Files.writeString(pkg.resolve("SKILL.md"),"---\nname: skip-fixture\ndescription: test skip\n---\n## Step 1\nOptional style.\n## Step 2\nMain.\n");
        var report=new SkillInventoryScanner().scan(pkg);
        packages.save(new SkillPackage(pkgId,"fixture","skip-"+pkgId,null,"b".repeat(40),"",pkg.toString(),report.files().size(),Files.size(pkg.resolve("SKILL.md")),report,Instant.now()));
        var skill=catalog.list().stream().filter(s->pkgId.equals(s.packageId())).findFirst().orElseThrow();
        var spec=json.readTree("""
            {"schemaVersion":1,"purpose":"video","execution":"remotion","tracks":"none","roles":["workflow"],
             "inputs":[],"requirements":[],"steps":[
              {"id":"opt","title":"学一支视频的风格（仅在给了 reference.mp4 时）","instruction":"无参考可跳过","sourceRef":"SKILL.md#L5-L6","checkpoint":false,"outputs":["style.md"],"allowedWrites":["style.md"]},
              {"id":"final","title":"完成","instruction":"收尾","sourceRef":"SKILL.md#L7-L8","checkpoint":false,"outputs":["done.md"],"allowedWrites":["done.md"]}],
             "reviewChecks":[{"id":"qa","label":"核对跳过记录","sourceRef":"SKILL.md#L5-L8"}],"outputs":[{"kind":"project","label":"工程"}]}
            """);
        var checked=integrations.check(skill.id(),integrations.save(skill.id(),new SkillIntegrationService.Save(0,spec)).revision());
        var workflow=json.createObjectNode().put("id",wid).put("name","跳过测试流程").put("projectId",pid).put("sourceSkillId",skill.id()).put("sourceIntegrationRevision",checked.revision());
        workflow.putObject("sourceSkillMeta").put("source",skill.source()).put("commitSha",skill.commitSha()).put("skillPath",skill.skillPath()).put("packageId",skill.packageId());
        documents.put("workflow",wid,pid,0,workflow,false);
        bindings.put(pid,new ProjectWorkflowBindingService.Request(wid,"跳过测试流程",skill.id()));

        String base="/api/projects/"+pid+"/skill-workflow";
        var initial=read(base);
        // 不能越过前置跳第 2 步
        var badSkip=json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",initial.path("revision").asLong())
                .put("integrationRevision",checked.revision()).put("stepId","final").put("reason","试图越步");
        mvc.perform(post(base+"/skip").contentType("application/json").content(badSkip.toString())).andExpect(status().isConflict());

        // 跳过第 1 步并幂等重试
        var skip1=json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",initial.path("revision").asLong())
                .put("integrationRevision",checked.revision()).put("stepId","opt").put("reason","本项目没有提供参考视频");
        var after1=postOk(base+"/skip",skip1);
        assertEquals("completed",after1.path("steps").get(0).path("status").asText());
        assertEquals("本项目没有提供参考视频",after1.path("steps").get(0).path("skippedReason").asText());
        var retry1=postOk(base+"/skip",skip1);
        assertEquals(after1.path("revision").asLong(),retry1.path("revision").asLong(),"same skip requestId must be idempotent");

        // 跳过第 2 步后，因为项目根已有 film.config.json 且源码未变，canRender 应为 true
        var skip2=json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",after1.path("revision").asLong())
                .put("integrationRevision",checked.revision()).put("stepId","final").put("reason","仅验证收尾");
        var after2=postOk(base+"/skip",skip2);
        assertTrue(after2.path("canRender").asBoolean(),"all completed + film.config.json present => canRender=true");
        assertTrue(after2.path("renderReadyReason").isMissingNode() || after2.path("renderReadyReason").isNull());
    }

    @Test void unsavedRepliesRequireBothSessionAndUserMessage() throws Exception {
        String projectId = UUID.randomUUID().toString();
        Path root = Files.createDirectories(Path.of("target/skill-api-integration/projects").resolve(projectId).toAbsolutePath());
        projects.save(new Project(projectId, "补存测试", "general", null, root.toString(), Instant.now()));
        String endpoint = "/api/projects/" + projectId + "/workflow/unsaved-replies";
        for (String session : new String[]{null, "", "s1", "s2"}) {
            for (String user : new String[]{null, " ", "u1"}) {
                String id = UUID.randomUUID().toString();
                tasks.insert(id, projectId, session, user, "hash", "running", "working", "test");
                tasks.updateCompleted(id, "edited", "edited", "已完成", null, null, false);
            }
        }
        assertEquals(2, read(endpoint).size());
        var filtered = read(endpoint + "?sessionId=s1");
        assertEquals(1, filtered.size());
        assertEquals("u1", filtered.get(0).path("userMessageId").asText());
        tasks.updateSessionSaved(filtered.get(0).path("requestId").asText(), true);
        assertEquals(0, read(endpoint + "?sessionId=s1").size());
        assertEquals("s2", read(endpoint).get(0).path("sessionId").asText());
    }

    @Test void boundWorkflowDocumentIsProtectedFromDeleteAndCrossProjectMove() throws Exception {
        String pid=UUID.randomUUID().toString(),other=UUID.randomUUID().toString(),wid="wf-guard-"+pid;
        Path root=Files.createDirectories(Path.of("target/skill-api-integration/projects").resolve(pid).toAbsolutePath());
        Path otherRoot=Files.createDirectories(Path.of("target/skill-api-integration/projects").resolve(other).toAbsolutePath());
        projects.save(new Project(pid,"绑定保护来源","general",null,root.toString(),Instant.now()));
        projects.save(new Project(other,"绑定保护目标","general",null,otherRoot.toString(),Instant.now()));
        var wf=json.createObjectNode().put("id",wid).put("name","流程").put("projectId",pid);
        var doc=documents.put("workflow",wid,pid,0,wf,false);
        Files.createDirectories(root.resolve(".fengmotion"));
        var binding=json.createObjectNode().put("workflowId",wid).put("workflowName","流程")
                .put("skillId","00000000-0000-4000-8000-000000000001.0123456789ab").put("name","技能")
                .put("source","a/b").put("commitSha","a".repeat(40)).put("skillPath","SKILL.md")
                .put("packageId","00000000-0000-4000-8000-000000000001").put("boundAt",Instant.now().toString());
        Files.writeString(root.resolve(".fengmotion/workflow-binding.json"),binding.toString());
        String path="/api/local-documents/workflow/"+wid;
        var update=json.createObjectNode().put("projectId",pid).put("expectedRevision",doc.revision()).put("deleted",false)
                .set("data",wf.deepCopy().put("name","改名"));
        mvc.perform(put(path).contentType(org.springframework.http.MediaType.APPLICATION_JSON).content(update.toString()))
                .andExpect(status().isOk());
        var move=json.createObjectNode().put("projectId",other).put("expectedRevision",doc.revision()+1).put("deleted",false)
                .set("data",wf.deepCopy());
        mvc.perform(put(path).contentType(org.springframework.http.MediaType.APPLICATION_JSON).content(move.toString()))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error.code").value("workflow_binding_referenced"));
        var remove=json.createObjectNode().put("projectId",pid).put("expectedRevision",doc.revision()+1).put("deleted",true)
                .set("data",wf.deepCopy());
        mvc.perform(put(path).contentType(org.springframework.http.MediaType.APPLICATION_JSON).content(remove.toString()))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error.code").value("workflow_binding_referenced"));
        var stored=documents.find("workflow",wid).orElseThrow();
        assertEquals(pid,stored.projectId());
        assertFalse(stored.deleted());
        assertEquals("改名",stored.data().path("name").asText());
        Files.delete(root.resolve(".fengmotion/workflow-binding.json"));
        mvc.perform(put(path).contentType(org.springframework.http.MediaType.APPLICATION_JSON).content(remove.toString()))
                .andExpect(status().isOk());
        assertTrue(documents.find("workflow",wid).orElseThrow().deleted());
    }
    private JsonNode read(String path)throws Exception{return json.readTree(mvc.perform(get(path)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8));}
    private JsonNode postOk(String path,JsonNode data)throws Exception{return json.readTree(mvc.perform(post(path).contentType("application/json").content(data.toString())).andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8));}
    private JsonNode awaitStatus(String path,int index,String wanted)throws Exception{
        long until=System.nanoTime()+java.util.concurrent.TimeUnit.SECONDS.toNanos(15);JsonNode last=null;
        while(System.nanoTime()<until){last=read(path);String state=last.path("steps").get(index).path("status").asText();if(wanted.equals(state))return last;if(List.of("failed","cancelled","needs_input").contains(state))fail(last.toPrettyString());Thread.sleep(25);}
        fail("Timed out: "+last);return null;
    }
}
