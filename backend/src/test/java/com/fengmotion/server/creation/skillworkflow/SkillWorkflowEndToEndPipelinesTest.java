package com.fengmotion.server.creation.skillworkflow;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.render.service.DraftBuildCheck;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.creation.service.CreateAgentRunner;
import com.fengmotion.server.creation.service.ResourceContextBuilder;
import com.fengmotion.server.creation.service.SkillWorkspaceFiles;
import com.fengmotion.server.creation.service.SourceDraftService;
import com.fengmotion.server.creation.service.StepInputs;
import com.fengmotion.server.creation.service.StepWriteGuard;
import com.fengmotion.server.creation.service.UploadReferences;
import com.fengmotion.server.creation.skillworkflow.domain.SkillStepArtifact;
import com.fengmotion.server.creation.skillworkflow.domain.SkillWorkflowStep;
import com.fengmotion.server.creation.skillworkflow.service.SkillStepProgressReport;
import com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService;
import com.fengmotion.server.project.service.ProjectSourceFingerprint;
import com.fengmotion.server.project.service.ProjectSourceSnapshots;
import com.fengmotion.server.skill.domain.SkillIntegration;
import com.fengmotion.server.skill.service.SkillCatalog;
import com.fengmotion.server.skill.service.SkillIntegrationService;
import com.fengmotion.server.upload.service.UploadService;

/**
 * 三套外部技能（music-mv / wallstreet-explainer / guizang）底层端到端链路专项验证：
 * 1. SkillWorkspaceFiles 跨步持久保留 mv/、evidence/、lib/、voice/、renders/、reference-uploads/、lyrics.srt；
 * 2. 步骤工作流中上传音/视/SRT/MD 即使 Agent 先提问未改源码也不被 markPrepared() 丢弃，且 native-page 不注入 Remotion 强指令；
 * 3. StepWriteGuard 前期策划步严拦核心源码，导出修补步与末步允许补齐 film.config.json 与 src/ 桥接；
 * 4. StepInputs 超过 200 文件时优先复制近期产物并记入 omitted，绝不伪造 missing 造成 409 死锁。
 */
class SkillWorkflowEndToEndPipelinesTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @TempDir Path temp;

    @Test
    @DisplayName("三套 skill 原生子目录与非源码产物在多步骤副本关闭后完整保留且可被下一步读取")
    void skillWorkspaceFilesPersistAcrossStepsForAllThreeSkills() throws Exception {
        Path root = Files.createDirectories(temp.resolve("proj-ws"));
        Path work1 = Files.createDirectories(temp.resolve("work-1"));

        // 模拟三套 skill 各自产生的关键目录与非源码文件
        var baseline1 = SkillWorkspaceFiles.copyIn(root, work1);
        Files.createDirectories(work1.resolve("mv"));
        Files.writeString(work1.resolve("mv/index.html"), "<html>mv</html>");
        Files.writeString(work1.resolve("mv/kit.js"), "window.MV = {}");
        Files.writeString(work1.resolve("lyrics.srt"), "1\n00:00:00,000 --> 00:00:02,000\n你好\n");
        Files.createDirectories(work1.resolve("evidence/stills"));
        Files.writeString(work1.resolve("evidence/component-usage.json"), "{\"shotId\":\"s1\"}");
        Files.createDirectories(work1.resolve("lib"));
        Files.writeString(work1.resolve("lib/stage25d.js"), "export default {}");
        Files.createDirectories(work1.resolve("voice"));
        Files.writeString(work1.resolve("voice/b01.wav"), "RIFF....WAVE");
        Files.createDirectories(work1.resolve("renders"));
        Files.writeString(work1.resolve("renders/final.mp4"), "fake-mp4");
        // node_modules 和隐藏目录不应被同步
        Files.createDirectories(work1.resolve("node_modules/pkg"));
        Files.writeString(work1.resolve("node_modules/pkg/index.js"), "ignored");
        Files.createDirectories(work1.resolve(".hidden"));
        Files.writeString(work1.resolve(".hidden/secret.txt"), "ignored");

        int written = SkillWorkspaceFiles.writeBack(work1, root, baseline1);
        assertEquals(7, written);
        assertTrue(Files.isRegularFile(root.resolve("mv/index.html")));
        assertTrue(Files.isRegularFile(root.resolve("lyrics.srt")));
        assertTrue(Files.isRegularFile(root.resolve("evidence/component-usage.json")));
        assertTrue(Files.isRegularFile(root.resolve("lib/stage25d.js")));
        assertTrue(Files.isRegularFile(root.resolve("voice/b01.wav")));
        assertTrue(Files.isRegularFile(root.resolve("renders/final.mp4")));
        assertFalse(Files.exists(root.resolve("node_modules")));
        assertFalse(Files.exists(root.resolve(".hidden")));

        // 下一步打开全新临时副本，验证全部文件自动带入
        Path work2 = Files.createDirectories(temp.resolve("work-2"));
        var baseline2 = SkillWorkspaceFiles.copyIn(root, work2);
        assertEquals("<html>mv</html>", Files.readString(work2.resolve("mv/index.html")));
        assertEquals("{\"shotId\":\"s1\"}", Files.readString(work2.resolve("evidence/component-usage.json")));
        assertEquals("export default {}", Files.readString(work2.resolve("lib/stage25d.js")));
        assertEquals(7, baseline2.hashes().size());
    }

    @Test
    @DisplayName("步骤首轮上传图片+SRT+MD即使Agent返回awaiting_user未改源码，素材仍落盘保留且native-page不注入Remotion强指令")
    void stepUploadSurvivesAwaitingUserAndNativePageAvoidsRemotionDirective() throws Exception {
        Path root = Files.createDirectories(temp.resolve("proj-upload"));
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const App = () => null;");

        Path uploadRoot = Files.createDirectories(temp.resolve("uploads"));
        String imgId = UUID.randomUUID().toString();
        var image = new BufferedImage(32, 32, BufferedImage.TYPE_INT_ARGB);
        var pngOut = new ByteArrayOutputStream();
        ImageIO.write(image, "png", pngOut);
        Files.write(uploadRoot.resolve(imgId + ".png"), pngOut.toByteArray());

        String refId = UUID.randomUUID().toString();
        Files.write(uploadRoot.resolve(refId + ".png"), pngOut.toByteArray());

        String srtId = UUID.randomUUID().toString();
        Files.writeString(uploadRoot.resolve(srtId + ".srt"), "1\n00:00:00,000 --> 00:00:03,000\n第一句歌词\n");

        String mdId = UUID.randomUUID().toString();
        Files.writeString(uploadRoot.resolve(mdId + ".md"), "# Release Notes\n- Feature A\n");

        String flacId = UUID.randomUUID().toString();
        Files.write(uploadRoot.resolve(flacId + ".flac"), "fLaC\0\0\0\0test-flac-data".getBytes(StandardCharsets.ISO_8859_1));

        var uploadRefs = new UploadReferences(new UploadService(uploadRoot.toString()), null);
        var builder = new ResourceContextBuilder(null, null, null, null, uploadRefs);
        var refs = JSON.createArrayNode();
        refs.addObject().put("kind", "upload").put("fileId", imgId).put("name", "cover.png").put("purpose", "visual");
        refs.addObject().put("kind", "upload").put("fileId", refId).put("name", "ref-style.png").put("purpose", "reference");
        refs.addObject().put("kind", "upload").put("fileId", srtId).put("name", "lyrics.srt");
        refs.addObject().put("kind", "upload").put("fileId", mdId).put("name", "CHANGELOG.md");
        refs.addObject().put("kind", "upload").put("fileId", flacId).put("name", "Call You Tonight.flac").put("purpose", "audio");
        var resources = builder.build(refs);

        // 构造一个 native-page 接入说明与步骤上下文
        var spec = JSON.readTree("""
                {
                  "schemaVersion": 1, "purpose": "video", "execution": "native-page",
                  "inputs": [], "requirements": [], "reviewChecks": [], "outputs": [], "tracks": "runtime",
                  "steps": [
                    {"id":"s1","title":"起步","instruction":"收集素材并确认画幅","sourceRef":"SKILL.md#L1","checkpoint":true,"outputs":["mv/index.html"],"allowedWrites":["BRIEF.md","mv/"]},
                    {"id":"s2","title":"交付","instruction":"审片并交付","sourceRef":"SKILL.md#L2","checkpoint":true,"outputs":["renders/final.mp4"],"allowedWrites":[]}
                  ]
                }
                """);
        var integration = new SkillIntegration("sk-native", 4L, "checked", null, spec, List.of(), true, null);
        var integrationService = mock(SkillIntegrationService.class);
        when(integrationService.read("sk-native")).thenReturn(integration);
        when(integrationService.requireExecutable("sk-native", 4L)).thenReturn(integration);

        var skill = new SkillCatalog.AvailableSkill("sk-native", "pkg-1", "o/r", "abc", "music-mv", "MV",
                "SKILL.md", "music-mv", true, 1, false);
        var catalog = mock(SkillCatalog.class);
        when(catalog.find("sk-native")).thenReturn(java.util.Optional.of(skill));
        when(catalog.list()).thenReturn(List.of(skill));
        when(catalog.enabled()).thenReturn(List.of(skill));
        when(catalog.copyInto(any(Path.class), eq(skill))).thenAnswer(inv -> {
            Path ws = inv.getArgument(0);
            Path dir = ws.resolve(SkillCatalog.PROJECT_DIR).resolve(skill.slug());
            Files.createDirectories(dir);
            Files.writeString(dir.resolve("SKILL.md"), "# music-mv\n");
            return java.util.Optional.of(dir);
        });

        var step = new SkillWorkflowStep("s1", "起步", "收集素材并确认画幅", "SKILL.md#L1",
                List.of("mv/index.html"), List.of("BRIEF.md", "mv/"));
        var last = new SkillWorkflowStep("s2", "交付", "审片并交付", "SKILL.md#L2",
                List.of("renders/final.mp4"), List.of());
        var context = new SkillWorkflowService.StepContext("p1", "req-step-1", "wf-1", "sk-native",
                4L, 2L, "s1", "请按歌词和风格图规划", List.of(step, last), List.of(), true, List.of(), "请按歌词和风格图规划");
        var swService = mock(SkillWorkflowService.class);
        when(swService.stepContext()).thenReturn(java.util.Optional.of(context));

        var service = new SourceDraftService(new ProjectSourceSnapshots(), new DraftBuildCheck());
        service.setIntegrations(integrationService);
        service.setSkillCatalog(catalog);
        var provider = mock(org.springframework.beans.factory.ObjectProvider.class);
        when(provider.getIfAvailable()).thenReturn(swService);
        service.setSkillWorkflow(provider);

        var stepMeta = JSON.createObjectNode().put("workflowId", "wf-1").put("skillId", "sk-native")
                .put("integrationRevision", 4L).put("revision", 2L).put("stepId", "s1");
        var req = new CreateRequest("规划", refs, null, 1L, null, "req-step-1", null, null,
                null, null, null, null, null, "draft", ProjectSourceFingerprint.compute(root),
                null, null, "sk-native", stepMeta);

        var seenResources = new AtomicReference<ResourceContextBuilder.ResourceContext>();
        var agent = mock(CreateAgentRunner.class);
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(inv -> {
            Path work = inv.getArgument(0);
            seenResources.set(inv.getArgument(2));
            // Agent 首轮只提问（awaiting_user），没有改任何 src/ 代码
            Files.createDirectories(work.resolve(".fengmotion"));
            Files.writeString(work.resolve(".fengmotion/skill-progress.json"),
                    "{\"integrationRevision\":4,\"stepId\":\"s1\",\"state\":\"awaiting_user\",\"artifacts\":[]}");
            return new CreateAgentRunner.AgentOutcome("请确认画幅：16:9 还是 9:16？", 10L, true, true, false, "a", "a");
        });

        service.run(root, req, "规划", resources, agent, "p1");

        // 1. 即使 Agent 没改代码，上传的素材、字幕与参考资料全部落盘保留在项目根！
        assertTrue(Files.isRegularFile(root.resolve("public/uploads/cover.png")), "画面素材必须持久化留在项目");
        assertTrue(Files.isRegularFile(root.resolve("public/uploads/Call-You-Tonight.flac")), "FLAC 无损音频必须持久化留在项目");
        assertTrue(Files.isRegularFile(root.resolve("public/captions/lyrics.json")), "SRT 字幕必须持久化留在项目");
        assertTrue(Files.isRegularFile(root.resolve("reference-uploads/ref-style.png")), "仅参考文件必须随技能工作区持久化");
        assertTrue(Files.isRegularFile(root.resolve("reference-uploads/CHANGELOG.md")), "Markdown 资料必须持久化");

        // 2. native-page 技能不能注入 Remotion 强指令
        String desc = seenResources.get().description();
        assertFalse(desc.contains("from 'remotion'"), "native-page 不得注入 Remotion 组件强指令：" + desc);
        assertTrue(desc.contains("public/uploads/cover.png"));
        assertTrue(desc.contains("reference-uploads/ref-style.png"));
        assertTrue(desc.contains("reference-uploads/CHANGELOG.md"));
    }

    @Test
    @DisplayName("StepWriteGuard：早期策划步严拦核心源码，导出修补步与末步放行桥接和修正")
    void stepWriteGuardBalancesEarlyProtectionAndFinalBridge() throws Exception {
        // 早期策划步：严禁修改 src/ 与 film.config.json
        var early = StepWriteGuard.effectiveAllowed(List.of("BRIEF.md", "plan.json"),
                List.of("plan.json 的 scope 与工程规格", "src/Root.tsx"), "收集范围与平台面", false);
        assertTrue(early.contains("plan.json"));
        assertFalse(early.contains("src/"));
        assertFalse(early.contains("film.config.json"));

        // guizang 第 14 步（导出步 allowedWrites=[] 但要改 film.jsx 和跑 mix_audio.py）
        var exportStep = StepWriteGuard.effectiveAllowed(List.of(),
                List.of("renders/final.mp4 全片", "public/poster.png 首帧海报"),
                "选开场完成时刻出静帧放 public/poster.png，在 film.jsx 加 poster，运行 mix_audio.py plan.json", false);
        assertTrue(exportStep.contains("src/"));
        assertTrue(exportStep.contains("public/"));
        assertTrue(exportStep.contains("assets/"));

        // wallstreet 第 10 步（allowedWrites=[] 但报错必须改 film.js）
        var checkStep = StepWriteGuard.effectiveAllowed(List.of(),
                List.of("out/check.json", "out/visual_720.mp4"),
                "render.mjs --check 报错必须改", false);
        assertTrue(checkStep.contains("film.js"));
        assertTrue(checkStep.contains("src/"));

        // 任意工作流的末步（isLastStep=true, allowedWrites=[]）必须允许补齐 film.config.json 与 src/ 桥接
        var finalStep = StepWriteGuard.effectiveAllowed(List.of(),
                List.of("evidence/delivery-check.json"), "审片并交付", true);
        assertTrue(finalStep.contains("film.config.json"));
        assertTrue(finalStep.contains("src/"));
        assertTrue(finalStep.contains("public/"));
    }

    @Test
    @DisplayName("StepInputs：超过 200 个真实前置产物时不触发 409 死锁，近期 200 个入副本、较早 10 个记 omitted；真实缺文件仍冲突")
    void stepInputsNeverDeadlocksAbove200Artifacts() throws Exception {
        Path root = Files.createDirectories(temp.resolve("proj-inputs"));
        Path work = Files.createDirectories(temp.resolve("work-inputs"));
        List<String> paths = new ArrayList<>();
        List<SkillStepArtifact> records = new ArrayList<>();
        for (int i = 0; i < 210; i++) {
            String rel = String.format(".fengmotion/skill-workflow-artifacts/req/step-%02d/frame-%03d.txt", i / 15, i);
            Path file = root.resolve(rel);
            Files.createDirectories(file.getParent());
            Files.writeString(file, "content-" + i, StandardCharsets.UTF_8);
            SkillStepArtifact measured = SkillStepProgressReport.measure(root, rel);
            assertNotNull(measured);
            paths.add(rel);
            records.add(measured);
        }

        StepInputs.Result ok = StepInputs.prepare(root, work, paths, records);
        assertFalse(ok.conflicted(), "全部文件完好时绝不能因超 200 文件伪造冲突死锁");
        assertEquals(200, ok.entries().size());
        assertEquals(10, ok.omitted().size());
        assertEquals(paths.get(0), ok.omitted().get(0), "最早步骤优先省略");
        assertEquals(paths.get(209), ok.entries().get(199).original(), "最新步骤优先保留在副本");

        // 人为删除一个文件 → 必须真实检出 missing 冲突
        Files.delete(root.resolve(paths.get(5)));
        StepInputs.Result missing = StepInputs.prepare(root, work, paths, records);
        assertTrue(missing.conflicted());
        assertEquals(List.of(paths.get(5)), missing.missing());
    }
}
