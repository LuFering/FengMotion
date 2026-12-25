package com.fengmotion.server.creation.service;
import static org.junit.jupiter.api.Assertions.*;
import java.nio.file.*;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.skill.domain.SkillIntegration;
class SkillStepProgressTest {
 @TempDir Path root;
 final ObjectMapper json=new ObjectMapper();
 @Test void waitingStepStopsRenderEvenWhenSourceWasEdited()throws Exception{
  var spec=json.readTree("{\"steps\":[{\"id\":\"style\",\"checkpoint\":true}]}");
  var integration=new SkillIntegration("skill",2,"checked",null,spec,List.of(),true,null);
  Files.createDirectories(root.resolve(".fengmotion"));Files.createDirectories(root.resolve("public"));Files.writeString(root.resolve("public/sample.txt"),"sample");
  Files.writeString(root.resolve(".fengmotion/skill-progress.json"),"{\"integrationRevision\":2,\"stepId\":\"style\",\"state\":\"awaiting_user\",\"artifacts\":[\"public/sample.txt\"]}");
  var state=SkillStepProgress.validate(root,integration);assertEquals("awaiting_user",state.path("state").asText());
  var outcome=new CreateAgentRunner.AgentOutcome("先看看样图",1,true,true,true,"a","b",null,0,List.of(),null,null,true);
  assertTrue(ProjectCreationService.endsAsAskRound(outcome,false));
  Files.delete(root.resolve(".fengmotion/skill-progress.json"));
  assertEquals("working",SkillStepProgress.validate(root,integration).path("state").asText());
  Files.writeString(root.resolve(".fengmotion/skill-progress.json"),"{\"integrationRevision\":2,\"stepId\":\"style\",\"state\":\"working\",\"artifacts\":[\"public/sample.txt\"]}");
  assertEquals("working",SkillStepProgress.validate(root,integration).path("state").asText());
  Files.delete(root.resolve("public/sample.txt"));assertThrows(RuntimeException.class,()->SkillStepProgress.validate(root,integration));
 }

 @Test void legacyCheckpointMetadataDoesNotBlockProgress() throws Exception {
  var spec = json.readTree("""
    {"steps":[
      {"id":"s0-setup","title":"准备环境","checkpoint":true},
      {"id":"s1-listen","title":"听懂这首歌","checkpoint":true},
      {"id":"s2-style","title":"定画风","checkpoint":true},
      {"id":"s7-review","title":"交片前自检","checkpoint":false}
    ]}""");
  var integration = new SkillIntegration("skill", 6, "checked", null, spec, List.of(), true, null);
  Files.createDirectories(root.resolve(".fengmotion/integrations"));
  Files.createDirectories(root.resolve("mv"));
  Files.writeString(root.resolve("mv/index.html"), "<html></html>");

  Files.writeString(root.resolve(".fengmotion/skill-progress.json"),
    "{\"integrationRevision\":6,\"stepId\":\"s7-review\",\"state\":\"ready\",\"artifacts\":[\"mv/index.html\"]}");
  assertEquals("s7-review", SkillStepProgress.validate(root, integration).path("stepId").asText());
  Files.writeString(root.resolve(".fengmotion/skill-progress.json"),
    "{\"integrationRevision\":6,\"stepId\":\"s1-listen\",\"state\":\"awaiting_user\",\"artifacts\":[\"mv/index.html\"]}");
  var ok = SkillStepProgress.validate(root, integration);
  assertEquals("s1-listen", ok.path("stepId").asText());
 }

 @Test void naturalModeExpandsDirectoryArtifactsAndSkipsMissingWithoutDroppingProgress() throws Exception {
  var spec = json.readTree("{\"steps\":[{\"id\":\"s5-sketches\",\"title\":\"先出草图\",\"checkpoint\":true}]}");
  var integration = new SkillIntegration("skill", 6, "checked", null, spec, List.of(), true, null);
  Files.createDirectories(root.resolve(".fengmotion"));
  Files.createDirectories(root.resolve("sketches"));
  Files.writeString(root.resolve("storyboard.png"), "png");
  Files.writeString(root.resolve("sketches/01.png"), "p1");
  Files.writeString(root.resolve("sketches/02.png"), "p2");
  Files.writeString(root.resolve(".fengmotion/skill-progress.json"),
    "{\"integrationRevision\":6,\"stepId\":\"s5-sketches\",\"state\":\"awaiting_user\",\"artifacts\":[\"storyboard.png\",\"sketches/\",\"missing.json\"]}");

  var validated = SkillStepProgress.validate(root, integration, false);
  assertNotNull(validated);
  assertEquals("s5-sketches", validated.path("stepId").asText());
  assertEquals("awaiting_user", validated.path("state").asText());
  var artifacts = new java.util.ArrayList<String>();
  validated.path("artifacts").forEach(n -> artifacts.add(n.asText()));
  assertTrue(artifacts.contains("storyboard.png"));
  assertTrue(artifacts.contains("sketches/01.png"));
  assertTrue(artifacts.contains("sketches/02.png"));
  assertFalse(artifacts.contains("missing.json"));
 }
}
