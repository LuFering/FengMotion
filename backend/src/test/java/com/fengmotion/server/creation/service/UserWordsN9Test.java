package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 剥离 UI 拼装前缀与目标 JSON，避免污染 corrections.md。 */
class UserWordsN9Test {

    private static final String SPAN = String.join("\n",
            "修改时间段：第 0.000 秒 至 第 20.067 秒（时长 20.067 秒）。",
            "用户对这几秒的要求：前 20 秒加上逐字字幕。",
            "本次修改基于版本 v3（final-v3.mp4）。",
            "时间范围就是这次要改的目标：请只改这一段的表现，其余时间段尽量保持原有画面与节奏。",
            "「尽量不变」是目标而不是承诺：如果你判断为了让这一秒接得上、必须动到相邻内容，先说清动了哪里、为什么，再动手。",
            "如果你无法定位到这一段（片段里没有对应内容、时间对不上、或找不到这一段的实现），请直接说明并询问，不要自行扩大修改范围。");

    private static final String FRAME = "你看这一帧：人怎么只在左上角一小块，要整个竖屏铺满。\n\n"
            + UserWords.LOCATIONS + "\n[\n  {\n    \"id\": \"preview:scene:2:live:20067:\",\n    \"role\": \"target\",\n"
            + "    \"kind\": \"preview\",\n    \"source\": {\n      \"visualId\": \"scene:2\"\n    },\n"
            + "    \"timeSeconds\": 20.067,\n    \"label\": \"场景 2 · 实时画面 20.1（第 602 帧）\"\n  }\n]\n\n"
            + "若无法定位目标、缺少实际画面或不能满足保留条件，请说明并询问，不要悄悄扩大修改范围。";

    @Test
    @DisplayName("时间段前缀与固定说明不算用户原话")
    void spanPrefixIsNotUserWords() {
        String said = UserWords.said(SPAN);
        assertEquals("前 20 秒加上逐字字幕。", said);
        assertFalse(said.contains("20.067"));
    }

    @Test
    @DisplayName("给 Agent 的时间段写成白话改动范围，不含威胁性校验文案")
    void spanForAgentIsPlain() {
        String agent = UserWords.forAgent(SPAN);
        assertTrue(agent.contains("改动范围：第 0 秒到第 20.07 秒这一段"), agent);
        assertTrue(agent.contains("不是成片时长"));
        assertFalse(agent.contains("出片前后端会核对"));
        assertFalse(agent.contains("时长 20.067 秒"));
    }

    @Test
    @DisplayName("帧引用不给裸 id，写成白话说明")
    void frameReferenceIsPlain() {
        assertEquals("你看这一帧：人怎么只在左上角一小块，要整个竖屏铺满。", UserWords.said(FRAME));
        String agent = UserWords.forAgent(FRAME);
        assertFalse(agent.contains("live:20067"), agent);
        assertFalse(agent.contains("\"id\""));
        assertTrue(agent.contains("用户指着第 20.07 秒这一帧（场景 2）——这是被指的画面时间，不是目标时长"), agent);
    }

    @Test
    @DisplayName("没有系统拼接时原样返回")
    void plainIntentUntouched() {
        String text = "做一个 15 秒的竖屏宣传片，配文「用户已写下 120 万篇笔记」";
        assertEquals(text, UserWords.said(text));
        assertEquals(text, UserWords.forAgent(text));
    }

    @Test
    @DisplayName("普通整片对话直接传回用户原话")
    void wholeProjectTargetReturnsPlainUserWords() {
        String whole = "开始制作\n\n"
                + UserWords.LOCATIONS + "\n[\n  {\n    \"id\": \"project\",\n    \"role\": \"target\",\n    \"kind\": \"project\"\n  }\n]\n\n"
                + "若无法定位目标、缺少实际画面或不能满足保留条件，请说明并询问，不要悄悄扩大修改范围。";
        assertEquals("开始制作", UserWords.said(whole));
        assertEquals("开始制作", UserWords.forAgent(whole));
    }
}
