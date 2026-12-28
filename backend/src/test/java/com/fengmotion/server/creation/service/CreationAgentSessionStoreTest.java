package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.project.service.ProjectSourceSnapshots;
import com.fengmotion.server.project.service.SourceEditSession;
import com.fengmotion.server.skill.domain.SkillIntegration;

class CreationAgentSessionStoreTest {

    @Test
    void persistsAndIsolatesNativeSessionsByChatHarnessAndCwd(@TempDir Path root) {
        Path cwdA = root.resolve(".fengmotion/agent-workspace");
        Path cwdB = root.resolve(".fengmotion/other-workspace");

        assertTrue(CreationAgentSessionStore.find(root, "chat-1", "dsh-sdk", cwdA).isEmpty());

        CreationAgentSessionStore.save(root, "chat-1", "dsh-sdk", cwdA, "fm-create-chat-1-abc");
        var hit = CreationAgentSessionStore.find(root, "chat-1", "dsh-sdk", cwdA);
        assertTrue(hit.isPresent());
        assertEquals("fm-create-chat-1-abc", hit.get().nativeSessionId());

        // 切换引擎或目录不能串会话
        assertTrue(CreationAgentSessionStore.find(root, "chat-1", "claude", cwdA).isEmpty());
        assertTrue(CreationAgentSessionStore.find(root, "chat-1", "dsh-sdk", cwdB).isEmpty());
        assertTrue(CreationAgentSessionStore.find(root, "chat-2", "dsh-sdk", cwdA).isEmpty());

        CreationAgentSessionStore.clear(root, "chat-1");
        assertTrue(CreationAgentSessionStore.find(root, "chat-1", "dsh-sdk", cwdA).isEmpty());
    }

    @Test
    void compactedWatermarkBelongsToTheExactBinding(@TempDir Path root) {
        CreationAgentSessionStore.save(root, "s", "claude", root, "first");
        CreationAgentSessionStore.save(root, "s", "codex", root, "second");
        var first = CreationAgentSessionStore.findLatest(root, "s", "claude").orElseThrow();
        CreationAgentSessionStore.recordCompaction(root, "s", first, 123L, 200000L);
        var compacted = CreationAgentSessionStore.findLatest(root, "s", "claude").orElseThrow();
        assertEquals(123L, compacted.compactedTokens());
        assertEquals(200000L, compacted.compactedWindow());
        assertNull(CreationAgentSessionStore.findLatest(root, "s", "codex").orElseThrow().compactedTokens());
        CreationAgentSessionStore.save(root, "s", "claude", root, "replacement");
        CreationAgentSessionStore.recordCompaction(root, "s", compacted, 321L, null);
        assertNull(CreationAgentSessionStore.findLatest(root, "s", "claude").orElseThrow().compactedTokens());
    }

    @Test
    void stableWorkspaceKeepsConstantCwdAcrossRoundsAndAppliesAtomically(@TempDir Path root) throws Exception {
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const v = 1;\n");
        var snapshots = new ProjectSourceSnapshots();

        Path firstCwd;
        try (var s1 = SourceEditSession.openStable(snapshots, root, null)) {
            firstCwd = s1.path();
            assertEquals(root.resolve(".fengmotion/agent-workspace").toAbsolutePath().normalize(), firstCwd);
            Files.writeString(s1.path().resolve("src/index.tsx"), "export const v = 2;\n");
            s1.apply(() -> false);
        }
        assertEquals("export const v = 2;\n", Files.readString(root.resolve("src/index.tsx")));

        try (var s2 = SourceEditSession.openStable(snapshots, root, null)) {
            assertEquals(firstCwd, s2.path());
            assertEquals("export const v = 2;\n", Files.readString(s2.path().resolve("src/index.tsx")));
        }
    }

    @Test
    void buildResumedInstructionSendsCleanUserTurnWithoutLegacyWrappers(@TempDir Path root) {
        var ps = new CreateAgentRunner.PersistentSession(root, "chat-1", "继续，按推荐方案推进第 2 步");
        var emptyResources = new ResourceContextBuilder.ResourceContext(false, "", List.of());
        String prompt = CreateAgentRunner.buildResumedInstruction(ps, emptyResources, "");

        assertNotNull(prompt);
        assertEquals("继续，按推荐方案推进第 2 步", prompt);
        assertFalse(prompt.contains(DirectionContext.HEADING));
        assertFalse(prompt.contains("这是这部片的第一轮"));

        var bigResources = new ResourceContextBuilder.ResourceContext(true, "拍点列表 408 拍……歌词全文 49 句……", List.of());
        String unchangedPrompt = CreateAgentRunner.buildResumedInstruction(ps, bigResources, "", true);
        assertTrue(unchangedPrompt.contains("resources-in-use.md"));
        assertFalse(unchangedPrompt.contains("拍点列表 408 拍"), "未变化的续带资源不应在续轮重复倾倒全文");

        String changedPrompt = CreateAgentRunner.buildResumedInstruction(ps, bigResources, "", false);
        assertTrue(changedPrompt.contains("拍点列表 408 拍"), "新增或变更的资源仍应完整告知本轮");
    }

    @Test
    void detectsUnchangedResourceBriefAcrossResumedTurns(@TempDir Path root) throws Exception {
        var resources = new ResourceContextBuilder.ResourceContext(true, "- song.flac\n- lyrics.lrc", List.of());
        assertFalse(CreateAgentRunner.isResourceBriefUnchanged(root, resources));
        Files.writeString(root.resolve("resources-in-use.md"), """
                # 本次使用的资源

                用户在这一轮创作里明确指定的资源与用途。改动工程时必须遵守这些用途。

                - song.flac
                - lyrics.lrc
                """);
        assertTrue(CreateAgentRunner.isResourceBriefUnchanged(root, resources));
        var updated = new ResourceContextBuilder.ResourceContext(true, "- song.flac\n- cover.png", List.of());
        assertFalse(CreateAgentRunner.isResourceBriefUnchanged(root, updated));
    }

    @Test
    void naturalConversationModeDoesNotBlockOnSkillStepProgressSkip(@TempDir Path workspace) throws Exception {
        var json = new ObjectMapper();
        var spec = json.readTree("""
                {
                  "steps": [
                    {"id": "s0-setup", "title": "准备环境", "checkpoint": true},
                    {"id": "s1-listen", "title": "听懂这首歌", "checkpoint": true},
                    {"id": "s2-style", "title": "定画风", "checkpoint": true}
                  ]
                }
                """);
        var integration = new SkillIntegration("music-mv", 2L, "checked", null, spec, List.of(), true, null);

        // 未写进度文件时，自然会话模式返回 null 而不伪造 missingReport
        assertNull(SkillStepProgress.validate(workspace, integration, false));

        // 即使跳过前面 checkpoint（如用户说「你看着办」），自然会话模式也不抛 409
        Files.createDirectories(workspace.resolve(".fengmotion"));
        Files.writeString(workspace.resolve(".fengmotion/skill-progress.json"), """
                {"integrationRevision":2,"stepId":"s2-style","state":"ready","artifacts":[]}
                """);
        var validated = SkillStepProgress.validate(workspace, integration, false);
        assertNotNull(validated);
        assertEquals("s2-style", validated.path("stepId").asText());
    }

    @Test
    void bindingsAreKeptPerHarnessSoSwitchingEnginesBackRestoresContext(@TempDir Path root) {
        Path cwd = root.toAbsolutePath().normalize();
        CreationAgentSessionStore.save(root, "chat-x", "codex", cwd, "thr-codex");
        CreationAgentSessionStore.save(root, "chat-x", "claude", cwd, "cl-1");
        assertEquals("thr-codex", CreationAgentSessionStore.find(root, "chat-x", "codex", cwd).orElseThrow().nativeSessionId());
        assertEquals("cl-1", CreationAgentSessionStore.find(root, "chat-x", "claude", cwd).orElseThrow().nativeSessionId());
        CreationAgentSessionStore.save(root, "chat-x", "dsh-sdk", cwd, "sdk-1");
        assertEquals("sdk-1", CreationAgentSessionStore.findLatest(root, "chat-x", "deepseek").orElseThrow().nativeSessionId());
        CreationAgentSessionStore.clear(root, "chat-x", "dsh-sdk");
        assertTrue(CreationAgentSessionStore.findLatest(root, "chat-x", "dsh-sdk").isEmpty());
        assertTrue(CreationAgentSessionStore.findLatest(root, "chat-x", "opencode").isEmpty());
        assertTrue(CreationAgentSessionStore.findLatest(root, "chat-x", null).isPresent());
        assertEquals("cl-1", CreationAgentSessionStore.findLatest(root, "chat-x", "claude").orElseThrow().nativeSessionId());
        CreationAgentSessionStore.clear(root, "chat-x");
        assertTrue(CreationAgentSessionStore.find(root, "chat-x", "codex", cwd).isEmpty());
        assertTrue(CreationAgentSessionStore.find(root, "chat-x", "claude", cwd).isEmpty());
    }
}
