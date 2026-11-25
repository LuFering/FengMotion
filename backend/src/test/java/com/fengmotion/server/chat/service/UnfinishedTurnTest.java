package com.fengmotion.server.chat.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.time.Instant;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import com.fengmotion.server.chat.domain.ChatMessage;
import com.fengmotion.server.chat.domain.ChatSession;
import com.fengmotion.server.chat.store.ChatMessageRepository;
import com.fengmotion.server.chat.store.ChatSessionRepository;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.store.ProjectRepository;

/** 没跑完的一轮：已经说的、做的存成一条标明未完成的回复，不再像没发生过一样消失。 */
@SpringBootTest
@ActiveProfiles("test")
@Transactional
class UnfinishedTurnTest {

    @Autowired ChatStreamService stream;
    @Autowired ChatSessionRepository sessions;
    @Autowired ChatMessageRepository messages;
    @Autowired ProjectRepository projects;

    private String session() {
        String projectId = UUID.randomUUID().toString();
        projects.save(new Project(projectId, "未完成测试", null, null, null, Instant.now()));
        String sessionId = UUID.randomUUID().toString();
        sessions.save(new ChatSession(sessionId, projectId, "咖啡", Instant.now(), Instant.now()));
        return sessionId;
    }

    @Test
    void savesWhatTheTurnProducedAndMarksItUnfinished() {
        String sessionId = session();
        var output = new StringWriter();
        var listener = stream.replyListener(new PrintWriter(output), sessionId, true);
        listener.onStepStarted(1, 1);
        listener.onAssistantMessage(1, 1, "我先检查项目。", "");
        listener.onToolCall("a", "bash", "{}");

        stream.saveUnfinished(sessionId, listener, null, "DSH 子进程已退出", new PrintWriter(output));

        ChatMessage saved = messages.findAfterSeq(sessionId, 0, 10).getLast();
        assertEquals(ChatMessage.ROLE_ASSISTANT, saved.role());
        assertTrue(saved.text().startsWith("我先检查项目。"));
        assertTrue(saved.text().endsWith("> 这一轮没有完成：DSH 子进程已退出"));
        assertEquals(1, saved.toolCalls().size());
        assertTrue(output.toString().contains("event: completed"));
    }

    /* 用户中途停止：已输出的内容原样保留，状态记为 stopped，正文不追加「没有完成」，也不发 completed 帧 */
    @Test
    void savesStoppedTurnWithStatusAndUntouchedText() {
        String sessionId = session();
        var output = new StringWriter();
        var listener = stream.replyListener(new PrintWriter(output), sessionId, true);
        listener.onStepStarted(1, 1);
        listener.onAssistantMessage(1, 1, "我先查一下上次渲染的状态。", "");
        listener.onToolCall("a", "bash", "{}");

        stream.saveStopped(sessionId, listener, "先确认产物");

        ChatMessage saved = messages.findAfterSeq(sessionId, 0, 10).getLast();
        assertEquals(ChatMessage.STATUS_STOPPED, saved.status());
        assertEquals("我先查一下上次渲染的状态。", saved.text());
        assertEquals("先确认产物", saved.reasoning());
        assertEquals(1, saved.toolCalls().size());
        assertTrue(!output.toString().contains("event: completed"));
    }

    @Test
    void savesNothingWhenStoppedBeforeAnyOutput() {
        String sessionId = session();
        var listener = stream.replyListener(new PrintWriter(new StringWriter()), sessionId, true);

        stream.saveStopped(sessionId, listener, null);

        assertEquals(0, messages.countBySessionId(sessionId));
    }

    /* 正常完成的回复读回来没有状态 */
    @Test
    void normalRepliesHaveNoStatus() {
        String sessionId = session();
        var listener = stream.replyListener(new PrintWriter(new StringWriter()), sessionId, true);
        listener.onStepStarted(1, 1);
        listener.onAssistantMessage(1, 1, "半截", "");

        stream.saveUnfinished(sessionId, listener, null, "引擎退出", new PrintWriter(new StringWriter()));

        assertEquals(null, messages.findAfterSeq(sessionId, 0, 10).getLast().status());
    }

    @Test
    void savesNothingWhenTheTurnProducedNothing() {
        String sessionId = session();
        var output = new StringWriter();
        var listener = stream.replyListener(new PrintWriter(output), sessionId, true);

        stream.saveUnfinished(sessionId, listener, null, "启动失败", new PrintWriter(output));

        assertEquals(0, messages.countBySessionId(sessionId));
        assertEquals("", output.toString());
    }
}
