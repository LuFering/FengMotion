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
  assertTrue(block.contains("paper-style"));assertTrue(block.contains("library.mjs"));assertFalse(block.contains("library.mjs read"));assertFalse(block.contains("--out "));assertTrue(block.contains("不替代主工作流"));
  assertTrue(Files.isRegularFile(root.resolve(".fengmotion/tools/library.mjs")));
  assertTrue(SkillBrief.instructionBlock(plan).contains("辅助参考不改变主流程绑定"));
 }
 @Test void skillsOffRoundDoesNotRetrieveSkills()throws Exception{
  Files.writeString(root.resolve("prompt.original.md"),"深夜都市爱情 MV");
  var index=mock(SemanticIndex.class);
  when(index.search("深夜都市爱情 MV",CreationReferenceService.NO_SKILL_KINDS,CreationReferenceService.DEFAULT_LIMIT)).thenReturn(new RetrievalResult(RetrievalResult.Status.SUCCESS_WITH_HITS,"深夜都市爱情 MV",CreationReferenceService.NO_SKILL_KINDS,List.of(new SemanticIndex.Hit("capability","lemo:rain-night",0,"雨夜光影",.7))));
  String block=new CreationReferenceService(index).resolveCandidates(root,"深夜都市爱情 MV",true);
  verify(index).search("深夜都市爱情 MV",CreationReferenceService.NO_SKILL_KINDS,CreationReferenceService.DEFAULT_LIMIT);
  assertFalse(CreationReferenceService.NO_SKILL_KINDS.contains("skill"));
  assertTrue(block.contains("lemo:rain-night"));
  assertTrue(block.contains("capability、technique"));assertFalse(block.contains("--kinds capability,skill"));
  assertTrue(block.contains("不用技能"));assertFalse(block.contains("本轮选定技能"));
  assertTrue(Files.readString(root.resolve(CreationReferenceService.RETRIEVAL_LOG)).contains("范围：capability、technique"));
 }
 @Test void skillsOffNarrativeQueryDoesNotRegexFilterCardsAndExcludesSkillKind()throws Exception{
  String query="用这首歌做一段有电影感、完全不像 PPT 和简笔画的雨夜叙事 MV";
  var index=mock(SemanticIndex.class);
  when(index.search(anyString(),eq(CreationReferenceService.NO_SKILL_KINDS),eq(CreationReferenceService.DEFAULT_LIMIT))).thenReturn(
          new RetrievalResult(RetrievalResult.Status.SUCCESS_WITH_HITS,query,CreationReferenceService.NO_SKILL_KINDS,List.of(
                  new SemanticIndex.Hit("capability","shotcraft:brand-ink-open",0,"品牌开场卡片",.65),
                  new SemanticIndex.Hit("capability","shotcraft:collab-cursor-moves",0,"协作光标演示",.62),
                  new SemanticIndex.Hit("capability","lemo:guide-director",0,"导演视觉指南",.58))));
  String block=new CreationReferenceService(index).resolveCandidates(root,query+"\n\n必须满足的具体项（从用户原话逐字提取）：\n- 画幅 16:9",true);
  assertTrue(block.contains("shotcraft:brand-ink-open"),"已移除硬编码题材正则过滤，交由检索与模型判断");
  assertTrue(block.contains("shotcraft:collab-cursor-moves"));
  assertTrue(block.contains("lemo:guide-director"));
  assertFalse(CreationReferenceService.NO_SKILL_KINDS.contains("skill"));
 }
 @Test void skillsOffPromoQueryRetainsShotcraftCards()throws Exception{
  String query="做一段 SaaS 产品宣传片数据可视化看板开场";
  var index=mock(SemanticIndex.class);
  when(index.search(query,CreationReferenceService.NO_SKILL_KINDS,CreationReferenceService.DEFAULT_LIMIT)).thenReturn(
          new RetrievalResult(RetrievalResult.Status.SUCCESS_WITH_HITS,query,CreationReferenceService.NO_SKILL_KINDS,List.of(
                  new SemanticIndex.Hit("capability","shotcraft:dataviz-landscape-open",0,"数据看板开场",.75))));
  String block=new CreationReferenceService(index).resolveCandidates(root,query,true);
  assertTrue(block.contains("shotcraft:dataviz-landscape-open"));
 }
 @Test void searchQueryStripsDraftAndWorkspaceBoilerplateWhenSkillsOff()throws Exception{
  String decorated="深夜都市爱情 MV，纯代码绘制"+ProjectCreationService.DRAFT_WORKFLOW_NOTE
          +"\n你当前直接在项目根目录工作，所有源码、笔记、音频、歌词及技能工作目录（如 mv/、styles/、sketches/）的改动都会就地持久保留。";
  assertEquals("深夜都市爱情 MV，纯代码绘制",CreationReferenceService.searchQuery(root,decorated));
 }
 @Test void externalSkillFlowStillInstallsLibraryToolWithoutRetrieval(){
  var index=mock(SemanticIndex.class);
  new CreationReferenceService(index).ensureTool(root);
  assertTrue(Files.isRegularFile(root.resolve(".fengmotion/tools/library.mjs")));
  verifyNoInteractions(index);
 }
 @Test void defaultWorkflowAndDirectWorkspaceBoilerplateAreStrippedFromQueryAndUserWords()throws Exception{
  Files.writeString(root.resolve("prompt.original.md"),"深海光缆短片");
  var defaultSkill=new SkillCatalog.AvailableSkill("fm-prompt-first","fm-prompt-first","fm-prompt-first","1","内置通用工作流","Prompt-first 导演闭环","fm-prompt-first/SKILL.md","main",true,1,true);
  var defaultPlan=new SkillBrief.Plan(SkillBrief.Mode.DEFAULT,defaultSkill,List.of(defaultSkill));
  String decorated="光缆颜色再冷一点"
          +SkillBrief.instructionBlock(defaultPlan)
          +"\n\n## 技能接入说明\n按原始 SKILL.md 推进。"
          +"\n你当前直接在项目根目录工作，源码与笔记改动会就地持久保留。";
  assertEquals("深海光缆短片\n光缆颜色再冷一点",CreationReferenceService.searchQuery(root,decorated));
  assertEquals("光缆颜色再冷一点",CreateAgentRunner.userWords(decorated));
 }
 @Test void createAgentRunnerInstallsLibraryToolWithoutAutoSemanticRetrieval()throws Exception{
  Files.writeString(root.resolve("prompt.original.md"),"做一个 10 秒产品开场");
  var index=mock(SemanticIndex.class);
  var refs=spy(new CreationReferenceService(index));
  var launcher=mock(com.fengmotion.server.harness.client.DshLauncher.class);
  var nativeHarnesses=mock(com.fengmotion.server.harness.client.NativeHarnesses.class);
  var harnesses=mock(com.fengmotion.server.harness.service.HarnessService.class);
  var props=new com.fengmotion.server.harness.config.HarnessProperties();
  var mapper=new com.fasterxml.jackson.databind.ObjectMapper();
  var progressStore=new com.fengmotion.server.creation.store.CreationProgressStore();
  var runner=new CreateAgentRunner(refs,launcher,nativeHarnesses,harnesses,props,mapper,progressStore,null);
  var capturedPrompt=new java.util.concurrent.atomic.AtomicReference<String>();
  when(nativeHarnesses.runCreationSessionLazy(any(),any(),anyString(),any(),anyList(),any(),any(),any(),any(),any(),any(),any()))
          .thenAnswer(inv->{
           java.util.function.Supplier<String> full=inv.getArgument(3);
           capturedPrompt.set(full.get());
           return new com.fengmotion.server.harness.client.NativeHarnesses.RunResult("完成","s-1",false);
          });
  var sel=new com.fengmotion.server.harness.client.NativeHarnesses.Selection("codex","gpt-5","medium");
  runner.run(root,"做一个 10 秒产品开场",ResourceContextBuilder.ResourceContext.EMPTY,null,"p1","sess-1","req-1",sel);
  assertTrue(Files.isRegularFile(root.resolve(".fengmotion/tools/library.mjs")));
  verify(refs).ensureTool(root);
  verify(refs,never()).resolveCandidates(any(),any(),anyBoolean());
  verifyNoInteractions(index);
  assertFalse(capturedPrompt.get().contains("可选参考（按本轮需求召回"));
 }
}
