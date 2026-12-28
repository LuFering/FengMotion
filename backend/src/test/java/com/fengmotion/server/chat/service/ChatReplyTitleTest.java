package com.fengmotion.server.chat.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.io.PrintWriter;
import java.io.StringWriter;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** 续聊轮的历史包装语不能变成会话标题。 */
class ChatReplyTitleTest {

    private final List<String> saved = new ArrayList<>();
    private final StringWriter body = new StringWriter();
    private final ObjectMapper json = new ObjectMapper();
    private final ChatReplyListener listener = new ChatReplyListener(
            new PrintWriter(body), false, json, new ChatSseWriter(json, () -> () -> { }), saved::add);

    @Test
    void ignoresTitleBuiltFromHistoryWrapper() {
        listener.onSessionTitle("以下是此会话历史，仅作上下");

        assertThat(saved).isEmpty();
        assertThat(body.toString()).doesNotContain("title");
    }

    @Test
    void keepsOrdinaryEngineTitle() {
        listener.onSessionTitle("深蓝圆环开场");

        assertThat(saved).containsExactly("深蓝圆环开场");
    }
}
