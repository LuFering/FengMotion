package com.fengmotion.server.creation.skillworkflow;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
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
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class SkillWorkflowApiIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired ProjectRepository projects;
    @Autowired SkillPackageRepository packages;
    @Autowired SkillCatalog catalog;
    @Autowired SkillIntegrationService integrations;
    @Autowired ProjectWorkflowBindingService bindings;
    @Autowired LocalStateStore documents;
    @MockBean CreateAgentRunner agent;

    @Test void realCandidateArtifactsSurviveAndConfirmedInputIsReadableByTheNextStep() throws Exception {
        String pid=UUID.randomUUID().toString(),pkgId=UUID.randomUUID().toString(),wid="wf-step-"+pid;
        Path root=Files.createDirectories(Path.of("target/skill-api-integration/projects").resolve(pid).toAbsolutePath());
        Files.createDirectories(root.resolve("src"));Files.writeString(root.resolve("src/index.tsx"),"export const Main=()=>null;");
        Files.writeString(root.resolve("AGENTS.md"),"Make only the requested step.");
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
        var run=json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",initial.path("revision").asLong()).put("integrationRevision",checked.revision()).put("stepId","plan").put("instruction","做一个简单片头");
        mvc.perform(post(base+"/run").contentType("application/json").content(run.deepCopy().put("integrationRevision",checked.revision()+1).toString())).andExpect(status().isConflict());
        assertEquals(0,calls.get());
        postOk(base+"/run",run);var waiting=awaitStatus(base,0,"awaiting_confirmation");assertEquals(1,calls.get());assertFalse(Files.exists(candidate.get()));
        postOk(base+"/run",run);assertEquals(1,calls.get(),"duplicate run must not start another model call");
        JsonNode artifact=waiting.path("steps").get(0).path("artifacts").get(0);assertNotNull(artifact);
        String text=mvc.perform(get(base+"/artifacts").param("stepId","plan").param("path",artifact.path("path").asText())).andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);assertEquals("FIRST-STEP-CONTENT",text);
        var confirm=json.createObjectNode().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",waiting.path("revision").asLong()).put("integrationRevision",checked.revision()).put("stepId","plan");
        var done=postOk(base+"/confirm",confirm);postOk(base+"/confirm",confirm);assertEquals(1,calls.get(),"confirm does not call a model");
        var next=run.deepCopy().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",done.path("revision").asLong()).put("stepId","next").put("instruction","继续下一步");
        postOk(base+"/run",next);var finished=awaitStatus(base,1,"completed");assertEquals(2,calls.get());assertEquals("completed",finished.path("steps").get(0).path("status").asText());
        assertFalse(Files.exists(root.resolve("renders")),"steps must not create a rendered version");
        Path archived=root.resolve(artifact.path("path").asText());Files.writeString(archived,"CHANGED");
        var invalidated=read(base);assertEquals("needs_input",invalidated.path("steps").get(0).path("status").asText());assertEquals("stale",invalidated.path("steps").get(1).path("status").asText());
        mvc.perform(post(base+"/confirm").contentType("application/json").content(confirm.toString())).andExpect(status().isConflict());
        String unchangedSource=Files.readString(root.resolve("src/index.tsx"));
        doAnswer(invocation->{
            Path workspace=invocation.getArgument(0);Files.writeString(workspace.resolve("src/index.tsx"),"export const Main=()=> 'not allowed in planning';");
            return new CreateAgentRunner.AgentOutcome("越界模拟",1,true,true,true,"before","after");
        }).when(agent).run(any(),any(),any(),any(),any(),any(),any(),any());
        postOk(base+"/run",run.deepCopy().put("requestId",UUID.randomUUID().toString()).put("expectedRevision",invalidated.path("revision").asLong()));
        awaitStatus(base,0,"failed");
        assertEquals(unchangedSource,Files.readString(root.resolve("src/index.tsx")),"out-of-scope candidate must never overwrite the project");
    }
    private JsonNode read(String path)throws Exception{return json.readTree(mvc.perform(get(path)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8));}
    private JsonNode postOk(String path,JsonNode data)throws Exception{return json.readTree(mvc.perform(post(path).contentType("application/json").content(data.toString())).andExpect(status().isOk()).andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8));}
    private JsonNode awaitStatus(String path,int index,String wanted)throws Exception{
        long until=System.nanoTime()+java.util.concurrent.TimeUnit.SECONDS.toNanos(15);JsonNode last=null;
        while(System.nanoTime()<until){last=read(path);String state=last.path("steps").get(index).path("status").asText();if(wanted.equals(state))return last;if(List.of("failed","cancelled","needs_input").contains(state))fail(last.toPrettyString());Thread.sleep(25);}
        fail("Timed out: "+last);return null;
    }
}
