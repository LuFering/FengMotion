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
}
