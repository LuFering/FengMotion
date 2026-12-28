package com.fengmotion.server.creation.skillworkflow;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.creation.domain.CreationSessionAccess;
import com.fengmotion.server.creation.service.CreationJobs;
import com.fengmotion.server.creation.service.ProjectCreationService;
import com.fengmotion.server.creation.service.ProjectWorkflowBindingService;
import com.fengmotion.server.creation.skillworkflow.domain.SkillWorkflowState;
import com.fengmotion.server.creation.skillworkflow.service.SkillStepProgressReport;
import com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowLedgerStore;
import com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService;
import com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService.RunRequest;
import com.fengmotion.server.creation.store.CreationTaskStore;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.domain.ProjectScene;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.project.store.ProjectSceneRepository;
import com.fengmotion.server.skill.domain.SkillIntegration;
import com.fengmotion.server.skill.service.SkillIntegrationService;

/**
 * 来源技能步骤运行：用<b>真实 CreationJobs + 真实收尾对账</b>跑整条链路，只把模型服务换成模拟的
 * 「Agent 写入工作副本 + 进度报告」。
 *
 * <p>重点证明：报告与产物在真实收尾时从「副本关闭前的暂存」进入项目受控目录，之后仍能读取、hash 可核对；
 * 状态推进只来自作业终态与受控记录，不存在手填台账。</p>
 */
class SkillWorkflowServiceTest {
    @TempDir Path dir;
    private final ObjectMapper json = new ObjectMapper();
    private Path root;
    private Path workspaces;
    private ProjectRepository projects;
    private ProjectSceneRepository scenes;
    private ProjectWorkflowBindingService bindings;
    private SkillIntegrationService integrations;
    private SkillWorkflowLedgerStore ledgers;
    private SkillWorkflowService service;
    private CreationJobs jobs;
    private ProjectCreationService jobCreation;
    private ProjectOperationLock lock;
    private CreationTaskStore tasks;
    private LocalStateStore store;
    private String integrationSpec;
    /** 按顺序为接下来的作业安排「Agent」行为。 */
    private final java.util.Deque<Hook> hooks = new java.util.ArrayDeque<>();

    @BeforeEach
    void setUp() throws Exception {
        root = dir.resolve("project");
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/App.jsx"), "export default function App(){return null;}\n");
        workspaces = dir.resolve("workspaces");
        Files.createDirectories(workspaces);

        projects = mock(ProjectRepository.class);
        when(projects.findById(anyString())).thenAnswer(invocation -> Optional.of(project(invocation.getArgument(0), root)));
        scenes = mock(ProjectSceneRepository.class);
        when(scenes.find(anyString())).thenReturn(Optional.of(new ProjectScene("p-1", 0L, json.createObjectNode(), null, Instant.now())));

        ObjectNode bindingJson = json.createObjectNode().put("workflowId", "wf-1").put("workflowName", "宣传片流程")
                .put("skillId", SKILL).put("name", "一步一停").put("source", "github").put("commitSha", "c0ffee")
                .put("skillPath", "SKILL.md").put("packageId", PACKAGE).put("boundAt", Instant.now().toString())
                .put("integrationRevision", 3L);
        Files.createDirectories(root.resolve(".fengmotion"));
        Files.writeString(root.resolve(".fengmotion/workflow-binding.json"), bindingJson.toString());
        bindings = mock(ProjectWorkflowBindingService.class, invocation -> {
            if (invocation.getMethod().getName().equals("read")) return ProjectWorkflowBindingService.readStored(root).orElseThrow();
            return org.mockito.Answers.RETURNS_DEFAULTS.answer(invocation);
        });

        integrationSpec = "{\"purpose\":\"video\",\"steps\":["
                + "{\"id\":\"plan\",\"title\":\"需求确认\",\"instruction\":\"确认需求\",\"sourceRef\":\"SKILL.md#L1-L5\",\"outputs\":[\"需求确认.md\"],\"checkpoint\":true},"
                + "{\"id\":\"research\",\"title\":\"调研\",\"instruction\":\"调研素材\",\"sourceRef\":\"SKILL.md#L6-L9\",\"outputs\":[\"调研.md\"],\"checkpoint\":false},"
                + "{\"id\":\"build\",\"title\":\"搭页面\",\"instruction\":\"写页面\",\"sourceRef\":\"SKILL.md#L10-L20\",\"outputs\":[\"src/App.jsx\"],\"checkpoint\":true}"
                + "]}";
        integrations = mock(SkillIntegrationService.class);
        when(integrations.read(anyString())).thenAnswer(invocation -> description(json.readTree(integrationSpec), 3));
        when(integrations.requireExecutable(anyString(), anyLong())).thenAnswer(invocation -> description(json.readTree(integrationSpec), invocation.getArgument(1)));

        ledgers = new SkillWorkflowLedgerStore(json);
        lock = new ProjectOperationLock();
        service = new SkillWorkflowService(projects, bindings, ledgers, lock, scenes, json);
        service.setIntegrations(integrations);

        store = new LocalStateStore(new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:" + dir.resolve("wf.db"))), json);
        var init = LocalStateStore.class.getDeclaredMethod("init");
        init.setAccessible(true);
        init.invoke(store);
        tasks = mock(CreationTaskStore.class);
        when(tasks.findByRequestId(anyString())).thenReturn(Optional.empty());

        // 真实 ProjectCreationService 太重：只把「一轮草稿作业」按真实先后顺序模拟 —— 建工作副本、
        // 调 Agent、写回笔记、暂存报告与产物、关闭删除副本。其余（CreationJobs 收尾、台账对账）都是真实代码。
        jobCreation = mock(ProjectCreationService.class);
        when(jobCreation.createDraft(anyString(), any(CreateRequest.class))).thenAnswer(invocation -> runAgent(invocation.getArgument(1)));
        jobs = new CreationJobs(store, tasks, jobCreation, projects, mock(CreationSessionAccess.class), json, lock);
        jobs.setSkillWorkflows(provider(service));
        service.useJobsForTests(jobs);
        service.setJobViews(jobs.skillWorkflowJobViews());
    }

    @AfterEach
    void tearDown() {
        jobs.close();
    }

    // ------------------------------------------------------------------ 主链路

    @Test void firstStepToNextStepThroughRealJobs() throws Exception {
        agent("需求确认.md", write("需求确认.md", "# 需求确认\n主题：城市夜景\n"));
        var started = service.run("p-1", run("plan", "做一支城市夜景宣传片", 1));
        assertEquals("running", started.steps().get(0).status());

        var waiting = awaitStep("plan", "completed");
        var artifact = waiting.steps().get(0).artifacts().get(0);
        assertTrue(artifact.path().startsWith(".fengmotion/skill-workflow-artifacts/"), artifact.path());
        assertTrue(artifact.path().endsWith("/plan/需求确认.md"), artifact.path());
        // 工作副本早已随作业关闭：受控副本必须仍然可读，且内容就是 Agent 写的那份。
        assertTrue(Files.isRegularFile(root.resolve(artifact.path())), "副本关闭后产物必须仍在受控目录");
        assertTrue(Files.readString(root.resolve(artifact.path())).contains("主题：城市夜景"));
        var content = service.artifact("p-1", "plan", artifact.path());
        assertTrue(new String(content.bytes(), java.nio.charset.StandardCharsets.UTF_8).contains("主题：城市夜景"));
        assertEquals(("# 需求确认\n主题：城市夜景\n").getBytes(java.nio.charset.StandardCharsets.UTF_8).length,
                Files.size(root.resolve(artifact.path())));
        assertEquals("做一支城市夜景宣传片", ledger().path("originalBrief").asText(), "首步指令作为原始需求落盘");

        var confirmed = waiting;
        assertEquals("completed", confirmed.steps().get(0).status());
        assertFalse(confirmed.canRender());

        // 第二步必须真的能读到第一步的成果内容（不是只有路径字符串）。
        agent("调研.md", workspace -> {
            var inputs = workspace.resolve(".fengmotion/step-inputs");
            assertTrue(Files.isDirectory(inputs), "第二步副本里必须有 step-inputs");
            var previous = workspace.resolve(".fengmotion/step-inputs/" + artifact.path());
            assertTrue(Files.isRegularFile(previous), "第一步的成果必须复制进第二步副本：" + previous);
            try {
                assertTrue(Files.readString(previous).contains("主题：城市夜景"), "第二步读到的必须是第一步的真实内容");
            } catch (java.io.IOException failure) {
                throw new IllegalStateException(failure);
            }
            try {
                Files.writeString(workspace.resolve("调研.md"), "# 调研\n取景地：外滩（依据第一步需求确认）\n");
            } catch (java.io.IOException failure) {
                throw new IllegalStateException(failure);
            }
        });
        var research = service.run("p-1", run("research", "调研夜景素材", confirmed.revision()));
        assertEquals("running", research.steps().get(1).status());
        var done = awaitStep("research", "completed");
        assertEquals("pending", done.steps().get(2).status(), "不能自动推进到第三步");
        assertFalse(done.canRender(), "还有步骤没做时不能提示可出片");
        assertTrue(done.steps().get(1).artifacts().get(0).path().endsWith("/research/调研.md"));
    }

    @Test void skippingBeforeFirstRunDoesNotSetTheOriginalBrief() throws Exception {
        var skipped = service.skip("p-1", new SkillWorkflowService.SkipRequest(UUID.randomUUID(), 1L, 3L, "plan", "已有方向稿"));
        assertFalse(ledger().has("originalBrief"));
        agent("调研.md", write("调研.md", "调研内容"));
        service.run("p-1", run("research", "调研夜间城市交通", skipped.revision()));
        awaitStep("research", "completed");
        assertEquals("调研夜间城市交通", ledger().path("originalBrief").asText());
    }

    @Test void definitionInstructionIsNeverOverwrittenAndContextIsRebuiltFromLedger() throws Exception {
        agent("需求确认.md", write("需求确认.md", "确认内容"));
        var started0 = service.run("p-1", run("plan", "用户这句只属于本轮", 1));
        assertEquals("确认需求", started0.steps().get(0).instruction(), "步骤定义说明不能被本轮要求覆盖");
        var waiting = awaitStep("plan", "completed");
        assertEquals("确认需求", waiting.steps().get(0).instruction(), "收尾后定义说明仍然不变");
        var requestId = waiting.steps().get(0).requestId();

        assertEquals("用户这句只属于本轮", ledger().path("steps").get(0).path("userInstruction").asText());
        // 收尾后没有在途作业，不该再有上下文（不拿旧身份冒充）。
        assertTrue(service.contextForRegisteredRequest("p-1", requestId).isEmpty());

        // 第二步进行中取上下文（收尾后 pendingRequestId 已清，无作业上下文可读）。
        agent("调研.md", write("调研.md", "调研内容"));
        var running = service.run("p-1", run("research", "调研这件事", service.read("p-1").revision()));
        var researchRequest = running.steps().get(1).requestId();
        var researchContext = service.contextForRegisteredRequest("p-1", researchRequest).orElseThrow();
        awaitStep("research", "completed");
        assertEquals("用户这句只属于本轮", researchContext.originalBrief());
        assertEquals("调研这件事", researchContext.instruction());
        assertFalse(researchContext.confirmedArtifacts().isEmpty(), "第二步上下文必须带上已确认的前置产物");
        assertTrue(researchContext.confirmedArtifacts().get(0).startsWith(".fengmotion/skill-workflow-artifacts/"));
    }

    @Test void deletedOrChangedPrerequisiteBlocksTheNextStep() throws Exception {
        agent("需求确认.md", write("需求确认.md", "v1"));
        service.run("p-1", run("plan", "brief", 1));
        var waiting = awaitStep("plan", "completed");
        var controlled = root.resolve(waiting.steps().get(0).artifacts().get(0).path());
        var revision = service.read("p-1").revision();

        // 用户改掉前置文件后直接 POST 下一步：必须明确拒绝（不能靠猜继续）。
        // 先记下原内容，后面「删掉」场景要确保文件真存在（改的场景若先被清空，则由需要输入处理）。
        String original = Files.readString(controlled);
        Files.writeString(controlled, "被别人改过");
        var changed = assertThrows(ApiException.class, () -> service.run("p-1", run("research", "调研", revision)));
        assertTrue(java.util.Set.of("skill_step_artifact_changed", "skill_step_prerequisite_conflict").contains(changed.getCode()), changed.getCode());

        // 用户删掉前置文件：同样拒绝。
        Files.delete(controlled);
        var beforeDelete = service.read("p-1");
        assertEquals("needs_input", beforeDelete.steps().get(0).status(), "前置被改后不能继续保留已完成");
        // 回到「已完成」再删文件，单独验证删除场景（前置冲突不能被 GET 遮住）。
        agent("需求确认.md", write("需求确认.md", original));
        service.run("p-1", run("plan", "brief", beforeDelete.revision()));
        var again = awaitStep("plan", "completed");
        var redoArtifact = service.read("p-1").steps().get(0).artifacts();
        assertFalse(redoArtifact.isEmpty(), "重新运行后受控产物应已登记：" + service.read("p-1").steps().get(0));
        var redoPath = root.resolve(redoArtifact.get(0).path());
        assertTrue(Files.isRegularFile(redoPath), "重新运行后受控产物应存在：" + redoPath);
        Files.delete(redoPath);
        var deleted = assertThrows(ApiException.class, () -> service.run("p-1", run("research", "调研", service.read("p-1").revision())));
        assertTrue(java.util.Set.of("skill_step_artifact_changed", "skill_step_prerequisite_conflict", "skill_step_locked").contains(deleted.getCode()), deleted.getCode());
        assertNotEquals("completed", service.read("p-1").steps().get(0).status(), "前置被破坏后不能保留原来已完成");
    }

    @Test void confirmedArtifactsStayReadableAfterTheWorkspaceIsGoneAndHandoffStillWorks() throws Exception {
        agent("需求确认.md", write("需求确认.md", "hello"));
        service.run("p-1", run("plan", "brief", 1));
        var waiting = awaitStep("plan", "completed");
        // 证明确实没有依赖工作副本：工作区目录下已没有任何这次请求的目录。
        try (var children = Files.list(workspaces)) {
            assertEquals(0, children.count(), "作业结束后不应留下工作副本依赖");
        }
        assertTrue(service.artifact("p-1", "plan", waiting.steps().get(0).artifacts().get(0).path()).bytes().length > 0);
    }

    // ------------------------------------------------------------------ 守卫

    @Test void skipsNothingAndRejectsStaleRevision() throws Exception {
        var first = service.run("p-1", run("plan", "先确认", 1));
        var locked = assertThrows(ApiException.class, () -> service.run("p-1", run("research", "调研", first.revision())));
        assertEquals("skill_step_locked", locked.getCode());
        var conflict = assertThrows(ApiException.class, () -> service.run("p-1", run("plan", "先确认", first.revision() + 5)));
        assertEquals("skill_workflow_revision_conflict", conflict.getCode());
        awaitStep("plan", "needs_input"); // 没写报告（本轮 Agent 行为未登记）
    }

    @Test void sameRequestRetryDoesNotSubmitTwice() throws Exception {
        agent("需求确认.md", write("需求确认.md", "x"));
        var request = new RunRequest(UUID.randomUUID(), 1L, 3L, "plan", "先确认", null, null, null);
        var first = service.run("p-1", request);
        var settled = awaitStep("plan", "completed");
        var again = service.run("p-1", request);
        assertEquals(settled.revision(), again.revision(), "同一请求只回执，不再提交");
        assertEquals("completed", again.steps().get(0).status());

        // 同一 requestId 换了内容：明确拒绝（不弱化：这是幂等冲突，不是新的一次运行）。
        var changed = assertThrows(ApiException.class, () -> service.run("p-1",
                new RunRequest(request.requestId(), 1L, 3L, "plan", "换了口径", null, null, null)));
        assertEquals("task_idempotency_conflict", changed.getCode());
        assertEquals(settled.revision(), service.read("p-1").revision(), "被拒的请求不能改台账");
    }

    @Test void completedStepCanBeRedoneWithNewInstruction() throws Exception {
        agent("需求确认.md", write("需求确认.md", "v1"));
        service.run("p-1", run("plan", "先确认", 1));
        var waiting = awaitStep("plan", "completed");
        agent("需求确认.md", write("需求确认.md", "v2 更克制"));
        var redo = service.run("p-1", run("plan", "按意见改：语气更克制", waiting.revision()));
        assertEquals("running", redo.steps().get(0).status());
        assertTrue(redo.steps().get(0).artifacts().isEmpty(), "重做撤销旧候选");
        var again = awaitStep("plan", "completed");
        assertTrue(Files.readString(root.resolve(again.steps().get(0).artifacts().get(0).path())).contains("v2 更克制"));
    }

    @Test void terminalDocumentDoesNotUnlockStepBeforeWorkerReleasesProject() throws Exception {
        var saved = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        var first = run("plan", "确认需求", 1);
        agentWithReport("研究结论.md", "research", "ready", write("研究结论.md", "非当前步骤"));
        String id = first.requestId().toString();
        // 暂停在终态已提交、工作线程尚未清理项目占位的窗口，不持有 SQLite 或台账锁。
        var delayed = spy(store);
        doAnswer(call -> {
            var document = call.callRealMethod();
            if ("edited".equals(((com.fasterxml.jackson.databind.JsonNode) call.getArgument(4)).path("state").asText())) {
                saved.countDown();
                assertTrue(release.await(10, java.util.concurrent.TimeUnit.SECONDS));
            }
            return document;
        }).when(delayed).put(eq("creation-request"), eq(id), eq("p-1"), anyLong(), any(), eq(false));
        jobs.close();
        jobs = new CreationJobs(delayed, tasks, jobCreation, projects, mock(CreationSessionAccess.class), json, lock);
        jobs.setSkillWorkflows(provider(service));
        service.useJobsForTests(jobs);
        service.setJobViews(jobs.skillWorkflowJobViews());
        try {
            service.run("p-1", first);
            assertTrue(saved.await(5, java.util.concurrent.TimeUnit.SECONDS));
            assertTrue(jobs.hasActive("p-1"));
            assertEquals("edited", jobs.get("p-1", id).state());
            var finishing = service.read("p-1");
            assertEquals("running", finishing.steps().get(0).status());
            assertEquals(id, finishing.activeRequestId());
        } finally {
            release.countDown();
        }
        var settled = awaitStep("plan", "needs_input");
        assertEquals("needs_input", settled.steps().get(0).status());
        assertFalse(jobs.hasActive("p-1"));
        agent("需求确认.md", write("需求确认.md", "已确认"));
        service.run("p-1", run("plan", "再确认", settled.revision()));
        assertEquals("completed", awaitStep("plan", "completed").steps().get(0).status());
    }

    @Test void missingOrWrongReportIsNeedsInputNeverCompleted() throws Exception {
        // Agent 正常返回但没有写报告，不能用作业异常代替漏报。
        agentWithReport(null, "plan", "ready", null);
        service.run("p-1", run("plan", "先确认", 1));
        var missing = awaitStep("plan", "needs_input");
        assertEquals("needs_input", missing.steps().get(0).status());
        assertNotNull(missing.steps().get(0).message());
        assertTrue(missing.steps().get(0).artifacts().isEmpty());

        // 报告写成别的步骤
        agentWithReport("研究结论.md", "research", "ready", write("研究结论.md", "错步骤"));
        service.run("p-1", run("plan", "先确认", missing.revision()));
        assertEquals("needs_input", awaitStep("plan", "needs_input").steps().get(0).status());

        // 声称完成但产物读不到（Agent 只写报告不写文件）
        agentWithReport("需求确认.md", "plan", "ready", null);
        var before = service.read("p-1");
        service.run("p-1", run("plan", "先确认", before.revision()));
        var bogus = awaitStep("plan", "needs_input");
        assertEquals("needs_input", bogus.steps().get(0).status());
        assertTrue(bogus.steps().get(0).artifacts().isEmpty());
    }

    @Test void runRequestPropagatesSessionAndUserMessageIdToCreationJob() throws Exception {
        agent("需求确认.md", write("需求确认.md", "已确认"));
        var req = new RunRequest(UUID.randomUUID(), 1L, 3L, "plan", "请先确认细节", null, null, null, null, "sess-chat-1", "msg-user-1");
        service.run("p-1", req);
        var settled = awaitStep("plan", "completed");
        assertEquals("completed", settled.steps().get(0).status());
        var job = jobs.get("p-1", req.requestId().toString());
        assertEquals("sess-chat-1", job.sessionId());
        assertEquals("msg-user-1", job.userMessageId());
    }

    @Test void workingPreservesInterimArtifacts() throws Exception {
        // 分幕制作 / 等待用户补充时，阶段产出的真实文件必须保留给导演预览，同时步骤保持 needs_input 不误判完成
        agentWithReport("第一幕试片.md", "plan", "working", write("第一幕试片.md", "第一幕已完成"));
        service.run("p-1", run("plan", "先做第一幕", 1));
        var interim = awaitStep("plan", "needs_input");
        assertEquals(1, interim.steps().get(0).artifacts().size(), "working 中间成果必须保留展示");
        assertTrue(interim.steps().get(0).artifacts().get(0).path().endsWith("/plan/第一幕试片.md"));
        assertTrue(service.artifact("p-1", "plan", interim.steps().get(0).artifacts().get(0).path()).bytes().length > 0);
    }

    @Test void failedJobIsNeverCompleted() throws Exception {
        failing();
        service.run("p-1", run("plan", "先确认", 1));
        var failed = awaitStep("plan", "failed");
        try { Thread.sleep(300); } catch (InterruptedException ignored) { }
        failed = service.read("p-1");
        assertEquals("failed", failed.steps().get(0).status());
        assertTrue(failed.steps().get(0).artifacts().isEmpty());
    }

    @Test void failedRedoIsReportedAndLeavesPriorArchiveIntact() throws Exception {
        agent("需求确认.md", write("需求确认.md", "v1"));
        service.run("p-1", run("plan", "先确认", 1));
        var waiting = awaitStep("plan", "completed");
        var priorArtifactPath = waiting.steps().get(0).artifacts().get(0).path();

        failing();
        service.run("p-1", run("plan", "再调一下", waiting.revision()));
        awaitStep("plan", "failed");
        assertTrue(Files.isRegularFile(root.resolve(priorArtifactPath)));
    }

    @Test void legacyReviewStateResumesWithoutApprovingMissingInputsOrStartingWork() throws Exception {
        agent("需求确认.md", write("需求确认.md", "v1"));
        service.run("p-1", run("plan", "制作初稿", 1));
        awaitStep("plan", "completed");
        var data = ledgers.read(root);
        var first = (ObjectNode) data.path("steps").get(0);
        first.put("state", "awaiting_confirmation").put("jobState", "edited");
        ledgers.write(root, data);
        var resumed = service.read("p-1");
        assertEquals("completed", resumed.steps().get(0).status());
        assertEquals("pending", resumed.steps().get(1).status());
        assertNull(resumed.activeRequestId());
        assertFalse(resumed.canRender());

        first.put("jobState", "awaiting_info");
        ledgers.write(root, data);
        assertEquals("needs_input", service.read("p-1").steps().get(0).status());
        first.put("jobState", "edited").remove("artifacts");
        ledgers.write(root, data);
        assertEquals("needs_input", service.read("p-1").steps().get(0).status());
    }

    @Test void legacyReviewStateWithTamperedArtifactNeedsInputAndDropsOldNotice() throws Exception {
        agent("需求确认.md", write("需求确认.md", "v1"));
        service.run("p-1", run("plan", "制作初稿", 1));
        var done = awaitStep("plan", "completed");
        var data = ledgers.read(root);
        var first = (ObjectNode) data.path("steps").get(0);
        first.put("state", "awaiting_confirmation").put("jobState", "edited")
                .put("message", "已保留上一版待确认成果，可直接确认进入下一步或重新提出修改。");
        ledgers.write(root, data);
        var clean = service.read("p-1").steps().get(0);
        assertEquals("completed", clean.status());
        assertFalse(String.valueOf(clean.message()).contains("确认"));

        Files.writeString(root.resolve(done.steps().get(0).artifacts().get(0).path()), "被换过");
        ledgers.write(root, data);
        var tampered = service.read("p-1");
        assertEquals("needs_input", tampered.steps().get(0).status());
        assertFalse(tampered.canRender());
    }

    @Test void changedControlledArtifactInvalidatesCompletion() throws Exception {
        agent("需求确认.md", write("需求确认.md", "v1"));
        service.run("p-1", run("plan", "先确认", 1));
        var waiting = awaitStep("plan", "completed");
        var controlled = root.resolve(waiting.steps().get(0).artifacts().get(0).path());
        Files.writeString(controlled, "被换过");
        assertEquals("needs_input", service.read("p-1").steps().get(0).status());
    }

    @Test void integrationRevisionChangeIsolatesOldProgress() throws Exception {
        agent("需求确认.md", write("需求确认.md", "x"));
        service.run("p-1", run("plan", "先确认", 1));
        awaitStep("plan", "completed");
        integrationSpec = integrationSpec.replace("\"checkpoint\":true,\"outputs\":[\"需求确认.md\"]", "\"checkpoint\":true,\"outputs\":[\"需求确认.md\"]").replace("确认需求", "确认需求（新）");
        ObjectNode bindingJson = (ObjectNode) json.readTree(root.resolve(".fengmotion/workflow-binding.json").toFile());
        bindingJson.put("integrationRevision", 4L);
        Files.writeString(root.resolve(".fengmotion/workflow-binding.json"), bindingJson.toString());
        var stale = service.read("p-1");
        assertTrue(stale.steps().stream().noneMatch(step -> "completed".equals(step.status())));
        var rejected = assertThrows(ApiException.class, () -> service.run("p-1", run("research", "调研", stale.revision())));
        assertEquals("skill_workflow_stale", rejected.getCode());
    }

    @Test void runWithoutBindingIsUnavailable() throws Exception {
        when(bindings.read(anyString())).thenReturn(null);
        var failure = assertThrows(ApiException.class, () -> service.read("p-1"));
        assertEquals("skill_workflow_unavailable", failure.getCode());
    }

    @Test void getBeforeAnyRunDoesNotWriteLedger() throws Exception {
        var state = service.read("p-1");
        assertEquals(3, state.steps().size());
        assertTrue(state.steps().stream().allMatch(step -> "pending".equals(step.status())));
        assertFalse(Files.exists(root.resolve(".fengmotion/skill-workflow.json")), "GET 不该写业务记录");
    }

    @Test
    @org.junit.jupiter.api.DisplayName("自然对话同步 skill-progress.json 到台账：自动建台账、标记前置步骤完成并归档产物供流程图展示")
    void syncNaturalProgressUpdatesLedgerAndArchivesArtifactsWithoutBreakingLaterEdits() throws Exception {
        Files.writeString(root.resolve("调研.md"), "第 2 步调研笔记");
        var progress = json.createObjectNode()
                .put("integrationRevision", 3L)
                .put("stepId", "research")
                .put("state", "ready");
        progress.putArray("artifacts").add("调研.md");

        service.syncNaturalProgress("p-1", root, "req-natural-2", progress, "调研完成");

        // 即使后续轮次修改了项目根目录的 调研.md，归档在受控目录里的产物仍保持完好不失效
        Files.writeString(root.resolve("调研.md"), "第 3 步追加了新内容");

        var state = service.read("p-1");
        assertEquals("completed", state.steps().get(0).status(), "前置步骤自动标为 completed");
        assertEquals("completed", state.steps().get(1).status(), "ready 步骤标为 completed");
        assertEquals(1, state.steps().get(1).artifacts().size());
        assertEquals("pending", state.steps().get(2).status());
        var ledger = json.readTree(Files.readString(root.resolve(".fengmotion/skill-workflow.json")));
        assertEquals("skipped", ledger.path("steps").get(0).path("confirmedVia").asText(),
                "没有产出过任何东西的前置步骤记为跳过，而不是谎报为自然对话已确认");
    }

    // ------------------------------------------------------------------ 模拟 Agent（真实副本生命周期）

    private Object runAgent(Object provided) throws Exception {
        var request = (CreateRequest) provided;
        var hook = hooks.pollFirst();
        if (hook != null && "auto".equals(hook.stepId())) hook = new Hook(hook.artifact(), request.skillStepRef().stepId(), hook.state(), hook.write(), hook.failure());
        if (hook == null) throw new ApiException(org.springframework.http.HttpStatus.BAD_GATEWAY, "agent_failed", "测试没有为这次作业安排 Agent 行为");
        if (hook.failure() != null) throw hook.failure();
        var workspace = Files.createTempDirectory(workspaces, "fm-scene-edit-");
        try {
            copyTree(root.resolve("src"), workspace.resolve("src"));
            Files.createDirectories(workspace.resolve(".fengmotion"));
            // 与 SourceDraftService 一致：把已确认的前置产物复制进本轮副本，Agent 才真的读得到。
            var prior = service.priorArtifactsForTest(request.skillStepRef().stepId());
            var context = new SkillWorkflowService.StepContext("p-1", request.requestId(),
                    request.skillStepRef().workflowId(), request.skillStepRef().skillId(),
                    request.skillStepRef().integrationRevision(), request.skillStepRef().revision(), request.skillStepRef().stepId(),
                    request.intent(), List.of(), prior, true);
            com.fengmotion.server.creation.service.StepInputs.prepare(root, workspace, context);
            if (hook.write() != null) hook.write().accept(workspace);
            var file = hook.artifact();
            if (file != null && hook.stepId() != null) {
                var report = json.createObjectNode();
                report.put("integrationRevision", request.skillStepRef().integrationRevision());
                report.put("stepId", hook.stepId());
                report.put("state", hook.state());
                for (var node : json.readTree(integrationSpec).path("steps")) {
                    if (hook.stepId().equals(node.path("id").asText()) && node.path("outputs").isArray()) {
                        var outs = report.putArray("outputs");
                        node.path("outputs").forEach(outs::add);
                    }
                }
                var list = report.putArray("artifacts");
                if (hook.write() != null) list.add(file);
                Files.writeString(workspace.resolve(".fengmotion/skill-progress.json"), report.toString());
            } else if (hook.write() != null && file == null) {
                // 故意不写报告
            }
            Files.writeString(workspace.resolve(".fengmotion/step-context.md"), "context");
            // 与 SourceDraftService 一致：关闭副本前把报告与产物暂存到项目受控目录。
            SkillStepProgressReport.stageReview(workspace, root, request.requestId(), hook.stepId() == null ? "" : hook.stepId(),
                    request.skillStepRef().integrationRevision());
            // 根 md 笔记 / src 源码按正常写回进入项目
            if (file != null && Files.isRegularFile(workspace.resolve(file))
                    && (!file.contains("/") && file.endsWith(".md") || file.startsWith("src/"))) {
                Files.writeString(root.resolve(file), Files.readString(workspace.resolve(file)));
            }
            return new ProjectCreationService.CreateOutcome(ProjectCreationService.CreateOutcome.EDITED,
                    "这一步做完了", 5, null, null, null, List.of());
        } finally {
            deleteTree(workspace);
        }
    }

    /** 安排下一次作业：Agent 在副本里写出 {@code artifact}，并报告它是这一步的产物（state 默认 ready）。 */
    private void agent(String artifact, java.util.function.Consumer<Path> writer) {
        hooks.add(new Hook(artifact, "auto", "ready", writer, null));
    }

    /** 安排下一次作业：报告写的步骤 / 状态由调用方指定（用于「错步骤」「working」等）。 */
    private void agentWithReport(String artifact, String stepId, String state, java.util.function.Consumer<Path> writer) {
        hooks.add(new Hook(artifact, stepId, state, writer, null));
    }

    /** 安排下一次作业：Agent 这一轮失败。 */
    private void failing() {
        hooks.add(new Hook(null, "auto", "ready", null,
                new ApiException(org.springframework.http.HttpStatus.BAD_GATEWAY, "agent_failed", "模型超时")));
    }

    /** 一个模拟作业：stepId 为 "auto" 时用本次请求的步骤。 */
    /** 单测里的「Agent 写入」：固定写一份文本（IOException 直接抛出，失败即测试失败）。 */
    private static java.util.function.Consumer<Path> write(String relative, String content) {
        return workspace -> {
            try {
                Path file = workspace.resolve(relative);
                Files.createDirectories(file.getParent() == null ? workspace : file.getParent());
                Files.writeString(file, content);
            } catch (java.io.IOException failure) {
                throw new IllegalStateException(failure);
            }
        };
    }

    private record Hook(String artifact, String stepId, String state, java.util.function.Consumer<Path> write,
                        RuntimeException failure) { }


    /**
     * 等作业收尾（只剩 pendingRequestId 为空才算结束），再看这一步的状态。
     * 只看步骤状态会在占位阶段（running）就返回，拿不到收尾对账后的结论。
     */
    private SkillWorkflowState awaitStep(String stepId, String status) throws Exception {
        SkillWorkflowState last = service.read("p-1");
        long quietSince = System.currentTimeMillis();
        for (int i = 0; i < 600; i++) {
            last = service.read("p-1");
            var step = last.steps().stream().filter(item -> item.id().equals(stepId)).findFirst().orElseThrow();
            // 台账里还有 pendingRequestId（作业已受理、等待收尾对账）时不急着下结论。
            if (last.activeRequestId() == null && step.status().equals(status)) return last;
            // 明确的终态（非目标）也要等对账结束再返回，避免读到占位后的中间态。
            if (last.activeRequestId() == null && List.of("failed", "cancelled", "needs_input", "completed").contains(step.status())
                    && !status.equals(step.status())) return last;
            Thread.sleep(25);
        }
        return last;
    }

    private ObjectNode ledger() throws Exception {
        return (ObjectNode) json.readTree(root.resolve(".fengmotion/skill-workflow.json").toFile());
    }

    private RunRequest run(String stepId, String instruction, long revision) {
        return new RunRequest(UUID.randomUUID(), revision, 3L, stepId, instruction, null, null, null);
    }

    static Project project(String id, Path root) {
        return new Project(id, "Film", null, null, root.toString(), Instant.now());
    }

    private static SkillIntegration description(com.fasterxml.jackson.databind.JsonNode spec, long revision) {
        return new SkillIntegration(SKILL, revision, "checked",
                new SkillIntegration.Source(PACKAGE, "c0ffee", "SKILL.md", "sha"), spec, List.of(), true, Instant.now().toString());
    }

    static <T> org.springframework.beans.factory.ObjectProvider<T> provider(T bean) {
        return new org.springframework.beans.factory.ObjectProvider<>() {
            @Override public T getObject() { return bean; }
            @Override public T getObject(Object... args) { return bean; }
            @Override public T getIfAvailable() { return bean; }
            @Override public T getIfUnique() { return bean; }
            @Override public java.util.stream.Stream<T> stream() { return java.util.stream.Stream.of(bean); }
        };
    }

    private static void copyTree(Path from, Path to) throws java.io.IOException {
        if (!Files.isDirectory(from)) return;
        try (var files = Files.walk(from)) {
            for (Path file : files.toList()) {
                Path target = to.resolve(from.relativize(file).toString());
                if (Files.isDirectory(file)) Files.createDirectories(target);
                else { Files.createDirectories(target.getParent()); Files.copy(file, target, java.nio.file.StandardCopyOption.REPLACE_EXISTING); }
            }
        }
    }

    private static void deleteTree(Path path) {
        try (var walk = Files.walk(path)) {
            for (Path item : walk.sorted(java.util.Comparator.reverseOrder()).toList()) Files.deleteIfExists(item);
        } catch (java.io.IOException ignored) { }
    }

    private static final String PACKAGE = "11111111-2222-3333-4444-555555555555";
    private static final String SKILL = PACKAGE + ".abc123abc123";
}
