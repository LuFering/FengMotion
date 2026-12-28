package com.fengmotion.server.creation.service;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import java.nio.file.*;
import java.time.Instant;
import java.util.Optional;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.project.service.*;
import com.fengmotion.server.render.service.ProjectFilmRenderer;
class SkillIntegrationRuntimeServiceTest {
 @TempDir Path root;
 @Test void importedSkillWithoutGeneratedPageIsNotMisreportedAsFailedRuntime()throws Exception{
  Files.createDirectories(root.resolve(".fengmotion"));
  String id="11111111-1111-4111-8111-111111111111.123456abcdef";
  Files.writeString(root.resolve(".fengmotion/workflow-binding.json"),"{\"workflowId\":\"wf\",\"workflowName\":\"name\",\"skillId\":\""+id+"\",\"name\":\"skill\",\"source\":\"a/b\",\"commitSha\":\"hash\",\"skillPath\":\"SKILL.md\",\"packageId\":\"11111111-1111-4111-8111-111111111111\",\"boundAt\":\"2026-11-28T00:00:00Z\"}");
  var projects=mock(ProjectRepository.class);when(projects.findById("p")).thenReturn(Optional.of(new Project("p","name",null,null,root.toString(),Instant.now())));
  var renderer=mock(ProjectFilmRenderer.class);
  var service=new SkillIntegrationRuntimeService(projects,new ProjectOperationLock(),mock(ProjectWorkflowBindingService.class),new ProjectSourceSnapshots(),new ProjectFilmConfig(new ObjectMapper()),renderer,new ObjectMapper());
  var result=service.check("p");assertEquals("not-generated",result.path("state").asText());assertFalse(result.path("qualityVerified").asBoolean());verifyNoInteractions(renderer);
 }
}
