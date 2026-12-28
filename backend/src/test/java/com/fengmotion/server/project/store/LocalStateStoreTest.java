package com.fengmotion.server.project.store;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;
import static org.junit.jupiter.api.Assertions.*;
class LocalStateStoreTest {
 @TempDir Path dir;
 LocalStateStore store(){var store=new LocalStateStore(new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:"+dir.resolve("records.db"))),new ObjectMapper());store.init();return store;}
 @Test void oldDelegationsMigrateOnceBeforeRecovery(){
  store();
  var jdbc=new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:"+dir.resolve("records.db")));
  jdbc.update("INSERT INTO local_documents VALUES('bot-task','legacy','p',7,?,0,'now')", "{\"state\":\"running\"}");
  var migrated=store().find("bot-task","legacy").orElseThrow();
  assertEquals("interrupted",migrated.data().path("state").asText());
  assertEquals(8,migrated.revision());
  assertEquals(8,store().find("bot-task","legacy").orElseThrow().revision());
  assertEquals(0,jdbc.queryForObject("SELECT COUNT(*) FROM local_documents WHERE namespace='bot-task'",Integer.class));
 }
 @Test void filteredJobListsDoNotReadOtherNamespacesOrDeletedDocuments(){
  var store=store();var data=new ObjectMapper().createObjectNode();
  store.put("workbench-job","first","project",0,data,false);
  store.put("workbench-job","other","another-project",0,data,false);
  store.put("workbench-job","deleted","project",0,data,true);
  store.put("workflow","unrelated","project",0,data,false);
  assertEquals(1,store.list("workbench-job","project",100).size());
  assertEquals("first",store.list("workbench-job","project",100).getFirst().id());
  assertThrows(ApiException.class,()->store.list("workbench-job","project",0));
 }
 @Test void restartInterruptsOnlyUnfinishedDelegationsAndKeepsTheirProjectAndCandidates(){
  var initial=store();
  for (String state : java.util.List.of("queued","running","cancelling","delivered","applied","awaiting_info")) {
   var row=new ObjectMapper().createObjectNode().put("state",state).put("summary","旧状态");
   if (state.equals("delivered")) row.put("snapshot","candidate");
   initial.put("bot-task",state,"project",0,row,false);
  }
  var restarted=store();
  assertTrue(restarted.list("bot-task","another",100).isEmpty());
  for (var doc : restarted.list("bot-task","project",100)) {
   boolean active=java.util.Set.of("queued","running","cancelling").contains(doc.id());
   assertEquals(active ? "interrupted" : doc.id(),doc.data().path("state").asText());
   assertEquals(active,doc.data().has("error"));
   if (active) assertEquals(doc.updatedAt(),doc.data().path("updatedAt").asText());
   if (doc.id().equals("delivered")) assertEquals("candidate",doc.data().path("snapshot").asText());
  }
 }
 @Test void durableVersionsRetriesConflictsAndTombstones()throws Exception{
  var s=store();var json=new ObjectMapper();var first=s.put("workflow","a","p",0,json.readTree("{\"name\":\"旧\"}"),false);
  assertEquals(1,first.revision());assertEquals(1,s.put("workflow","a","p",0,first.data(),false).revision());
  var newer=s.put("workflow","a","p",1,json.readTree("{\"name\":\"新\"}"),false);assertEquals(2,newer.revision());
  assertThrows(ApiException.class,()->s.put("workflow","a","p",1,first.data(),false));
  assertEquals("新",store().list().getFirst().data().get("name").asText());
  s.put("workflow","a","p",2,newer.data(),true);assertTrue(store().list().getFirst().deleted());
 }
 @Test void namespacesAreValidatedAndSameIdDifferentKindsStaySeparate(){
  var s=store();var data=new ObjectMapper().createObjectNode();
  assertThrows(ApiException.class,()->s.put("arbitrary","a",null,0,data,false));
  s.put("workflow","a",null,0,data,false);s.put("workflow-run","a",null,0,data,false);assertEquals(2,s.list().size());
 }
 @Test void payloadLimitCountsUtf8BytesAndRejectsNegativeRevision(){
  var store=store();var json=new ObjectMapper();
  org.springframework.test.util.ReflectionTestUtils.setField(store,"maxBytes",20);
  assertThrows(ApiException.class,()->store.put("workflow","too-large",null,0,json.createObjectNode().put("text","中文中文中文"),false));
  assertThrows(ApiException.class,()->store.put("workflow","negative",null,-1,json.createObjectNode(),false));
 }
 @Test void publicDocumentQueriesDoNotDeserializeBrokenInternalJobRows(){
  var store=store();var data=new ObjectMapper().createObjectNode();
  store.put("workflow","visible",null,0,data,false);
  store.put("source-render-request","internal","project",0,data,false);
  var jdbc=new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:"+dir.resolve("records.db")));
  jdbc.update("UPDATE local_documents SET data='invalid-json' WHERE document_id='internal'");
  assertEquals("visible",store.listNamespaces(java.util.Set.of("workflow")).getFirst().id());
 }
 @Test void paginationUsesStableKeysKeepsTombstonesAndBindsFilters(){
  var store=store();var data=new ObjectMapper().createObjectNode();
  store.put("workflow","a","project",0,data,false);
  store.put("workflow","b","project",0,data,true);
  store.put("workflow","c","project",0,data,false);
  store.put("workflow","other","different",0,data,false);
  store.put("workbench-job","private","project",0,data,false);
  var names=java.util.Set.of("workflow");
  var first=store.page(names,"project",null,1);
  assertEquals("a",first.items().getFirst().id());
  store.put("workflow","0-new","project",0,data,false);
  var second=store.page(names,"project",first.nextCursor(),1);
  assertEquals("b",second.items().getFirst().id());assertTrue(second.items().getFirst().deleted());
  var third=store.page(names,"project",second.nextCursor(),1);
  assertEquals("c",third.items().getFirst().id());assertNull(third.nextCursor());
  assertThrows(ApiException.class,()->store.page(names,"different",first.nextCursor(),1));
  assertThrows(ApiException.class,()->store.page(java.util.Set.of("review"),"project",first.nextCursor(),1));
  assertThrows(ApiException.class,()->store.page(names,"project","not-base64!",1));
  assertThrows(ApiException.class,()->store.page(names,"project",null,201));
  String missingNamespace=java.util.Base64.getUrlEncoder().encodeToString("{\"id\":\"a\",\"filter\":[\"workflow\"],\"projectId\":\"project\"}".getBytes(java.nio.charset.StandardCharsets.UTF_8));
  assertThrows(ApiException.class,()->store.page(names,"project",missingNamespace,1));
 }
 @Test void paginationBoundsPayloadBytesAndDoesNotParseTheLookaheadRow(){
  var store=store();var data=new ObjectMapper().createObjectNode().put("text","x".repeat(40));
  store.put("workflow","a",null,0,data,false);
  store.put("workflow","b",null,0,data,false);
  store.put("workflow","c",null,0,data,false);
  org.springframework.test.util.ReflectionTestUtils.setField(store,"maxBytes",60);
  var first=store.page(java.util.Set.of("workflow"),null,null,100);
  assertEquals(1,first.items().size());assertNotNull(first.nextCursor());
  var second=store.page(java.util.Set.of("workflow"),null,first.nextCursor(),100);
  assertEquals("b",second.items().getFirst().id());
  var jdbc=new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:"+dir.resolve("records.db")));
  jdbc.update("UPDATE local_documents SET data='invalid-json' WHERE document_id='b'");
  assertEquals(1,store.page(java.util.Set.of("workflow"),null,null,1).items().size());
  assertEquals("document_corrupt",assertThrows(ApiException.class,()->store.page(java.util.Set.of("workflow"),null,first.nextCursor(),1)).getCode());
 }

 @Test void referencedWorkflowDocumentCannotBeDeletedOrMovedToAnotherProject() throws Exception {
  var store=store();
  var projects=org.mockito.Mockito.mock(com.fengmotion.server.project.store.ProjectRepository.class);
  var projectA=new com.fengmotion.server.project.domain.Project("a","a",null,null,Files.createDirectory(dir.resolve("a")).toString(),Instant.now());
  var projectB=new com.fengmotion.server.project.domain.Project("b","b",null,null,Files.createDirectory(dir.resolve("b")).toString(),Instant.now());
  org.mockito.Mockito.when(projects.findById("a")).thenReturn(Optional.of(projectA));
  org.mockito.Mockito.when(projects.findById("b")).thenReturn(Optional.of(projectB));
  var controller=new com.fengmotion.server.project.api.LocalStateController(store,new com.fengmotion.server.project.service.ProjectOperationLock(),projects);
  var guard=org.mockito.Mockito.mock(com.fengmotion.server.project.domain.WorkflowBindingReferenceGuard.class);
  org.mockito.Mockito.when(guard.referencesWorkflow("a","wf-1")).thenReturn(true);
  controller.setBindingGuard(guard);
  var json=new ObjectMapper();
  var data=json.createObjectNode().put("id","wf-1").put("name","流程").put("projectId","a");
  var saved=controller.put("workflow","wf-1",new com.fengmotion.server.project.api.LocalStateController.Write("a",0,data,false));
  assertEquals(1,saved.revision());
  var updated=data.deepCopy().put("name","改名");
  controller.put("workflow","wf-1",new com.fengmotion.server.project.api.LocalStateController.Write("a",1,updated,false));

  var move=assertThrows(ApiException.class,()->controller.put("workflow","wf-1",
          new com.fengmotion.server.project.api.LocalStateController.Write("b",2,updated,false)));
  assertEquals("workflow_binding_referenced",move.getCode());
  assertEquals("a",store.find("workflow","wf-1").orElseThrow().projectId());
  var remove=assertThrows(ApiException.class,()->controller.put("workflow","wf-1",
          new com.fengmotion.server.project.api.LocalStateController.Write("a",2,updated,true)));
  assertEquals("workflow_binding_referenced",remove.getCode());
  assertFalse(store.find("workflow","wf-1").orElseThrow().deleted());

  // 解绑后引用核对为 false，才允许移动或删除。
  org.mockito.Mockito.when(guard.referencesWorkflow("a","wf-1")).thenReturn(false);
  controller.put("workflow","wf-1",new com.fengmotion.server.project.api.LocalStateController.Write("b",2,updated,false));
  assertEquals("b",store.find("workflow","wf-1").orElseThrow().projectId());
 }
}
