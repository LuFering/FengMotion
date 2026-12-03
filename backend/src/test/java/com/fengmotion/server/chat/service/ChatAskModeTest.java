package com.fengmotion.server.chat.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.chat.domain.ChatSession;
import com.fengmotion.server.chat.store.ChatMessageRepository;
import com.fengmotion.server.chat.store.ChatSessionRepository;
import com.fengmotion.server.creation.service.ChatTurnRender;
import com.fengmotion.server.harness.client.DshSdkSession;
import com.fengmotion.server.harness.client.NativeHarnesses;
import com.fengmotion.server.harness.config.HarnessProperties;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.store.ProjectRepository;

/** 只提问（契约 §12.1）：这一轮在一次性副本里跑，写了文件也不落到项目，不出片，结论记 skipped。 */
class ChatAskModeTest {
    @TempDir Path root;
    private final ObjectMapper json = new ObjectMapper();
    private ChatMessageRepository messages;
    private NativeHarnesses engine;
    private ChatTurnRender turnRender;
    private ChatStreamService service;
    private final AtomicReference<Path> workspace = new AtomicReference<>();
    private final AtomicReference<String> prompt = new AtomicReference<>();

    @BeforeEach void setUp() throws Exception {
        Files.createDirectory(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "const color = 'blue';");
        var projects = mock(ProjectRepository.class);
        when(projects.findById("project")).thenReturn(Optional.of(new Project("project", "Film", null, null, root.toString(), Instant.now())));
        var sessions = mock(ChatSessionRepository.class);
        when(sessions.findById("session")).thenReturn(Optional.of(new ChatSession("session", "project", "Chat", Instant.now(), Instant.now())));
        messages = mock(ChatMessageRepository.class);
        when(messages.append(any())).thenAnswer(call -> call.getArgument(0));
        when(messages.updateRender(anyString(), any())).thenReturn(true);
        engine = mock(NativeHarnesses.class);
        when(engine.runCreationSessionLazy(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), anyBoolean())).thenAnswer(call -> {
            Path directory = call.getArgument(1);
            workspace.set(directory);
            prompt.set(call.getArgument(2));
            assertEquals(root.toAbsolutePath().normalize(), directory);
            // 模型不听话，照样改了文件：只读由后端基线快照回滚保证，不能指望提示
            Files.writeString(directory.resolve("src/index.tsx"), "const color = 'red';");
            ((DshSdkSession.Listener) call.getArgument(5)).onTextDelta("三个方块都是蓝色。");
            return new NativeHarnesses.RunResult("三个方块都是蓝色。", "codex-thr-1", false);
        });
        turnRender = mock(ChatTurnRender.class);
        var transaction = new TransactionTemplate() {
            @Override public <T> T execute(TransactionCallback<T> action) { return action.doInTransaction(null); }
        };
        service = new ChatStreamService(null, engine, null, projects, new HarnessProperties(), null, sessions, messages,
                transaction, json, turnRender);
    }

    @Test void askTurnDiscardsWritesSkipsRenderAndStoresSkippedConclusion() throws Exception {
        String before = ProjectWorktreeService.fingerprint(root);
        var output = new StringWriter();

        service.stream("session", new PrintWriter(output), "现在三个方块分别是什么颜色？", null, "codex", null, null, true, null);

        assertEquals("const color = 'blue';", Files.readString(root.resolve("src/index.tsx")));
        assertEquals(before, ProjectWorktreeService.fingerprint(root), "项目源码指纹不变（基线快照已自动还原）");
        assertTrue(com.fengmotion.server.creation.service.CreationAgentSessionStore.find(root, "session", "codex", root).isPresent(),
                "提问轮同样持久保存原生会话 ID，供后续修改轮直接 resume");
        assertTrue(prompt.get().contains("只提问") && prompt.get().contains("不要修改"), prompt.get());
        assertFalse(prompt.get().contains("改完即可"), "只提问不能再带「允许修改」的副本说明");
        verify(engine).runCreationSessionLazy(any(), any(), any(), any(), any(), any(), any(), any(), any(), any(), eq(true));
        verifyNoInteractions(turnRender);
        var captor = org.mockito.ArgumentCaptor.forClass(JsonNode.class);
        verify(messages).updateRender(anyString(), captor.capture());
        assertEquals(json.readTree("{\"state\":\"skipped\",\"message\":\"只提问，未修改工程\"}"), captor.getValue());
        String frames = output.toString();
        assertTrue(frames.contains("event: completed"), frames);
        assertTrue(frames.indexOf("event: render") > frames.indexOf("event: completed"), "render 结论在回复之后");
        assertTrue(frames.contains("只提问，未修改工程"), frames);
    }

    @Test void editTurnStillAppliesTheCandidate() throws Exception {
        var output = new StringWriter();
        service.stream("session", new PrintWriter(output), "把方块改红", null, "codex", null, null, false, null);
        assertEquals("const color = 'red';", Files.readString(root.resolve("src/index.tsx")), "修改模式照常写回");
        assertFalse(prompt.get().contains("只提问"));
        verify(messages, never()).updateRender(anyString(), argThat(n -> "skipped".equals(n.path("state").asText())));
    }
}
