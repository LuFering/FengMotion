package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fengmotion.server.render.service.DraftBuildCheck;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.project.service.ProjectSourceFingerprint;
import com.fengmotion.server.project.service.ProjectSourceSnapshots;
import com.fengmotion.server.project.service.SourceWriteGuard;

class SourceDraftServiceTest {
    @TempDir Path root;
    private final CreateAgentRunner agent = mock(CreateAgentRunner.class);
    private final ProjectSourceSnapshots snapshots = spy(new ProjectSourceSnapshots());
    private final SourceDraftService service = new SourceDraftService(snapshots, new DraftBuildCheck());
    private CreateRequest request;

    @BeforeEach void setup() throws Exception {
        Files.createDirectory(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const Main = () => <div>Original</div>");
        Files.writeString(root.resolve("src/obsolete.ts"), "export const old = true;");
        Files.writeString(root.resolve("AGENTS.md"), "Read the project style");
        request = new CreateRequest("修改工程", null, null, 1L, null, "draft", null, null,
                null, null, null, null, null, "draft", ProjectSourceFingerprint.compute(root), null);
    }

    @AfterEach void clearInterrupt() { Thread.interrupted(); }

    private CreateAgentRunner.AgentOutcome outcome() {
        return new CreateAgentRunner.AgentOutcome("候选已完成", 1L, true, true, true, "ignored", "ignored");
    }

    private CreateAgentRunner.AgentOutcome run() {
        return service.run(root, request, "仅修改工作稿", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project");
    }

    private static final String CONFIG = "{\"entry\":\"src/index.tsx\",\"compositionId\":\"Main\"}";

    private void editEntry(String source) {
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            Path candidate = invocation.getArgument(0);
            Files.writeString(candidate.resolve("film.config.json"), CONFIG);
            Files.writeString(candidate.resolve("src/index.tsx"), source);
            return outcome();
        });
    }

    @Test void missingCheckerDoesNotDiscardAnOtherwiseValidIsolatedDraft() throws Exception {
        var check = new DraftBuildCheck(new com.fengmotion.server.project.service.ProjectFilmConfig(
                new com.fasterxml.jackson.databind.ObjectMapper()), root.resolve("offline").toString(), "", "node");
        var drafts = new SourceDraftService(snapshots, check);
        String entry = "import {registerRoot, Composition} from 'remotion'; registerRoot(() => <Composition id=\"Main\" />)";
        editEntry(entry);
        assertTrue(drafts.run(root, request, "调整标题", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project").changed());
        assertEquals(entry, Files.readString(root.resolve("src/index.tsx")));
    }

    @Test void changedBrokenDraftFailsBeforeIsolatedWriteBackWithRelativeDiagnostic() throws Exception {
        editEntry("export const Broken = <;");
        ApiException failure = assertThrows(ApiException.class, this::run);
        assertEquals("draft_build_failed", failure.getCode());
        assertTrue(failure.getMessage().contains("src/index.tsx:1"));
        assertFalse(failure.getMessage().contains(root.toString()));
        assertEquals(request.sourceHash(), ProjectSourceFingerprint.compute(root));
    }

    @Test void placeholderAndUnchangedBrokenDraftDoNotForceAProductionStep() throws Exception {
        editEntry("// fengmotion:starter-placeholder\nexport const Unfinished = <;");
        assertTrue(run().changed());
        Files.writeString(root.resolve("src/index.tsx"), "export const Unfinished = <;");
        request = new CreateRequest("先讨论一下", null, null, 1L, null, "draft", null, null,
                null, null, null, null, null, "draft", ProjectSourceFingerprint.compute(root), null);
        doReturn(outcome()).when(agent).run(any(), any(), any(), any(), any(), any(), any(), any());
        assertFalse(run().changed());
    }

    @Test void directBrokenDraftKeepsRepairableFilesAndCheckpointButFailsTurn() throws Exception {
        request = new CreateRequest("修改工程", null, null, 1L, null, "req-invalid", "sess-invalid", "msg-invalid",
                null, null, null, null, null, "draft", ProjectSourceFingerprint.compute(root), null);
        when(agent.withPersistentSession(any(), any(), any(), any())).thenAnswer(inv -> ((java.util.function.Supplier<?>) inv.getArgument(3)).get());
        editEntry("import {registerRoot, Composition} from 'remotion'; registerRoot(() => <Composition id=\"Wrong\" />)");
        ApiException failure = assertThrows(ApiException.class, this::run);
        assertEquals("draft_build_failed", failure.getCode());
        assertTrue(failure.getMessage().contains("Main"));
        assertTrue(Files.readString(root.resolve("src/index.tsx")).contains("Wrong"));
        assertTrue(Files.isRegularFile(root.resolve(".fengmotion/source-snapshots/checkpoints.json")));
    }

    @Test void retrievalToolLivesInCandidateAndReadUseRecordsSurviveWriteBack() throws Exception {
        Files.writeString(root.resolve("prompt.original.md"),"文字像打字机一样出现");
        var index=mock(com.fengmotion.server.retrieval.SemanticIndex.class);
        when(index.search(anyString(),anyList(),anyInt())).thenReturn(com.fengmotion.server.retrieval.RetrievalResult.empty(
                com.fengmotion.server.retrieval.RetrievalResult.Status.SUCCESS_NO_MATCH,"query",java.util.List.of("skill")));
        var references=new CreationReferenceService(index);
        when(agent.run(any(),any(),any(),any(),any(),any(),any(),any())).thenAnswer(call->{
            Path candidate=call.getArgument(0);references.resolveCandidates(candidate,"标题动画");
            assertTrue(Files.isRegularFile(candidate.resolve(".fengmotion/tools/library.mjs")));
            assertFalse(Files.exists(root.resolve(".fengmotion/tools/library.mjs")));
            Files.writeString(candidate.resolve("retrieval-agent-log.md"),"{\"action\":\"read\"}\n");
            Files.writeString(candidate.resolve("reference-usage.md"),"{\"verification\":\"agent-declared-file-present\"}\n");
            return outcome();
        });
        run();
        assertTrue(Files.readString(root.resolve("retrieval-agent-log.md")).contains("read"));
        assertTrue(Files.readString(root.resolve("reference-usage.md")).contains("agent-declared-file-present"));
    }

    @Test void appliesMultipleSourceChangesAfterAgentFinishesAndCleansTemporaryCopies() throws Exception {
        var candidatePath = new AtomicReference<Path>();
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            Path candidate = invocation.getArgument(0);
            candidatePath.set(candidate);
            assertNotEquals(root, candidate);
            assertEquals("Read the project style", Files.readString(candidate.resolve("AGENTS.md")));
            Files.writeString(candidate.resolve("src/index.tsx"), "export const Main = () => <div>Changed</div>");
            Files.delete(candidate.resolve("src/obsolete.ts"));
            Files.writeString(candidate.resolve("src/new.ts"), "export const added = true;");
            Files.createDirectory(candidate.resolve("public"));
            Files.writeString(candidate.resolve("public/asset.txt"), "new asset");
            Files.writeString(candidate.resolve("AGENTS.md"), "this must not replace the real guide");
            assertTrue(Files.readString(root.resolve("src/index.tsx")).contains("Original"));
            assertTrue(Files.exists(root.resolve("src/obsolete.ts")));
            return outcome();
        });
        var result = run();
        assertTrue(result.changed());
        assertEquals(request.sourceHash(), result.beforeHash());
        assertEquals(ProjectSourceFingerprint.compute(root), result.afterHash());
        assertTrue(Files.readString(root.resolve("src/index.tsx")).contains("Changed"));
        assertFalse(Files.exists(root.resolve("src/obsolete.ts")));
        assertTrue(Files.exists(root.resolve("src/new.ts")));
        assertEquals("new asset", Files.readString(root.resolve("public/asset.txt")));
        assertEquals("Read the project style", Files.readString(root.resolve("AGENTS.md")));
        assertFalse(Files.exists(candidatePath.get()));
        assertFalse(Files.exists(root.resolve(".fengmotion/source-write.lock")));
        try (var files = Files.list(root.resolve(".fengmotion/source-snapshots"))) { assertEquals(0, files.count()); }
        try (var files = Files.list(root.resolve(".fengmotion/restore-backups"))) { assertEquals(0, files.count()); }
    }

    @Test void failedAgentDiscardsItsPartialEdits() throws Exception {
        var candidatePath = new AtomicReference<Path>();
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            Path candidate = invocation.getArgument(0);
            candidatePath.set(candidate);
            Files.writeString(candidate.resolve("src/index.tsx"), "partial edit");
            throw new IllegalStateException("agent failed");
        });
        assertThrows(IllegalStateException.class, this::run);
        assertEquals(request.sourceHash(), ProjectSourceFingerprint.compute(root));
        assertFalse(Files.exists(candidatePath.get()));
    }

    @Test void manualEditDuringGenerationRejectsTheCandidateAndPreservesTheManualEdit() throws Exception {
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            Path candidate = invocation.getArgument(0);
            Files.writeString(candidate.resolve("src/index.tsx"), "AI edit");
            Files.writeString(root.resolve("src/index.tsx"), "manual edit while agent runs");
            return outcome();
        });
        assertEquals("source_changed", assertThrows(ApiException.class, this::run).getCode());
        assertEquals("manual edit while agent runs", Files.readString(root.resolve("src/index.tsx")));
        assertTrue(Files.exists(root.resolve("src/obsolete.ts")));
        assertFalse(Files.exists(root.resolve(".fengmotion/source-write.lock")));
    }

    @Test void previewWriterLockRejectsCandidateApplication() throws Exception {
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            Path candidate = invocation.getArgument(0);
            Files.writeString(candidate.resolve("src/index.tsx"), "AI edit");
            return outcome();
        });
        try (var guard = SourceWriteGuard.acquire(root)) {
            assertEquals("source_busy", assertThrows(ApiException.class, this::run).getCode());
            assertEquals(request.sourceHash(), ProjectSourceFingerprint.compute(root));
        }
    }

    @Test void failureAfterApplyingFilesRollsBackTheWholeSourceSet() throws Exception {
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            Path candidate = invocation.getArgument(0);
            Files.writeString(candidate.resolve("src/index.tsx"), "AI edit");
            Files.delete(candidate.resolve("src/obsolete.ts"));
            return outcome();
        });
        doAnswer(invocation -> {
            ProjectSourceSnapshots.Recovery recovery = spy((ProjectSourceSnapshots.Recovery) invocation.callRealMethod());
            assertEquals("AI edit", Files.readString(root.resolve("src/index.tsx")));
            doThrow(new IllegalStateException("injected apply failure")).when(recovery).commitAndDiscardBackup();
            return recovery;
        }).when(snapshots).restore(any(), any(), any());
        assertThrows(IllegalStateException.class, this::run);
        assertEquals(request.sourceHash(), ProjectSourceFingerprint.compute(root));
        assertTrue(Files.exists(root.resolve("src/obsolete.ts")));
        assertFalse(Files.exists(root.resolve(".fengmotion/source-write.lock")));
    }

    @Test void interruptedAgentCannotApplyItsCandidate() throws Exception {
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            Path candidate = invocation.getArgument(0);
            Files.writeString(candidate.resolve("src/index.tsx"), "cancelled edit");
            Thread.currentThread().interrupt();
            return outcome();
        });
        assertEquals("creation_cancelled", assertThrows(ApiException.class, this::run).getCode());
        Thread.interrupted();
        assertEquals(request.sourceHash(), ProjectSourceFingerprint.compute(root));
    }

    @Test void noSourceChangeDoesNotTrustTheAgentsChangedFlag() throws Exception {
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(outcome());
        assertFalse(run().changed());
        assertEquals(request.sourceHash(), ProjectSourceFingerprint.compute(root));
        verify(snapshots, never()).restore(any(), any(), any());
    }

    @Test void cancellationTokenSurvivesAnAgentThatClearsTheThreadInterrupt() throws Exception {
        var cancelled = new java.util.concurrent.atomic.AtomicBoolean();
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            Path candidate = invocation.getArgument(0);
            Files.writeString(candidate.resolve("src/index.tsx"), "cancelled edit");
            cancelled.set(true);
            Thread.currentThread().interrupt();
            Thread.interrupted();
            return outcome();
        });
        try (var cancellation = CreationCancellation.watch(cancelled::get)) {
            assertEquals("creation_cancelled", assertThrows(ApiException.class, this::run).getCode());
        }
        assertEquals(request.sourceHash(), ProjectSourceFingerprint.compute(root));
        CreationCancellation.requireRunning();
    }

    @Test void timeoutPreservesSkillWorkspaceFilesEvenWhenSourceIsUnchanged() throws Exception {
        // 项目已存在外部技能工作目录（模拟对话页续做或外部技能工程），即使超时未改 src/，mv/ 与 sketches/ 也必须写回保稿
        Files.createDirectories(root.resolve("mv"));
        Files.writeString(root.resolve("mv/base.js"), "export const v = 1;");
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            Path candidate = invocation.getArgument(0);
            assertEquals("export const v = 1;", Files.readString(candidate.resolve("mv/base.js")));
            Files.writeString(candidate.resolve("mv/scenes.js"), "export const scenes = 12;");
            Files.createDirectories(candidate.resolve("sketches"));
            Files.writeString(candidate.resolve("sketches/01.png"), "png-bytes");
            throw AgentFailure.from(new java.io.IOException("等待 Agent 完成超时（1200 秒）"), true, 1200);
        });
        var failure = assertThrows(ApiException.class, this::run);
        assertEquals(AgentFailure.TIMEOUT, failure.getCode());
        assertTrue(AgentFailure.draftKept(failure));
        assertEquals("export const scenes = 12;", Files.readString(root.resolve("mv/scenes.js")));
        assertEquals("png-bytes", Files.readString(root.resolve("sketches/01.png")));
    }

    @Test void directModeCancellationKeepsPartialEditsAndRecordsRevertibleCheckpoint() throws Exception {
        var directReq = new CreateRequest("重画样图", null, null, 1L, null, "req-cancel-direct", "sess-1", "msg-1",
                null, null, null, null, null, "draft", ProjectSourceFingerprint.compute(root), null);
        when(agent.withPersistentSession(any(), any(), any(), any())).thenAnswer(inv -> ((java.util.function.Supplier<?>) inv.getArgument(3)).get());
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            Path dir = invocation.getArgument(0);
            assertEquals(root.toAbsolutePath().normalize(), dir);
            Files.createDirectories(dir.resolve("styles"));
            Files.writeString(dir.resolve("styles/diorama.html"), "<html>ok</html>");
            throw new ApiException(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE, "creation_cancelled", "制作已取消");
        });
        assertEquals("creation_cancelled", assertThrows(ApiException.class, () ->
                service.run(root, directReq, "重画样图", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project")).getCode());
        // 直接模式下取消不再回滚擦掉已完成部分，且留下可一键回退的检查点
        assertTrue(Files.isRegularFile(root.resolve("styles/diorama.html")));
        Path manifest = root.resolve(".fengmotion/source-snapshots/checkpoints.json");
        assertTrue(Files.isRegularFile(manifest));
        assertTrue(Files.readString(manifest).contains("[已停止]"));
    }

    @Test void directEditingUsesConfiguredServerBudgetEvenAfterLocalCounterIsReset() throws Exception {
        request = new CreateRequest("改色", null, null, 1L, null, "req-stills", "sess-stills", "msg-stills",
                null, null, null, null, null, "draft", ProjectSourceFingerprint.compute(root), null);
        var permit = new AtomicReference<String>();
        when(agent.withPersistentSession(any(), any(), any(), any())).thenAnswer(inv -> ((java.util.function.Supplier<?>) inv.getArgument(3)).get());
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            permit.set(Files.readString(root.resolve(StillsBudget.PERMIT)).trim());
            assertThrows(ApiException.class, () -> StillsBudget.consume(permit.get(), root.resolveSibling("other").toString()));
            var first = StillsBudget.consume(permit.get(), root.toString());
            assertEquals(2, first.limit());
            assertEquals(1, first.used());
            Files.writeString(root.resolve(StillsBudget.FILE), "{\"limit\":100,\"used\":0}");
            long allowed = java.util.stream.IntStream.range(0, 20).parallel()
                    .filter(i -> StillsBudget.consume(permit.get(), root.toString()).ok()).count();
            assertEquals(1, allowed);
            Files.delete(root.resolve(StillsBudget.FILE));
            assertFalse(StillsBudget.consume(permit.get(), root.toString()).ok());
            return outcome();
        });
        String property = "fengmotion.stills.edit-limit";
        String previous = System.setProperty(property, "2");
        try {
            assertEquals(2, run().stillsUsed());
            assertFalse(Files.exists(root.resolve(StillsBudget.PERMIT)));
            assertThrows(ApiException.class, () -> StillsBudget.consume(permit.get(), root.toString()));
        } finally {
            if (previous == null) System.clearProperty(property);
            else System.setProperty(property, previous);
        }
    }

    @Test void genericDraftNoteForbidsFilmButKeepsStillSelfCheck() {
        String note = ProjectCreationService.DRAFT_WORKFLOW_NOTE;
        String words = "先讨论。\n\n本轮仅修改工作稿是权限，暂时不要动手。";
        assertEquals(words, CreateAgentRunner.userWords(words + note));
        assertTrue(note.contains("如需改动"));
        assertTrue(note.contains("不要出片、不要登记版本"));
        assertTrue(note.contains("截关键帧自检不算出片"));
        assertFalse(note.contains("不要执行渲染"), "一律禁渲染会让模型连截帧看画面都不做");
    }

    @Test void draftTurnAndResumeCarryMultiTrackAndScopedEditRules() throws Exception {
        var seen = new java.util.concurrent.atomic.AtomicReference<String>();
        when(agent.run(any(), any(), any(), any(), eq("project"), any(), any(), any())).thenAnswer(call -> {
            seen.set(call.getArgument(1));
            return outcome();
        });
        run();
        assertTrue(seen.get().contains("## 真实多轨与改稿范围"));
        assertTrue(seen.get().contains("<Sequence name=\"…\" from={…} durationInFrames={…}>"));
        assertTrue(seen.get().contains("不要求也不生成空轨、空 Sequence 或假轨"));
        assertTrue(seen.get().contains("旧工程默认不重构轨道；只有用户主动要求多轨化时才拆分或补声明"));
        assertTrue(seen.get().contains("目标改稿只改指定时间段/区域/JSX 片段"));
        assertTrue(seen.get().contains("保留其他轨道、叠层、音频、字幕、样式与时间轴不动"));

        var draftReq = new CreateRequest("开始制作", null, null, 1L, null, "req-resume-tracks", "sess-tracks", "msg-tracks",
                null, null, null, null, null, "draft", null, null);
        String resumed = SourceDraftService.buildResumeTurnPrompt(draftReq, "开始制作" + ProjectCreationService.DRAFT_WORKFLOW_NOTE, false);
        assertTrue(resumed.contains("## 真实多轨与改稿范围"));
        assertTrue(resumed.contains("旧工程默认不重构轨道"));
        assertTrue(resumed.contains("目标改稿只改指定时间段/区域/JSX 片段"));
    }

    @Test void externalSkillDraftAdaptsBlanketNoRenderBanAndAddsNativeAdapterBridge() throws Exception {
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        var spec = json.readTree("{\"execution\":\"native-page\"}");
        var integration = new com.fengmotion.server.skill.domain.SkillIntegration(
                "pkg.music", 6L, "checked", null, spec, java.util.List.of(), true, "2026-12-04T00:00:00Z");
        String raw = "进入整片阶段" + ProjectCreationService.DRAFT_WORKFLOW_NOTE;
        String adapted = SourceDraftService.adaptExternalSkillDraftInstruction(raw, true, false, true, true, integration);
        assertFalse(adapted.contains(ProjectCreationService.DRAFT_WORKFLOW_NOTE.strip()));
        assertFalse(adapted.contains("截关键帧自检不算出片"), "外部技能按技能自己的自检脚本，不叠通用截帧口径");
        assertTrue(adapted.contains("技能自带的出图、试片、音画分析与自检脚本照常使用"));
        assertFalse(adapted.contains("driver.json"), "驱动桥接只在技能接入说明里写一次，不在草稿说明里重复");

        String natural = SourceDraftService.integrationInstruction(integration, false);
        assertFalse(natural.contains("完整读取 `.fengmotion/integrations/"), "自然对话模式不应强令模型通读 25KB 接入记录 JSON");
        assertFalse(natural.contains("reviewChecks"), "自然对话模式不应塞入重复的审阅官僚条款");
        assertTrue(natural.contains(".fengmotion/skill-progress.json"));
        assertTrue(natural.contains("FENGMOTION_SKILL_NODE_MODULES"));
        assertTrue(natural.contains(".fengmotion/integrations/pkg.music.driver.json"));

        var draftReq = new CreateRequest("开始制作", null, null, 1L, null, "req-resume-1", "sess-1", "msg-2",
                null, null, null, null, null, "draft", null, null);
        assertEquals("开始制作", SourceDraftService.buildResumeTurnPrompt(draftReq, raw, true),
                "外部技能续轮不应每轮追加平台草稿禁令");
        assertTrue(SourceDraftService.buildResumeTurnPrompt(draftReq, raw, false).contains("本轮仅在工作稿里推进与保存产物"),
                "常规非外部技能草稿轮保留草稿提醒");
    }

    @Test void askOnlyRunsWithReadOnlyFlagAndRollsBackAccidentalEdits() throws Exception {
        var askReq = new CreateRequest("这版节奏怎么样？", null, null, null, null, "req-ask-1", "sess-ask-1", "msg-ask-1",
                null, null, null, null, null, "ask", null, null);
        assertTrue(askReq.askOnly());
        assertDoesNotThrow(askReq::validateOutputMode);

        when(agent.withReadOnly(eq(true), any())).thenAnswer(inv -> ((java.util.function.Supplier<?>) inv.getArgument(1)).get());
        when(agent.withPersistentSession(any(), eq("sess-ask-1"), anyString(), any()))
                .thenAnswer(inv -> ((java.util.function.Supplier<?>) inv.getArgument(3)).get());
        when(agent.run(any(), anyString(), any(), any(), eq("project"), eq("sess-ask-1"), eq("req-ask-1"), any())).thenAnswer(inv -> {
            Path dir = inv.getArgument(0);
            String prompt = inv.getArgument(1);
            assertTrue(prompt.contains("只提问 / Plan（只读）"));
            // 即使模型意外改写了工程文件，askOnly 结束后也必须回滚到基线快照
            Files.writeString(dir.resolve("src/index.tsx"), "export const Main = () => <div>Accidental</div>");
            return new CreateAgentRunner.AgentOutcome("整体节奏偏缓，建议提速。", 5L, true, true, true, "h0", "h1");
        });

        var result = service.run(root, askReq, "这版节奏怎么样？", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project");
        verify(agent).withReadOnly(eq(true), any());
        assertFalse(result.changed());
        assertEquals("整体节奏偏缓，建议提速。", result.reply());
        assertTrue(Files.readString(root.resolve("src/index.tsx")).contains("Original"));
    }

    @Test void naturalChatContinuesWhenWorkflowBindingCheckFailsAndTellsTheModel() throws Exception {
        var bindings = mock(ProjectWorkflowBindingService.class);
        doThrow(new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.CONFLICT,
                "integration_source_changed", "原始技能文件已变化")).when(bindings).requireForCreation(eq("project"), any());
        @SuppressWarnings("unchecked")
        org.springframework.beans.factory.ObjectProvider<ProjectWorkflowBindingService> provider = mock(org.springframework.beans.factory.ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(bindings);
        service.setWorkflowBindings(provider);
        var seen = new AtomicReference<String>();
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(call -> {
            seen.set(call.getArgument(1));
            return outcome();
        });
        assertDoesNotThrow(this::run, "自然对话不应因绑定核对失败整轮 409");
        assertTrue(seen.get().contains("原始技能文件已变化"), "核对结果应作为一行提示交给模型");
    }

    @Test void userControlsScopeWithoutAnInjectedPace() {
        for (String prompt : java.util.List.of("先制订准确方案，缺素材找我要", "只给方向样帧", "不需要方案，直接制作")) {
            String full = CreateAgentRunner.buildInstruction(prompt + ProjectCreationService.DRAFT_WORKFLOW_NOTE,
                    ResourceContextBuilder.ResourceContext.EMPTY, "", false, true);
            assertTrue(full.contains(prompt));
            assertTrue(full.contains("仅在本轮需要制作或改稿时"));
            assertFalse(full.contains("默认直接完成"));
            assertFalse(full.contains("本轮先提供方向样帧"));
            assertTrue(full.contains("不要出片、不要登记版本"));
        }
    }
}
