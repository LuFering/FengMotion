package com.fengmotion.server.creation.store;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;

class CreationProgressStoreTest {
    @Test void progressIsScopedAndLateCompletionCannotClearNextTask() {
        var store = new CreationProgressStore();
        store.begin("project", "session-a", "first");
        store.append("project", "first", "先检查 ");
        store.append("project", "first", "画面。");
        assertEquals("先检查 画面。", store.get("project", "session-a").text());
        assertNull(store.get("project", "session-b"));
        assertNull(store.get("other-project", "session-a"));
        store.begin("project", "session-b", "second");
        store.append("project", "first", "过期消息");
        store.finish("project", "first");
        assertEquals("", store.get("project", "session-b").text());
        store.finish("project", "second");
        assertNull(store.get("project", "session-b"));
    }

    /* 第九轮 N-FE-A：Agent 跑完后还要渲染，叙述不能随 finish 消失；落盘时取走一次 */
    @Test void finishedNarrationSurvivesUntilTaken() {
        var store = new CreationProgressStore();
        store.begin("project", "session-a", "req");
        store.append("project", "req", "先读需求，再定方案。");
        store.finish("project", "req");
        assertNull(store.get("project", "session-a"), "实时条目照旧移除");
        assertEquals("先读需求，再定方案。", store.peekFinished("req"));
        assertEquals("先读需求，再定方案。", store.takeFinished("req"));
        assertNull(store.peekFinished("req"), "取走后不再保留");
    }

    @Test void blankNarrationIsNotKeptAndFinishedIsBounded() {
        var store = new CreationProgressStore();
        store.begin("project", "s", "empty");
        store.finish("project", "empty");
        assertNull(store.peekFinished("empty"));
        for (int i = 0; i < CreationProgressStore.FINISHED_LIMIT + 5; i++) {
            store.begin("project", "s", "r" + i);
            store.append("project", "r" + i, "第" + i + "轮");
            store.finish("project", "r" + i);
        }
        assertNull(store.peekFinished("r0"), "最旧的被淘汰");
        assertEquals("第" + (CreationProgressStore.FINISHED_LIMIT + 4) + "轮", store.peekFinished("r" + (CreationProgressStore.FINISHED_LIMIT + 4)));
    }
}
