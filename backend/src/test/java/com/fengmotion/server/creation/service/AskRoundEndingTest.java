package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 第九轮 N-FE-A：指定技能首轮只出样帧、还没有出片入口时按样帧轮收尾，不因 film.config.json 整轮失败。 */
class AskRoundEndingTest {
    private static CreateAgentRunner.AgentOutcome outcome(boolean changed, boolean hasEntry, int sketches) {
        var list = java.util.stream.IntStream.range(0, sketches)
                .mapToObj(i -> new SketchCollector.Sketch("s" + i, "方向" + i, "")).toList();
        return new CreateAgentRunner.AgentOutcome("回复", 1L, hasEntry, hasEntry, changed, "a", "b",
                null, 0, list, null, null);
    }

    @Test @DisplayName("没改工程：照旧按只提问收尾")
    void unchangedIsAsk() {
        assertTrue(ProjectCreationService.endsAsAskRound(outcome(false, false, 0), false));
    }

    @Test @DisplayName("改了项目文件、没有入口、出了样帧：按样帧轮收尾，不进渲染")
    void sketchesWithoutEntryIsAsk() {
        assertTrue(ProjectCreationService.endsAsAskRound(outcome(true, false, 4), false));
    }

    @Test @DisplayName("改了工程但没样帧、没入口：仍走原校验（如实报配置问题），不放宽")
    void noSketchesStillValidated() {
        assertFalse(ProjectCreationService.endsAsAskRound(outcome(true, false, 0), false));
    }

    @Test @DisplayName("有入口就正常出片；草稿模式不受影响")
    void entryOrDraftRenders() {
        assertFalse(ProjectCreationService.endsAsAskRound(outcome(true, true, 4), false));
        assertFalse(ProjectCreationService.endsAsAskRound(outcome(true, false, 4), true));
        assertTrue(List.of().isEmpty());
    }
}
