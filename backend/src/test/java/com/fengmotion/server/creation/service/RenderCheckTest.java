package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.creation.domain.CreationSessionAccess;
import com.fengmotion.server.creation.store.CreationTaskStore;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.service.ProjectSourceSnapshots;
import com.fengmotion.server.project.store.CreationStateStore;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.project.store.ProjectSceneRepository;
import com.fengmotion.server.workflow.service.WorkflowProjectService;

/** 第九轮 F1：出片前的可渲染性检查、失败回灌一次、仍失败以白话原因结束、不占自检次数。 */
class RenderCheckTest {
    static final String TDZ = "渲染失败：Cannot access 'Hatch' before initialization（位置：src/Scene.tsx 第 12 行）";

    @TempDir Path root;
    private final CreateAgentRunner agent = mock(CreateAgentRunner.class);
    private final SourceDraftService drafts = new SourceDraftService(new ProjectSourceSnapshots());
    private final List<String> instructions = new ArrayList<>();
    private CreateRequest request;

    @BeforeEach void setup() throws Exception {
        Files.createDirectory(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const Main = () => <div>Original</div>");
        request = new CreateRequest("做一条十秒的片子", null, null, null, null, "req-1", null, null,
                null, null, null, null, null, null);
        /* 每次被问都改一下源码：第一次是「写坏的」版本，回灌那次是「修好的」版本。 */
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            Path candidate = invocation.getArgument(0);
            instructions.add(invocation.getArgument(1));
            Files.writeString(candidate.resolve("src/index.tsx"), "export const Main = () => <div>v" + instructions.size() + "</div>");
            return new CreateAgentRunner.AgentOutcome("第 " + instructions.size() + " 次回复", 5, true, true, true, "a", "b");
        });
    }

    private static ApiException tdz() {
        return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "render_failed", TDZ);
    }

    private CreateAgentRunner.AgentOutcome run(RenderCheck.Prober prober) {
        return drafts.run(root, request, "做片", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project", false,
                workspace -> null, prober);
    }

    @Test
    @DisplayName("检查失败 → 精简报错回灌给 Agent 修一次 → 再检查通过，修好的代码写回项目")
    void failingCheckIsFedBackOnceAndThenPasses() throws Exception {
        var calls = new AtomicInteger();
        var outcome = run(workspace -> {
            if (calls.incrementAndGet() == 1) throw tdz();
            return List.of(0, 75, 149);
        });
        assertEquals(2, calls.get(), "修完要再检查一次");
        assertEquals(2, instructions.size(), "只回灌一次");
        String followUp = instructions.get(1);
        assertTrue(followUp.contains("出片前检查没通过"));
        assertTrue(followUp.contains("Cannot access 'Hatch' before initialization"));
        assertTrue(followUp.contains("src/Scene.tsx 第 12 行"), "回灌要带出错文件行");
        assertFalse(followUp.contains("渲染失败："), "前缀精简掉");
        var check = outcome.renderCheck();
        assertTrue(check.passed());
        assertTrue(check.followUp());
        assertFalse(check.failed());
        assertEquals(List.of(0, 75, 149), check.frames());
        assertEquals("第 2 次回复", outcome.reply(), "回复以修好那一轮为准");
        assertTrue(Files.readString(root.resolve("src/index.tsx")).contains("v2"));
    }

    @Test
    @DisplayName("检查时 qa/ 还没写核对结果：打包缓存键含工作副本全部内容，先写会让检查重新打包（实测多约 40 秒）")
    void requirementResultIsWrittenAfterTheCheck() {
        request = new CreateRequest("做一条 10 秒的片子", null, null, null, null, "req-1", null, null,
                null, null, null, null, null, null);
        var seen = new java.util.concurrent.atomic.AtomicBoolean();
        var outcome = drafts.run(root, request, "做片", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project", false,
                workspace -> new RequirementChecks.Meta(300, 1920, 1080, 30), workspace -> {
                    seen.set(true);
                    assertFalse(Files.exists(workspace.resolve(RequirementChecks.RESULT_FILE)), "检查之前不写核对结果");
                    assertTrue(Files.exists(workspace.resolve(RequirementChecks.REQUIREMENTS_FILE)));
                    return List.of(0, 150, 299);
                });
        assertTrue(seen.get());
        assertNotNull(outcome.checks(), "核对照常做");
        assertTrue(outcome.renderCheck().passed());
    }

    @Test
    @DisplayName("回灌修好渲染错误后重新核对：先前读合成规格同样报错记成「无法核对」，修好后时长 / 画幅按新代码核对")
    void requirementsAreReverifiedAfterRenderFix() {
        request = new CreateRequest("做一条 10 秒的 16:9 片子", null, null, null, null, "req-1", null, null,
                null, null, null, null, null, null);
        var probes = new AtomicInteger();
        var outcome = drafts.run(root, request, "做片", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project", false,
                workspace -> {
                    /* 与实测一致：写坏的那一版连选合成都会抛 TDZ。 */
                    if (instructions.size() < 2) throw tdz();
                    return new RequirementChecks.Meta(300, 1920, 1080, 30);
                },
                workspace -> {
                    if (probes.incrementAndGet() == 1) throw tdz();
                    return auditFrames(workspace, true, List.of(0, 150, 299));
                });
        assertTrue(outcome.renderCheck().passed());
        assertTrue(outcome.renderCheck().followUp());
        var checks = outcome.checks();
        assertNotNull(checks);
        assertTrue(checks.unverifiable().isEmpty(), "修好后不该再是无法核对：" + checks.unverifiable());
        assertEquals(checks.total(), checks.passed());
        assertEquals(2, instructions.size(), "重新核对不再回灌");
    }

    @Test
    @DisplayName("一次就通过：不回灌，Agent 只被问一次")
    void passingCheckDoesNotAskAgain() {
        var outcome = run(workspace -> List.of(0, 15, 29));
        assertEquals(1, instructions.size());
        assertTrue(outcome.renderCheck().passed());
        assertFalse(outcome.renderCheck().followUp());
    }

    /** 用真实 PNG 贯通检查回调与副本清理，不用只有帧号的桩冒充画面证据。 */
    private static List<Integer> auditFrames(Path workspace, boolean content, List<Integer> frames) {
        try {
            Path dir = Files.createDirectories(workspace.resolve(RenderCheck.OUT_DIR));
            var image = new java.awt.image.BufferedImage(320, 180, java.awt.image.BufferedImage.TYPE_INT_RGB);
            var g = image.createGraphics();
            g.setColor(new java.awt.Color(70, 40, 110));
            g.fillRect(0, 0, 320, 180);
            if (content) {
                g.setColor(java.awt.Color.WHITE);
                g.fillRect(80, 45, 160, 90);
            }
            g.dispose();
            for (int frame : frames) javax.imageio.ImageIO.write(image, "png", dir.resolve(String.format("frame-%05d.png", frame)).toFile());
            return frames;
        } catch (java.io.IOException failure) {
            throw new java.io.UncheckedIOException(failure);
        }
    }

    private static RequirementChecks.Check frameCheck(CreateAgentRunner.AgentOutcome outcome) {
        return outcome.checks().items().stream().filter(i -> RequirementChecks.FRAMES.equals(i.kind())).findFirst().orElseThrow();
    }

    @Test
    @DisplayName("只有底色 → 回灌一次 → 主体恢复，核对按复查帧通过，工作稿保留修复")
    void emptyFramesAreRepairedOnce() throws Exception {
        var calls = new AtomicInteger();
        var outcome = run(workspace -> auditFrames(workspace, calls.incrementAndGet() > 1, List.of(0, 30, 60)));
        assertEquals(2, calls.get());
        assertEquals(2, instructions.size());
        assertEquals(RequirementChecks.PASSED, frameCheck(outcome).status());
        assertTrue(outcome.renderCheck().followUp());
        assertTrue(Files.readString(root.resolve("src/index.tsx")).contains("v2"));
        assertFalse(Files.exists(root.resolve(RenderCheck.OUT_DIR)));
    }

    @Test
    @DisplayName("复查后仍是纯底色：保留待确认而不是断言没有主体，不重复回灌")
    void intentionalBlankRemainsUnverified() {
        var outcome = run(workspace -> auditFrames(workspace, false, List.of(0, 30, 60)));
        assertEquals(2, instructions.size());
        assertEquals(RequirementChecks.UNVERIFIABLE, frameCheck(outcome).status());
        assertTrue(frameCheck(outcome).detail().contains("有意留白"));
    }

    @Test
    @DisplayName("首次抽帧缺失或损坏：不自动判通过，也不让 Agent 为缺失的检查证据改图")
    void unreadableInitialFramesAreUnverified() {
        var outcome = run(workspace -> {
            auditFrames(workspace, true, List.of(0));
            try {
                Files.writeString(workspace.resolve(RenderCheck.OUT_DIR).resolve("frame-00030.png"), "not a PNG");
            } catch (java.io.IOException e) { throw new java.io.UncheckedIOException(e); }
            return List.of(0, 30, 60);
        });
        assertEquals(1, instructions.size());
        assertEquals(RequirementChecks.UNVERIFIABLE, frameCheck(outcome).status());
    }

    @Test
    @DisplayName("回灌后没读到帧，不能沿用旧样本或把空列表判通过")
    void missingFollowUpFramesAreUnverified() {
        var calls = new AtomicInteger();
        var outcome = run(workspace -> calls.incrementAndGet() == 1
                ? auditFrames(workspace, false, List.of(0, 30, 60)) : List.of(0, 30, 60));
        assertEquals(2, calls.get());
        assertEquals(RequirementChecks.UNVERIFIABLE, frameCheck(outcome).status());
        assertTrue(frameCheck(outcome).detail().contains("未能完整读取"));
    }

    @Test
    @DisplayName("空镜修复后重新读取规格和需求：不能按旧帧率标秒数，不能沿用旧片长通过结果")
    void auditRepairRefreshesMetaAndRequirements() {
        request = new CreateRequest("做一条 10 秒的片子", null, null, null, null, "req-1", null, null,
                null, null, null, null, null, null);
        var outcome = drafts.run(root, request, "做片", ResourceContextBuilder.ResourceContext.EMPTY, agent, "project", false,
                workspace -> instructions.size() < 2 ? new RequirementChecks.Meta(300, 1920, 1080, 30)
                        : new RequirementChecks.Meta(300, 1920, 1080, 60),
                workspace -> auditFrames(workspace, false, List.of(0, 60, 120)));
        assertEquals(2, instructions.size());
        assertTrue(frameCheck(outcome).detail().startsWith("第 0–2 秒"));
        assertTrue(outcome.checks().items().stream().anyMatch(i -> RequirementChecks.DURATION.equals(i.kind())
                && RequirementChecks.MISSING.equals(i.status()) && i.detail().contains("实际 5.0 秒")));
    }

    @Test
    @DisplayName("明确要黑场时不回灌")
    void explicitBlackRequestSkipsButObjectionDoesNot() {
        request = new CreateRequest("结尾淡出到黑", null, null, null, null, "req-1", null, null,
                null, null, null, null, null, null);
        var outcome = run(workspace -> auditFrames(workspace, false, List.of(0, 30, 60)));
        assertEquals(1, instructions.size());
        assertTrue(outcome.checks() == null || outcome.checks().items().stream().noneMatch(i -> RequirementChecks.FRAMES.equals(i.kind())));
    }

    @Test
    @DisplayName("不要黑屏是检查要求，不能当成黑场豁免")
    void objectionToBlackStillRunsAudit() {
        request = new CreateRequest("不要黑屏", null, null, null, null, "req-1", null, null,
                null, null, null, null, null, null);
        var outcome = run(workspace -> auditFrames(workspace, false, List.of(0, 30, 60)));
        assertEquals(2, instructions.size());
        assertEquals(RequirementChecks.UNVERIFIABLE, frameCheck(outcome).status());
    }

    @Test
    @DisplayName("空镜回灌后渲染代码出错：保留失败，不沿用首次可渲染结论")
    void auditRepairCanFailRendering() {
        var calls = new AtomicInteger();
        var outcome = run(workspace -> {
            if (calls.incrementAndGet() > 1) throw tdz();
            return auditFrames(workspace, false, List.of(0, 30, 60));
        });
        assertEquals(2, instructions.size());
        assertTrue(outcome.renderCheck().failed());
        assertTrue(outcome.renderCheck().followUp());
        assertEquals(RequirementChecks.UNVERIFIABLE, frameCheck(outcome).status());
    }

    @Test
    @DisplayName("空镜回灌后渲染环境不可用：复查为跳过，不能沿用旧帧或通过结论")
    void auditRepairCanLoseRenderer() {
        var calls = new AtomicInteger();
        var outcome = run(workspace -> {
            if (calls.incrementAndGet() > 1) throw new ApiException(HttpStatus.BAD_GATEWAY, "renderer_unavailable", "无法启动渲染进程");
            return auditFrames(workspace, false, List.of(0, 30, 60));
        });
        assertEquals(2, instructions.size());
        assertTrue(outcome.renderCheck().skipped());
        assertFalse(outcome.renderCheck().passed());
        assertEquals(RequirementChecks.UNVERIFIABLE, frameCheck(outcome).status());
    }

    @Test
    @DisplayName("渲染环境本身不可用（没有 node）：不算代码问题，不回灌、不拦出片")
    void unavailableRendererIsSkippedNotFedBack() {
        var outcome = run(workspace -> {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "renderer_unavailable", "无法启动渲染进程（需要 node）");
        });
        assertEquals(1, instructions.size());
        assertTrue(outcome.renderCheck().skipped());
        assertFalse(outcome.renderCheck().failed());
    }

    @Test
    @DisplayName("没改工程（只提问）不检查；只改工作稿的轮次也不检查")
    void noChangeOrDraftSkipsTheCheck() throws Exception {
        reset(agent);
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any()))
                .thenReturn(new CreateAgentRunner.AgentOutcome("先确认方向", 1, true, true, true, "a", "b"));
        var calls = new AtomicInteger();
        var outcome = run(workspace -> { calls.incrementAndGet(); return List.of(0); });
        assertEquals(0, calls.get());
        assertNull(outcome.renderCheck());
    }

    @Test
    @DisplayName("检查不占自检次数：前后预算文件原样；Agent 次数已用完时检查照样能出帧")
    void checkDoesNotConsumeStillsBudget() throws Exception {
        Path workspace = Files.createDirectories(root.resolve("copy"));
        StillsBudget.write(workspace, 6);
        Path budget = workspace.resolve(StillsBudget.FILE);
        Files.writeString(budget, "{\"limit\":6,\"used\":6}\n");
        String before = Files.readString(budget);
        var seen = new ArrayList<String>();
        var result = RenderCheck.run(ws -> {
            try {
                /* 模拟截帧脚本的计数：读预算、记一次。用完了脚本会拒绝出帧。 */
                String text = Files.readString(ws.resolve(StillsBudget.FILE));
                seen.add(text);
                assertTrue(text.contains("\"limit\":1") && text.contains("\"used\":0"), "检查期间临时给 1 次额度");
                Files.writeString(ws.resolve(StillsBudget.FILE), "{\"limit\":1,\"used\":1}\n");
                Files.createDirectories(ws.resolve(RenderCheck.OUT_DIR));
                Files.writeString(ws.resolve(RenderCheck.OUT_DIR).resolve("frame-00000.png"), "png");
                return List.of(0);
            } catch (java.io.IOException failure) {
                throw new java.io.UncheckedIOException(failure);
            }
        }, workspace);
        assertTrue(result.passed());
        assertEquals(1, seen.size());
        assertEquals(before, Files.readString(budget), "检查后自检计数原样还原");
        assertEquals(6, StillsBudget.used(workspace));
        assertFalse(Files.exists(workspace.resolve(RenderCheck.OUT_DIR)), "检查帧不留在副本里");
    }

    @Test
    @DisplayName("原本没有预算文件：检查后也不留下预算文件")
    void missingBudgetStaysMissing() throws Exception {
        Path workspace = Files.createDirectories(root.resolve("copy"));
        RenderCheck.run(ws -> List.of(0), workspace);
        assertFalse(Files.exists(workspace.resolve(StillsBudget.FILE)));
    }

    @Test
    @DisplayName("检查失败时预算同样还原；Agent 回灌那一轮的截帧照常计数")
    void failedCheckAlsoRestoresBudget() throws Exception {
        Path workspace = Files.createDirectories(root.resolve("copy"));
        StillsBudget.write(workspace, 3);
        String before = Files.readString(workspace.resolve(StillsBudget.FILE));
        var result = RenderCheck.run(ws -> { throw tdz(); }, workspace);
        assertTrue(result.failed());
        assertEquals(before, Files.readString(workspace.resolve(StillsBudget.FILE)));
    }

    @Test
    @DisplayName("首、中、尾三帧；片子很短时去重")
    void framesAreFirstMiddleLast() {
        assertEquals(List.of(0, 75, 149), RenderCheck.frames(150));
        assertEquals(List.of(0, 1), RenderCheck.frames(2));
        assertEquals(List.of(0), RenderCheck.frames(1));
        assertEquals(List.of(0), RenderCheck.frames(0));
    }

    @Test
    @DisplayName("报错精简：去前缀、去本机绝对路径、压成一行、截长")
    void errorIsCondensed() {
        String condensed = RenderCheck.condense("渲染失败：boom at /home/someone/work/fm/copy-123/src/A.tsx\n  at more");
        assertFalse(condensed.contains("/home/someone"));
        assertTrue(condensed.contains("src/A.tsx"));
        assertFalse(condensed.contains("\n"));
        assertTrue(RenderCheck.condense("x".repeat(2000)).length() <= RenderCheck.MAX_ERROR + 1);
        assertEquals("渲染没有完成", RenderCheck.condense(null));
    }

    @Test
    @DisplayName("回灌后仍失败：整轮 failed，原因是白话、带精简报错；不再跑整片渲染，改动留在工作稿")
    void stillFailingEndsWithPlainReasonAndKeepsDraft() throws Exception {
        var projects = mock(ProjectRepository.class);
        var scenes = mock(ProjectSceneRepository.class);
        var resources = mock(ResourceContextBuilder.class);
        var tasks = mock(CreationTaskStore.class);
        var renders = mock(ProjectFilmRenderService.class);
        var states = new CreationStateStore(new ObjectMapper());
        when(projects.findById("project")).thenReturn(Optional.of(new Project("project", "P", null, null, root.toString(), Instant.now())));
        when(resources.build(any())).thenReturn(ResourceContextBuilder.ResourceContext.EMPTY);
        when(renders.probeRenderable(any())).thenThrow(tdz());
        var service = new ProjectCreationService(projects, scenes, agent, resources, states, tasks,
                mock(CreationSessionAccess.class), new ProjectOperationLock(), renders, mock(WorkflowProjectService.class));

        var failure = assertThrows(ApiException.class,
                () -> service.createThenRender("project", "做一条十秒的片子", null, null, null, null, "req-1"));
        assertEquals(RenderCheck.FAILED, failure.getCode());
        assertTrue(failure.getMessage().contains("渲染不出来"));
        assertTrue(failure.getMessage().contains("自动让 AI 修过一次"));
        assertTrue(failure.getMessage().contains("保留在工作稿"));
        assertTrue(failure.getMessage().contains("Cannot access 'Hatch' before initialization"));
        assertEquals(2, instructions.size(), "回灌了一次");
        verify(renders, times(2)).probeRenderable(any());
        verify(renders, never()).renderCreation(any(), any(), anyBoolean(), any());
        /* 外层入口也会按同一原因再记一次失败（既有行为）：只核对记下的都是白话原因。 */
        verify(tasks, atLeastOnce()).updateFailed(eq("req-1"), contains("渲染不出来"));
        verify(tasks, never()).updateFailed(any(), startsWith("渲染失败："));
        assertEquals("failed", states.read(root).state());
        assertTrue(Files.readString(root.resolve("src/index.tsx")).contains("v2"), "修过的工作稿保留在项目里");
    }

    @Test
    @DisplayName("反 PPT：有细节边框但连续 24 秒静止时自动回灌修复一次，复查通过后记录画面动态检查")
    void staticPptTriggersFollowUpOnce() throws Exception {
        var calls = new AtomicInteger();
        var outcome = run(workspace -> {
            int round = calls.incrementAndGet();
            List<Integer> frames = List.of(0, 360, 720, 1080);
            try {
                Path dir = Files.createDirectories(workspace.resolve(RenderCheck.OUT_DIR));
                for (int idx = 0; idx < frames.size(); idx++) {
                    var image = new java.awt.image.BufferedImage(320, 180, java.awt.image.BufferedImage.TYPE_INT_RGB);
                    var g = image.createGraphics();
                    if (round == 1) {
                        g.setColor(new java.awt.Color(24, 30, 58));
                        g.fillRect(0, 0, 320, 180);
                        g.setColor(java.awt.Color.WHITE);
                        g.fillRect(80, 45, 160, 90);
                    } else {
                        g.setColor(new java.awt.Color((idx * 65) % 240, (idx * 95 + 30) % 240, (idx * 45 + 70) % 240));
                        g.fillRect(0, 0, 320, 180);
                        g.setColor(java.awt.Color.YELLOW);
                        g.fillRect(20 + idx * 60, 30 + idx * 25, 90, 60);
                    }
                    g.dispose();
                    javax.imageio.ImageIO.write(image, "png", dir.resolve(String.format("frame-%05d.png", frames.get(idx))).toFile());
                }
                return frames;
            } catch (java.io.IOException failure) {
                throw new java.io.UncheckedIOException(failure);
            }
        });
        assertEquals(2, calls.get());
        assertEquals(2, instructions.size());
        assertTrue(instructions.get(1).contains("画面疑似静态 PPT"));
        var motion = outcome.checks().items().stream()
                .filter(i -> "画面动态与叙事节奏检查".equals(i.label())).findFirst().orElseThrow();
        assertEquals(RequirementChecks.PASSED, motion.status());
    }
}
