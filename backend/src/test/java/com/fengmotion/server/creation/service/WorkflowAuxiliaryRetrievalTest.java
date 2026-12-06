package com.fengmotion.server.creation.service;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import java.nio.file.*;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import com.fengmotion.server.skill.service.SkillCatalog;
import com.fengmotion.server.retrieval.SemanticIndex;
import com.fengmotion.server.retrieval.RetrievalResult;
class WorkflowAuxiliaryRetrievalTest {
 @TempDir Path root;
 @Test void selectedWorkflowKeepsAuxiliaryRetrievalAndDoesNotPolluteQueryWithSkillInstructions()throws Exception{
  Files.writeString(root.resolve("prompt.original.md"),"介绍咖啡因，像杂志一样排版");
  var chosen=new SkillCatalog.AvailableSkill("p.x","p","any/video","rev","主流程","做视频","SKILL.md","main",true,1,false);
  var plan=new SkillBrief.Plan(SkillBrief.Mode.FORCED,chosen,List.of(chosen));
  String user="标题更清楚一点";
  String instruction=user+SkillBrief.instructionBlock(plan);
  String query=CreationReferenceService.searchQuery(root,instruction);
  assertEquals("介绍咖啡因，像杂志一样排版\n标题更清楚一点",query);
  var index=mock(SemanticIndex.class);
  when(index.search(query,CreationReferenceService.DEFAULT_KINDS,CreationReferenceService.DEFAULT_LIMIT)).thenReturn(new RetrievalResult(RetrievalResult.Status.SUCCESS_WITH_HITS,query,List.of("skill"),List.of(new SemanticIndex.Hit("skill","paper-style",0,"纸张排版风格",.8))));
  String block=new CreationReferenceService(index).resolveCandidates(root,instruction);
  assertTrue(block.contains("paper-style"));assertTrue(block.contains("library.mjs read"));assertTrue(block.contains("不替代主工作流"));
  assertTrue(Files.isRegularFile(root.resolve(".fengmotion/tools/library.mjs")));
  assertTrue(SkillBrief.instructionBlock(plan).contains("不是辅助能力白名单"));
 }
 @Test void externalSkillFlowStillInstallsLibraryToolWithoutRetrieval(){
  var index=mock(SemanticIndex.class);
  new CreationReferenceService(index).ensureTool(root);
  assertTrue(Files.isRegularFile(root.resolve(".fengmotion/tools/library.mjs")));
  verifyNoInteractions(index);
 }
}
