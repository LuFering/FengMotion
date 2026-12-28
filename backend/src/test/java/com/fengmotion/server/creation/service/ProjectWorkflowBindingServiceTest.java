package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.skill.domain.SkillIntegration;
import com.fengmotion.server.skill.domain.SkillInventory;
import com.fengmotion.server.skill.domain.SkillPackage;
import com.fengmotion.server.skill.service.BuiltinSkills;
import com.fengmotion.server.skill.service.SkillCatalog;
import com.fengmotion.server.skill.service.SkillIntegrationService;
import com.fengmotion.server.skill.store.SkillPackageRepository;

/** 独立凭据与真实技能目录的隔离测试；不启动服务、模型、渲染或任务线程。 */
class ProjectWorkflowBindingServiceTest {
    @TempDir Path temp;
    final ObjectMapper json = new ObjectMapper();
    final ProjectRepository projects = mock(ProjectRepository.class);
    final SkillPackageRepository packages = mock(SkillPackageRepository.class);
    final LocalStateStore documents = mock(LocalStateStore.class);
    final CreationJobs jobs = mock(CreationJobs.class);
    final ProjectOperationLock operations = new ProjectOperationLock();
    final Map<String, Project> projectData = new HashMap<>();
    final Map<String, SkillPackage> packageData = new HashMap<>();
    final Map<String, LocalStateStore.Document> workflows = new HashMap<>();
    final List<LocalStateStore.Document> inFlight = new ArrayList<>();
    Path packageRoot;
    SkillCatalog catalog;
    ProjectWorkflowBindingService bindings;
    Project a;
    Project b;
    SkillCatalog.AvailableSkill first;
    SkillCatalog.AvailableSkill second;

    @BeforeEach
    void setUp() throws Exception {
        packageRoot = Files.createDirectories(temp.resolve("packages"));
        when(projects.findById(anyString())).thenAnswer(call -> Optional.ofNullable(projectData.get(call.getArgument(0))));
        when(packages.findAll()).thenAnswer(call -> List.copyOf(packageData.values()));
        when(packages.findById(anyString())).thenAnswer(call -> Optional.ofNullable(packageData.get(call.getArgument(0))));
        when(documents.find(eq("workflow"), anyString())).thenAnswer(call -> Optional.ofNullable(workflows.get(call.getArgument(1))));
        when(documents.put(eq("workflow"), anyString(), anyString(), anyLong(), any(), anyBoolean())).thenAnswer(call -> {
            var doc = new LocalStateStore.Document(
                    call.getArgument(0), call.getArgument(1), call.getArgument(2),
                    call.getArgument(3, Long.class) + 1, call.getArgument(4), call.getArgument(5), Instant.now().toString());
            workflows.put(doc.id(), doc);
            return doc;
        });
        when(documents.list(anyString(), anyString(), eq(200))).thenAnswer(call -> {
            String ns = call.getArgument(0);
            String pid = call.getArgument(1);
            if ("workflow".equals(ns)) {
                return workflows.values().stream().filter(doc -> pid.equals(doc.projectId())).toList();
            }
            return inFlight.stream()
                    .filter(doc -> doc.namespace().equals(ns) && doc.projectId().equals(pid)).toList();
        });
        catalog = new SkillCatalog(packages, json, packageRoot.toString());
        bindings = newService();
        a = project("a");
        b = project("b");
        first = skill("external-motion", "skills/motion/SKILL.md");
        second = skill("external-chart", "workflows/chart/SKILL.md");
    }

    ProjectWorkflowBindingService newService() {
        return new ProjectWorkflowBindingService(projects, catalog, packages, documents, operations, jobs, json,
                BuiltinSkills.none(), packageRoot.toString());
    }

    Project project(String id) throws Exception {
        Project project = new Project(id, id, "general", null, Files.createDirectories(temp.resolve("project-" + id)).toString(), Instant.now());
        projectData.put(id, project);
        return project;
    }

    SkillCatalog.AvailableSkill skill(String name, String relative) throws Exception {
        String id = UUID.randomUUID().toString();
        Path root = Files.createDirectories(packageRoot.resolve(id));
        Path entry = root.resolve(relative);
        Files.createDirectories(entry.getParent());
        Files.writeString(entry, "---\nname: " + name + "\ndescription: 原始工作流\n---\n先确认需求，然后继续制作。\n");
        Files.writeString(entry.resolveSibling("reference.md"), "完整来源参考\n");
        String directory = Path.of(relative).getParent().toString().replace('\\', '/');
        var report = new SkillInventory(1, List.of(new SkillInventory.Skill(relative, directory, name, "原始工作流", Map.of(), null)),
                List.of(new SkillInventory.FileEntry(relative, Files.size(entry), "text/markdown", "doc", null)),
                List.of(), List.of(), null, null, List.of(), null);
        packageData.put(id, new SkillPackage(id, "studio", name, null, "a".repeat(40), "", root.toString(), 2, Files.size(entry), report, Instant.now()));
        return catalog.list().stream().filter(item -> item.packageId().equals(id)).findFirst().orElseThrow();
    }

    ProjectWorkflowBindingService.Request flow(Project project, SkillCatalog.AvailableSkill skill) {
        String id = "wf-" + UUID.randomUUID();
        ObjectNode data = json.createObjectNode().put("id", id).put("name", skill.name() + " 工作流").put("projectId", project.id());
        data.put("sourceSkillId", skill.id());
        data.putObject("sourceSkillMeta").put("name", "客户端伪造名")
                .put("source", skill.source()).put("commitSha", skill.commitSha()).put("skillPath", skill.skillPath()).put("packageId", skill.packageId());
        workflows.put(id, new LocalStateStore.Document("workflow", id, project.id(), 1, data, false, Instant.now().toString()));
        return new ProjectWorkflowBindingService.Request(id, "客户端名称不作事实来源", skill.id());
    }

    Path root(Project project) { return Path.of(project.rootPath()); }
    Path bindingFile(Project project) { return root(project).resolve(ProjectWorkflowBindingService.FILE); }
    Path entry(SkillCatalog.AvailableSkill skill) { return Path.of(packageData.get(skill.packageId()).rootDir()).resolve(skill.skillPath()); }

    @Test
    void deletedOrMovedWorkflowIsUnavailableAndCannotStartCreation() throws Exception {
        var request = flow(a, first);
        bindings.put(a.id(), request);
        var saved = workflows.remove(request.workflowId());
        assertFalse(bindings.read(a.id()).available());
        assertCode("workflow_binding_unavailable", () -> bindings.requireForCreation(a.id(), root(a)));
        workflows.put(request.workflowId(), new LocalStateStore.Document(saved.namespace(), saved.id(), b.id(), saved.revision(), saved.data(), false, saved.updatedAt()));
        assertFalse(bindings.read(a.id()).available());
        assertCode("workflow_binding_unavailable", () -> bindings.requireForCreation(a.id(), root(a)));
        workflows.put(request.workflowId(), saved);
        assertTrue(bindings.read(a.id()).available());
        assertDoesNotThrow(() -> bindings.requireForCreation(a.id(), root(a)));
    }

    @Test
    void acceptedActivityPreventsConfigurationBeforeItCanStealWorkerLock() throws Exception {
        var request = flow(a, first);
        try (var accepted = operations.participate(a.id())) {
            assertCode("project_busy", () -> bindings.put(a.id(), request));
            assertFalse(operations.isBusy(a.id()), "拒绝绑定时不能占据工作线程随后要取的锁");
            operations.acquire(a.id());
            operations.release(a.id());
        }
        assertTrue(bindings.put(a.id(), request).available());
        operations.acquireIdleConfiguration(a.id());
        try {
            assertCode("project_busy", () -> operations.participate(a.id()));
        } finally { operations.release(a.id()); }
        try (var normal = operations.participate(a.id())) { assertNotNull(normal); }
    }

    @Test
    void storesCatalogMetadataAndSurvivesReloadWithoutStartingOrChangingOldContent() throws Exception {
        var request = flow(a, first);
        Files.createDirectories(root(a).resolve("src"));
        Files.createDirectories(root(a).resolve("artifacts"));
        Files.writeString(root(a).resolve("src/index.tsx"), "old-source");
        Files.writeString(root(a).resolve("artifacts/old.mp4"), "old-video");
        Files.writeString(root(a).resolve("prompt.original.md"), "给咖啡做个宣传片");
        Files.writeString(root(a).resolve("skill-guide.md"), "旧工作流的方法");
        Files.createDirectories(root(a).resolve(".fengmotion"));
        Files.writeString(root(a).resolve(".fengmotion/preset.json"), "旧预设凭据");

        assertNull(bindings.read(a.id()));
        var result = bindings.put(a.id(), request);
        assertTrue(result.available());
        assertEquals(first.name(), result.name());
        assertEquals(first.name() + " 工作流", result.workflowName());
        assertEquals(first.source(), result.source());
        assertEquals(first.commitSha(), result.commitSha());
        assertEquals(first.packageId(), result.packageId());
        assertEquals(first.skillPath(), result.skillPath());
        assertEquals(result, newService().read(a.id()), "刷新/重建服务读取磁盘凭据");
        String stored = Files.readString(bindingFile(a));
        assertFalse(json.readTree(stored).has("available"), "可用性每次重新验证");
        assertEquals(result, bindings.put(a.id(), request), "相同请求重试保持 boundAt");
        assertEquals(stored, Files.readString(bindingFile(a)));
        assertEquals("old-source", Files.readString(root(a).resolve("src/index.tsx")));
        assertEquals("old-video", Files.readString(root(a).resolve("artifacts/old.mp4")));
        assertEquals("给咖啡做个宣传片", Files.readString(root(a).resolve("prompt.original.md")));
        assertEquals("旧工作流的方法", Files.readString(root(a).resolve("skill-guide.md")));
        assertEquals("旧预设凭据", Files.readString(root(a).resolve(".fengmotion/preset.json")));
        try (var files = Files.list(bindingFile(a).getParent())) {
            assertFalse(files.anyMatch(path -> path.getFileName().toString().endsWith(".tmp")));
        }
        verify(jobs, never()).submit(anyString(), any());
        verify(documents, never()).put(anyString(), anyString(), anyString(), anyLong(), any(), anyBoolean());
        assertFalse(operations.isBusy(a.id()));
    }

    @Test
    void replacementChangesOnlyDefaultAndWinsOverLegacyNoneOrPreviousChoice() throws Exception {
        var oldFlow = flow(a, first);
        bindings.put(a.id(), oldFlow);
        SkillBrief.writeChoice(root(a), "none", null);
        var newFlow = flow(a, second);
        var replacement = bindings.put(a.id(), newFlow);
        assertEquals(newFlow.workflowId(), replacement.workflowId());
        var plan = SkillBrief.plan(null, root(a), catalog);
        assertEquals(SkillBrief.Mode.KEPT, plan.mode());
        assertTrue(plan.bindingDefault());
        assertEquals(second.id(), plan.chosen().id());
        assertEquals(List.of(second), plan.listed());
        assertTrue(workflows.containsKey(oldFlow.workflowId()), "旧工作流定义仍保留");
        assertEquals("none", SkillBrief.readChoice(root(a)).orElseThrow().skillId());
        var choices = new ProjectSkillChoiceService(projects);
        choices.setSkillCatalog(catalog);
        choices.setWorkflowBindings(bindings);
        assertEquals(second.id(), choices.read(a.id()).skillId());
        assertEquals(newFlow.workflowId(), choices.read(a.id()).boundWorkflowId());
        assertTrue(choices.read(a.id()).available());
    }

    @Test
    void refusesBusyProjectAndQueuedWorkWithoutOverwritingBinding() throws Exception {
        var initial = flow(a, first);
        bindings.put(a.id(), initial);
        String before = Files.readString(bindingFile(a));
        var replacement = flow(a, second);
        operations.acquire(a.id());
        try {
            assertCode("project_busy", () -> bindings.put(a.id(), replacement));
            assertCode("project_busy", () -> bindings.delete(a.id()));
        } finally { operations.release(a.id()); }
        when(jobs.hasActive(a.id())).thenReturn(true);
        assertCode("project_busy", () -> bindings.put(a.id(), replacement));
        assertCode("project_busy", () -> bindings.delete(a.id()));
        when(jobs.hasActive(a.id())).thenReturn(false);
        for (String namespace : List.of("creation-request", "source-render-request", "workbench-job")) {
            inFlight.add(new LocalStateStore.Document(namespace, "queued", a.id(), 1,
                    json.createObjectNode().put("state", "accepted"), false, Instant.now().toString()));
            assertCode("project_busy", () -> bindings.put(a.id(), replacement));
            assertCode("project_busy", () -> bindings.delete(a.id()));
            inFlight.clear();
        }
        assertEquals(before, Files.readString(bindingFile(a)));
        assertFalse(operations.isBusy(a.id()), "异常路径释放项目锁");
    }

    @Test
    void requiresSavedProjectWorkflowAndMatchingSourceThenAcceptsSyncRetry() {
        var request = flow(a, first);
        var document = workflows.remove(request.workflowId());
        assertCode("workflow_not_synced", () -> bindings.put(a.id(), request));
        assertFalse(Files.exists(bindingFile(a)));
        workflows.put(request.workflowId(), document);
        var source = (ObjectNode) document.data().path("sourceSkillMeta");
        source.put("commitSha", "b".repeat(40));
        assertCode("workflow_binding_mismatch", () -> bindings.put(a.id(), request));
        source.put("commitSha", first.commitSha());
        ((ObjectNode) document.data()).put("projectId", b.id());
        assertCode("workflow_binding_mismatch", () -> bindings.put(a.id(), request));
        ((ObjectNode) document.data()).put("projectId", a.id());
        assertTrue(bindings.put(a.id(), request).available());
        assertCode("workflow_binding_mismatch", () -> bindings.put(b.id(), request));
        assertNull(bindings.read(b.id()));
    }

    @Test
    void disabledBindingRemainsVisibleAndCannotSilentlyFallBackToAnotherSkill() {
        var request = flow(a, first);
        bindings.put(a.id(), request);
        catalog.setEnabled(first.id(), false);
        var unavailable = bindings.read(a.id());
        assertEquals(first.id(), unavailable.skillId());
        assertFalse(unavailable.available());
        assertTrue(unavailable.unavailableReason().contains("停用"));
        assertFalse(catalog.enabled().isEmpty(), "仍有其他可用技能，不能因此静默降级");
        assertCode("workflow_binding_unavailable", () -> SkillBrief.plan(null, root(a), catalog));
        assertCode("workflow_binding_unavailable", () -> SkillBrief.plan(null, root(a), null));
        var choices = new ProjectSkillChoiceService(projects);
        choices.setSkillCatalog(catalog);
        choices.setWorkflowBindings(bindings);
        assertEquals(first.id(), choices.read(a.id()).skillId());
        assertFalse(choices.read(a.id()).available());
        catalog.setEnabled(first.id(), true);
        assertTrue(bindings.read(a.id()).available());
        assertEquals(first.id(), SkillBrief.plan(null, root(a), catalog).chosen().id());
    }

    @Test
    void explicitSingleTurnOverrideNeverChangesBindingOrLegacyChoiceEvenWhenDefaultDisabled() throws Exception {
        bindings.put(a.id(), flow(a, first));
        SkillBrief.writeChoice(root(a), first.id(), first.name());
        String before = Files.readString(bindingFile(a));
        String choice = Files.readString(root(a).resolve(SkillBrief.CHOICE));
        catalog.setEnabled(first.id(), false);
        assertCode("skill_unavailable", () -> SkillBrief.plan(first.id(), root(a), catalog));
        Path workspace = Files.createDirectory(temp.resolve("override-workspace"));
        var forced = SkillBrief.install(SkillBrief.plan(second.id(), root(a), catalog), workspace, catalog);
        assertEquals(SkillBrief.Mode.FORCED, forced.mode());
        assertEquals(second.id(), SkillBrief.settle(forced, second.id(), workspace, root(a)).orElseThrow().id());
        var none = SkillBrief.install(SkillBrief.plan("none", root(a), catalog), workspace, catalog);
        assertTrue(SkillBrief.settle(none, "none", workspace, root(a)).isEmpty());
        var auto = SkillBrief.install(SkillBrief.plan("auto", root(a), catalog), workspace, catalog);
        Files.writeString(workspace.resolve(SkillBrief.USED_FILE), second.slug());
        assertEquals(second.id(), SkillBrief.settle(auto, "auto", workspace, root(a)).orElseThrow().id());
        assertEquals(before, Files.readString(bindingFile(a)));
        assertEquals(choice, Files.readString(root(a).resolve(SkillBrief.CHOICE)));
        assertCode("workflow_binding_unavailable", () -> SkillBrief.plan(null, root(a), catalog));
        catalog.setEnabled(first.id(), true);
        assertEquals(first.id(), SkillBrief.plan(null, root(a), catalog).chosen().id());
    }

    @Test
    void missingFullSkillPathOrCopyFailureBlocksDefaultRatherThanDroppingIt() throws Exception {
        bindings.put(a.id(), flow(a, first));
        Path workspace = Files.createDirectory(temp.resolve("missing-workspace"));
        var planned = SkillBrief.plan(null, root(a), catalog);
        Files.delete(entry(first));
        assertFalse(bindings.read(a.id()).available());
        assertCode("workflow_binding_unavailable", () -> SkillBrief.install(planned, workspace, catalog));
        assertCode("workflow_binding_unavailable", () -> bindings.put(b.id(), flow(b, first)));
        SkillCatalog failing = mock(SkillCatalog.class);
        when(failing.copyInto(any(), any())).thenThrow(new IOException("copy failed"));
        assertCode("workflow_binding_unavailable", () -> SkillBrief.install(planned, workspace, failing));
        var override = SkillBrief.plan(second.id(), root(a), catalog);
        assertCode("workflow_binding_unavailable", () -> SkillBrief.install(override, workspace, failing));
        SkillCatalog brokenCatalog = mock(SkillCatalog.class);
        when(brokenCatalog.find(first.id())).thenThrow(new IllegalStateException("catalog failed"));
        assertCode("workflow_binding_unavailable", () -> SkillBrief.plan(null, root(a), brokenCatalog));
    }

    @Test
    void transientGuideGivesBoundSkillPriorityWhileOriginalGuideAndUserWordsSurvive() throws Exception {
        bindings.put(a.id(), flow(a, first));
        Files.writeString(root(a).resolve("skill-guide.md"), "旧内置工作流：回到旧导演模板");
        Files.writeString(root(a).resolve("prompt.original.md"), "生成短一点");
        Path workspace = Files.createDirectory(temp.resolve("bound-workspace"));
        var baseline = ProjectNotes.copyIn(root(a), workspace);
        var plan = SkillBrief.install(SkillBrief.plan(null, root(a), catalog), workspace, catalog);
        assertTrue(Files.readString(workspace.resolve(SkillBrief.entry(first))).contains("原始工作流"));
        assertTrue(Files.readString(workspace.resolve("skill-guide.md")).contains(first.name()));
        assertFalse(Files.readString(workspace.resolve("skill-guide.md")).contains("回到旧导演模板"));
        assertTrue(SkillBrief.instructionBlock(plan).contains("严格沿用项目绑定的来源技能"));
        assertEquals("生成短一点", CreateAgentRunner.userWords("生成短一点" + SkillBrief.instructionBlock(plan)));
        ProjectNotes.writeBack(workspace, root(a), baseline);
        assertEquals("旧内置工作流：回到旧导演模板", Files.readString(root(a).resolve("skill-guide.md")));
        assertEquals("生成短一点", Files.readString(root(a).resolve("prompt.original.md")));
    }

    @Test
    void projectsKeepIndependentDefaultsAndUnbindingDoesNotDeleteOtherFilesOrWorkflow() throws Exception {
        var aRequest = flow(a, first);
        var bRequest = flow(b, second);
        bindings.put(a.id(), aRequest);
        bindings.put(b.id(), bRequest);
        String bBefore = Files.readString(bindingFile(b));
        assertEquals(first.id(), SkillBrief.plan(null, root(a), catalog).chosen().id());
        assertEquals(second.id(), SkillBrief.plan(null, root(b), catalog).chosen().id());
        bindings.delete(a.id());
        bindings.delete(a.id());
        assertNull(bindings.read(a.id()));
        assertEquals(bBefore, Files.readString(bindingFile(b)));
        assertEquals(second.id(), bindings.read(b.id()).skillId());
        assertTrue(workflows.containsKey(aRequest.workflowId()));
        assertTrue(workflows.containsKey(bRequest.workflowId()));
    }

    @Test
    void rejectsSymlinkedStateDirectoryBindingFileAndSourcePathWithoutTouchingTargets() throws Exception {
        var request = flow(a, first);
        Path outside = Files.createDirectory(temp.resolve("outside"));
        Files.createSymbolicLink(root(a).resolve(".fengmotion"), outside);
        assertCode("workflow_binding_unsafe", () -> bindings.put(a.id(), request));
        assertCode("workflow_binding_unsafe", () -> bindings.delete(a.id()));
        assertFalse(Files.exists(outside.resolve("workflow-binding.json")));
        Files.delete(root(a).resolve(".fengmotion"));
        Files.createDirectory(root(a).resolve(".fengmotion"));
        Path victim = Files.writeString(outside.resolve("victim.json"), "untouched");
        Files.createSymbolicLink(bindingFile(a), victim);
        assertCode("workflow_binding_unsafe", () -> bindings.read(a.id()));
        assertCode("workflow_binding_unsafe", () -> bindings.put(a.id(), request));
        assertCode("workflow_binding_unsafe", () -> bindings.delete(a.id()));
        assertEquals("untouched", Files.readString(victim));
        Files.delete(bindingFile(a));
        Files.delete(entry(first));
        Files.createSymbolicLink(entry(first), victim);
        assertCode("workflow_binding_unavailable", () -> bindings.put(a.id(), request));
        assertFalse(operations.isBusy(a.id()));
    }

    @Test
    void corruptBindingIsAnExplicitErrorAndCanBeExplicitlyUnbound() throws Exception {
        bindings.put(a.id(), flow(a, first));
        Files.writeString(bindingFile(a), "{broken");
        assertCode("workflow_binding_corrupt", () -> bindings.read(a.id()));
        assertCode("workflow_binding_corrupt", () -> SkillBrief.plan(null, root(a), catalog));
        bindings.delete(a.id());
        assertNull(bindings.read(a.id()));
    }

    @Test
    void missingOrChangedSourcePackageKeepsUnavailableBindingInsteadOfFallingBack() {
        bindings.put(a.id(), flow(a, first));
        var old = packageData.get(first.packageId());
        packageData.put(old.id(), new SkillPackage(old.id(), old.owner(), old.repo(), old.requestedRef(), "b".repeat(40),
                old.subPath(), old.rootDir(), old.fileCount(), old.totalBytes(), old.report(), old.importedAt()));
        assertFalse(bindings.read(a.id()).available());
        assertCode("workflow_binding_unavailable", () -> SkillBrief.plan(null, root(a), catalog));
        packageData.remove(first.packageId());
        assertFalse(bindings.read(a.id()).available());
        assertCode("workflow_binding_unavailable", () -> SkillBrief.plan(null, root(a), catalog));
    }

    @Test
    void skillPickerRejectsStaleReplacementReuseAndClear() {
        var initial = bindings.syncBySkill(a.id(), first.id(), "");
        var current = bindings.syncBySkill(a.id(), second.id(), initial.workflowId());
        assertCode("workflow_binding_changed", () -> bindings.syncBySkill(a.id(), first.id(), ""));
        assertCode("workflow_binding_changed", () -> bindings.syncBySkill(a.id(), second.id(), initial.workflowId()));
        assertCode("workflow_binding_changed", () -> bindings.syncBySkill(a.id(), null, initial.workflowId()));
        assertEquals(current.workflowId(), bindings.read(a.id()).workflowId());
        assertNull(bindings.syncBySkill(a.id(), null, current.workflowId()));
        assertCode("workflow_binding_changed", () -> bindings.syncBySkill(a.id(), null, current.workflowId()));
    }

    @Test
    void syncBySkillBindsSelectedSkillAndUnbindsOnAutoOrNone() {
        var bound = bindings.syncBySkill(a.id(), first.id());
        assertNotNull(bound);
        assertEquals(first.id(), bound.skillId());
        assertTrue(bound.available());

        // 切换到第二个技能时自动改绑，不再粘在旧技能工作流上
        var switched = bindings.syncBySkill(a.id(), second.id());
        assertNotNull(switched);
        assertEquals(second.id(), switched.skillId());

        // 切回 auto / none / null 时解绑，让项目使用通用工作流
        assertNull(bindings.syncBySkill(a.id(), "auto"));
        assertNull(bindings.read(a.id()));
        bindings.syncBySkill(a.id(), first.id());
        assertNull(bindings.syncBySkill(a.id(), "none"));
        assertNull(bindings.read(a.id()));

        // 工作台开着实时预览或并发 GET 轮询（持有 participate 租约）时，syncBySkill 仍可正常绑定/复用/解绑，绝不误报 409
        try (var livePreviewLease = operations.participate(a.id())) {
            var underPreview = bindings.syncBySkill(a.id(), first.id());
            assertNotNull(underPreview);
            assertEquals(first.id(), underPreview.skillId());
            var sameAgain = bindings.syncBySkill(a.id(), first.id());
            assertEquals(underPreview.workflowId(), sameAgain.workflowId());
            assertNull(bindings.syncBySkill(a.id(), "auto"));
            assertNull(bindings.syncBySkill(a.id(), "auto"));
        }

        // 真正存在在途创作/出片独占锁时，需要变更绑定仍必须报 409 project_busy，不能抢锁破坏正在进行的制作
        operations.acquire(a.id());
        try {
            assertCode("project_busy", () -> bindings.syncBySkill(a.id(), first.id()));
        } finally {
            operations.release(a.id());
        }
    }

    static void assertCode(String expected, org.junit.jupiter.api.function.Executable action) {
        assertEquals(expected, assertThrows(ApiException.class, action).getCode());
    }

    @Test
    void expectedWorkflowIdGuardsReplaceAndDeleteWithinLock() throws Exception {
        var initial = flow(a, first);
        bindings.put(a.id(), initial);
        String before = Files.readString(bindingFile(a));
        var replacement = flow(a, second);

        assertCode("workflow_binding_changed", () -> bindings.put(a.id(), replacement, ""));
        assertCode("workflow_binding_changed", () -> bindings.put(a.id(), replacement, "wf-someone-else"));
        assertCode("workflow_binding_changed", () -> bindings.delete(a.id(), "wf-someone-else"));
        assertCode("workflow_binding_changed", () -> bindings.delete(a.id(), ""));
        assertEquals(before, Files.readString(bindingFile(a)));

        var switched = bindings.put(a.id(), replacement, initial.workflowId());
        assertEquals(replacement.workflowId(), switched.workflowId());
        String switchedBefore = Files.readString(bindingFile(a));
        assertCode("workflow_binding_changed", () -> bindings.delete(a.id(), initial.workflowId()));
        assertEquals(switchedBefore, Files.readString(bindingFile(a)));
        assertTrue(bindings.read(a.id()).available());

        bindings.delete(a.id(), replacement.workflowId());
        assertNull(bindings.read(a.id()));
        bindings.delete(a.id(), "");
        var fresh = flow(a, first);
        assertTrue(bindings.put(a.id(), fresh, "").available());
        assertCode("workflow_binding_changed", () -> bindings.delete(a.id(), ""));
        bindings.delete(a.id(), fresh.workflowId());
        assertNull(bindings.read(a.id()));
        assertFalse(operations.isBusy(a.id()));
    }

    @Test
    void documentGuardReadsCurrentDefaultBindingReference() throws Exception {
        var request = flow(a, first);
        bindings.put(a.id(), request);
        var guard = new ProjectWorkflowBindingDocumentGuard(projects);
        assertTrue(guard.referencesWorkflow(a.id(), request.workflowId()));
        assertFalse(guard.referencesWorkflow(b.id(), request.workflowId()));
        assertFalse(guard.referencesWorkflow(a.id(), "wf-other"));
        bindings.delete(a.id());
        assertFalse(guard.referencesWorkflow(a.id(), request.workflowId()));
    }

    @Test
    void syncBySkillCreatesReferenceWithoutReusingCanvasAndReusesLegacyReference() throws Exception {
        String canvasId = "wf-canvas-" + UUID.randomUUID();
        ObjectNode canvas = json.createObjectNode().put("id", canvasId).put("name", "手动画布")
                .put("path", "prompt-first").put("projectId", a.id()).put("sourceSkillId", first.id());
        canvas.putArray("nodes").addObject().put("id", "n1");
        canvas.putArray("edges");
        canvas.putObject("sourceSkillMeta").put("name", first.name()).put("packageId", first.packageId())
                .put("source", first.source()).put("commitSha", first.commitSha()).put("skillPath", first.skillPath());
        workflows.put(canvasId, new LocalStateStore.Document("workflow", canvasId, a.id(), 1, canvas, false, Instant.now().toString()));

        var bound = bindings.syncBySkill(a.id(), first.id());
        assertNotEquals(canvasId, bound.workflowId(), "普通画布不能被自动同步意外复用为技能引用");
        JsonNode created = workflows.get(bound.workflowId()).data();
        assertEquals("skill-reference", created.path("definitionKind").asText());
        assertEquals(1, created.path("revision").asInt());
        assertEquals("external-motion工作流", created.path("name").asText());
        assertFalse(created.path("createdAt").asText().isBlank());
        assertFalse(created.path("updatedAt").asText().isBlank());
        assertEquals("external-motion", created.path("sourceSkillMeta").path("name").asText());
        assertFalse(created.path("sourceSkillMeta").path("builtin").asBoolean());
        assertFalse(created.has("path"));
        assertFalse(created.has("nodes"));
        var again = bindings.syncBySkill(a.id(), first.id());
        assertEquals(bound.workflowId(), again.workflowId());
        assertEquals(2, workflows.size(), "再次同步复用同一引用，不重复建定义");

        // 旧记录没有 definitionKind/revision/时间，仍按无图引用兼容复用，并避免重复工作流后缀。
        String legacyId = "wf-legacy-" + UUID.randomUUID();
        ObjectNode legacy = json.createObjectNode().put("id", legacyId)
                .put("name", first.name() + "工作流工作流").put("projectId", b.id()).put("sourceSkillId", first.id());
        legacy.putObject("sourceSkillMeta").put("packageId", first.packageId()).put("source", first.source())
                .put("commitSha", first.commitSha()).put("skillPath", first.skillPath());
        workflows.put(legacyId, new LocalStateStore.Document("workflow", legacyId, b.id(), 1, legacy, false, Instant.now().toString()));
        bindings.delete(a.id());
        var reused = bindings.syncBySkill(b.id(), first.id());
        assertEquals(legacyId, reused.workflowId());
        assertEquals("external-motion工作流", reused.workflowName());
        assertEquals(3, workflows.size());
    }

    @Test
    void syncBySkillBuiltinMarksSourceAndAvoidsDuplicateWorkflowSuffix() {
        SkillCatalog builtinCatalog = mock(SkillCatalog.class);
        var meta = new SkillCatalog.AvailableSkill(BuiltinSkills.PACKAGE_ID + ".0123456789ab", BuiltinSkills.PACKAGE_ID,
                BuiltinSkills.SOURCE, "builtin", "口播工作流", "描述", "fm-demo/SKILL.md", "fm-demo", true, 1, true);
        when(builtinCatalog.find(meta.id())).thenReturn(Optional.of(meta));
        BuiltinSkills builtins = mock(BuiltinSkills.class);
        when(builtins.entries()).thenReturn(List.of(new BuiltinSkills.Entry("fm-demo", "口播工作流", "描述",
                Map.of("SKILL.md", new byte[] { 1 }))));
        var service = new ProjectWorkflowBindingService(projects, builtinCatalog, packages, documents, operations, jobs,
                json, builtins, packageRoot.toString());

        var bound = service.syncBySkill(a.id(), meta.id());
        assertEquals("口播工作流", bound.workflowName());
        assertEquals("口播工作流", bound.name());
        JsonNode created = workflows.get(bound.workflowId()).data();
        assertEquals("口播工作流", created.path("name").asText());
        assertEquals("skill-reference", created.path("definitionKind").asText());
        assertTrue(created.path("sourceSkillMeta").path("builtin").asBoolean());
        assertEquals("口播工作流", created.path("sourceSkillMeta").path("name").asText());
        assertEquals(1, created.path("revision").asInt());
        assertFalse(created.path("createdAt").asText().isBlank());
        assertFalse(created.path("updatedAt").asText().isBlank());
    }

    @Test
    void syncBySkillPinsCheckedMultiStepRevisionAndRejectsUncheckedIntegration() throws Exception {
        SkillIntegrationService integrations = mock(SkillIntegrationService.class);
        bindings.setIntegrations(integrations);
        JsonNode spec = json.readTree("{\"purpose\":\"video\"}");
        var source = new SkillIntegration.Source(first.packageId(), first.commitSha(), first.skillPath(), "hash");
        var checked = new SkillIntegration(first.id(), 4, "checked", source, spec, List.of(), true, Instant.now().toString());
        when(integrations.read(first.id())).thenReturn(checked);
        when(integrations.requireExecutable(first.id(), 4)).thenReturn(checked);

        // 旧引用固定的是修订 3，不能被自动同步拿来当修订 4 的绑定；新建引用并固定 4。
        String oldId = "wf-old-rev-" + UUID.randomUUID();
        ObjectNode old = json.createObjectNode().put("id", oldId).put("name", "旧多步流程").put("projectId", a.id())
                .put("sourceSkillId", first.id()).put("sourceIntegrationRevision", 3).put("definitionKind", "skill-reference");
        old.putObject("sourceSkillMeta").put("name", first.name()).put("packageId", first.packageId())
                .put("source", first.source()).put("commitSha", first.commitSha()).put("skillPath", first.skillPath());
        workflows.put(oldId, new LocalStateStore.Document("workflow", oldId, a.id(), 3, old, false, Instant.now().toString()));

        var bound = bindings.syncBySkill(a.id(), first.id());
        assertNotEquals(oldId, bound.workflowId());
        assertEquals(4L, bound.integrationRevision());
        JsonNode created = workflows.get(bound.workflowId()).data();
        assertEquals(4, created.path("sourceIntegrationRevision").asInt());
        assertEquals("skill-reference", created.path("definitionKind").asText());
        assertEquals("external-motion工作流", created.path("name").asText());

        var draft = new SkillIntegration(first.id(), 5, "draft", source, spec, List.of(), false, null);
        when(integrations.read(first.id())).thenReturn(draft);
        assertCode("workflow_binding_mismatch", () -> bindings.syncBySkill(b.id(), first.id()));
        assertNull(bindings.read(b.id()));
    }
}
