package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fengmotion.server.retrieval.RetrievalResult;
import com.fengmotion.server.retrieval.SemanticIndex;

class CreationReferenceServiceTest {
    @TempDir Path root;

    @Test void excludesEveryChunkOfRejectedStylesFromPromptAndLog() throws Exception {
        var index = mock(SemanticIndex.class);
        var hits = List.of(new SemanticIndex.Hit("technique", "cel", 1, "旧画风", 0.99),
                new SemanticIndex.Hit("technique", "cel", 2, "旧画风", 0.92),
                new SemanticIndex.Hit("capability", "film", 1, "光影", 0.8));
        when(index.search("爱情 MV", CreationReferenceService.DEFAULT_KINDS, 9))
                .thenReturn(new RetrievalResult(RetrievalResult.Status.SUCCESS_WITH_HITS,
                        "爱情 MV", CreationReferenceService.DEFAULT_KINDS, hits));
        String prompt = new CreationReferenceService(index).resolveCandidates(root, "爱情 MV\n本轮排除风格：[technique:cel]");
        assertFalse(prompt.contains("旧画风"));
        assertTrue(prompt.contains("光影") && prompt.contains("未指定画风"));
        assertFalse(Files.readString(root.resolve(CreationReferenceService.RETRIEVAL_LOG)).contains("旧画风"));
    }

    @Test
    void queriesWithIntentAndLogsSuccessfulCandidates() throws Exception {
        var index = mock(SemanticIndex.class);
        var hit = new SemanticIndex.Hit("technique", "dolly-zoom", 2, "前景尺度稳定，背景连续变化", 0.82);
        when(index.search("背景眩晕", CreationReferenceService.DEFAULT_KINDS, CreationReferenceService.DEFAULT_LIMIT))
                .thenReturn(new RetrievalResult(RetrievalResult.Status.SUCCESS_WITH_HITS,
                        "背景眩晕", CreationReferenceService.DEFAULT_KINDS, List.of(hit)));

        String candidates = new CreationReferenceService(index).resolveCandidates(root, "背景眩晕");

        assertTrue(candidates.contains("dolly-zoom"));
        assertTrue(candidates.contains("相似度 0.82"));
        String log = Files.readString(root.resolve(CreationReferenceService.RETRIEVAL_LOG));
        assertTrue(log.startsWith("# 检索记录"));
        assertTrue(log.contains("SUCCESS_WITH_HITS"));
        assertTrue(log.contains("dolly-zoom"));
        verify(index).search("背景眩晕", CreationReferenceService.DEFAULT_KINDS, CreationReferenceService.DEFAULT_LIMIT);
    }

    @Test
    void fallsBackToOriginalPromptAndAppendsInsteadOfReplacingEvidence() throws Exception {
        Files.writeString(root.resolve("prompt.original.md"), "做一段品牌片头\n");
        var index = mock(SemanticIndex.class);
        when(index.search("做一段品牌片头\n", CreationReferenceService.DEFAULT_KINDS, CreationReferenceService.DEFAULT_LIMIT))
                .thenReturn(RetrievalResult.empty(RetrievalResult.Status.SUCCESS_NO_MATCH,
                        "做一段品牌片头\n", CreationReferenceService.DEFAULT_KINDS));
        var service = new CreationReferenceService(index);

        String first = service.resolveCandidates(root, null);
        String second = service.resolveCandidates(root, "   ");

        assertTrue(first.contains("确实没有相近条目"));
        assertEquals(first, second);
        String log = Files.readString(root.resolve(CreationReferenceService.RETRIEVAL_LOG));
        assertEquals(2, log.split("## ", -1).length - 1);
        assertTrue(log.contains("SUCCESS_NO_MATCH"));
        verify(index, org.mockito.Mockito.times(2))
                .search("做一段品牌片头\n", CreationReferenceService.DEFAULT_KINDS, CreationReferenceService.DEFAULT_LIMIT);
    }

    @Test
    void distinguishesServiceFailureFromIndexNotReadyAndRealNoMatch() throws Exception {
        var index = mock(SemanticIndex.class);
        when(index.search("task", CreationReferenceService.DEFAULT_KINDS, CreationReferenceService.DEFAULT_LIMIT))
                .thenReturn(RetrievalResult.empty(RetrievalResult.Status.INDEX_NOT_READY,
                                "task", CreationReferenceService.DEFAULT_KINDS),
                        RetrievalResult.empty(RetrievalResult.Status.DEGRADED_LITERAL_NO_MATCH,
                                "task", CreationReferenceService.DEFAULT_KINDS));
        when(index.search("failure", CreationReferenceService.DEFAULT_KINDS, CreationReferenceService.DEFAULT_LIMIT))
                .thenThrow(new IllegalStateException("offline"));
        var service = new CreationReferenceService(index);

        String notReady = service.resolveCandidates(root, "task");
        String degraded = service.resolveCandidates(root, "task");
        String failed = service.resolveCandidates(root, "failure");

        assertTrue(notReady.contains("索引尚未建立"));
        assertFalse(notReady.contains("确实没有相近条目"));
        assertTrue(degraded.contains("字面匹配不懂同义词"));
        assertTrue(failed.contains("向量服务调用失败"));
        assertTrue(Files.readString(root.resolve(CreationReferenceService.RETRIEVAL_LOG))
                .contains("SERVICE_FAILED"));
    }

    @Test
    void clearlyMarksLiteralMatchesAsDegraded() throws Exception {
        var index = mock(SemanticIndex.class);
        var hit = new SemanticIndex.Hit("capability", "motion", 1, " motion camera move ", 0.61);
        when(index.search("camera", CreationReferenceService.DEFAULT_KINDS, CreationReferenceService.DEFAULT_LIMIT))
                .thenReturn(new RetrievalResult(RetrievalResult.Status.DEGRADED_LITERAL_WITH_HITS,
                        "camera", CreationReferenceService.DEFAULT_KINDS, List.of(hit)));

        String candidates = new CreationReferenceService(index).resolveCandidates(root, "camera");

        assertTrue(candidates.contains("字面匹配条目"));
        assertTrue(candidates.contains("本轮语义检索不可用"));
        assertTrue(candidates.contains("motion"));
        assertTrue(Files.readString(root.resolve(CreationReferenceService.RETRIEVAL_LOG))
                .contains("DEGRADED_LITERAL_WITH_HITS"));
    }

    @Test
    void stripsMultiStepWorkflowWrapperAndFiltersReactKitCardsForNativePage() throws Exception {
        Files.writeString(root.resolve("prompt.original.md"), "深夜都市爱情 MV，纯代码绘制");
        Files.createDirectories(root.resolve(".fengmotion/integrations"));
        Files.writeString(root.resolve(".fengmotion/integrations/music-mv.json"),
                "{\"execution\":\"native-page\",\"skillId\":\"music-mv\"}");

        String stepWrapped = """
                ## 来源技能步骤运行（只做这一步）

                工作流技能：`9e1ff446.0e95`（接入修订 6）。先完整读取 `.fengmotion/integrations/9e1ff446.0e95.json`。

                当前步骤：**准备环境与工作文件夹**（id `s0-setup`）
                步骤说明：先跑 check_env.py 检查环境
                来源：`SKILL.md`
                用户这一步的要求：先看看音频并按流程确认霓虹雨夜画风

                本流程最初的用户要求：深夜都市爱情 MV，纯代码绘制
                """;
        String query = CreationReferenceService.searchQuery(root, stepWrapped);
        assertFalse(query.contains("来源技能步骤运行"));
        assertFalse(query.contains("check_env.py"));
        assertTrue(query.contains("深夜都市爱情 MV，纯代码绘制"));
        assertTrue(query.contains("先看看音频并按流程确认霓虹雨夜画风"));

        var index = mock(SemanticIndex.class);
        var kitHit = new SemanticIndex.Hit("technique", "kit-v2-price-end-card", 0, "产品价格收尾卡", 0.78);
        var styleHit = new SemanticIndex.Hit("capability", "lemo:cel-anime-80s", 0, "80年代赛璐璐赛博雨夜光影", 0.74);
        when(index.search(query, CreationReferenceService.DEFAULT_KINDS, CreationReferenceService.DEFAULT_LIMIT))
                .thenReturn(new RetrievalResult(RetrievalResult.Status.SUCCESS_WITH_HITS,
                        query, CreationReferenceService.DEFAULT_KINDS, List.of(kitHit, styleHit)));

        String block = new CreationReferenceService(index).resolveCandidates(root, stepWrapped);
        assertFalse(block.contains("kit-v2-price-end-card"), "native-page 不应混入不兼容的 React kit-v2 卡片");
        assertTrue(block.contains("lemo:cel-anime-80s"), "应保留高匹配的 capability 风格配方");
    }

    @Test
    void stripsDirectionContextHeaderBeforeStepWrapperOnFollowUpRounds() throws Exception {
        Files.writeString(root.resolve("prompt.original.md"), "深夜都市爱情 MV，雨夜霓虹纯代码绘制");
        String followUp = """
                ## 本会话此前的方向沟通

                下面是这部片在本会话里此前的几轮沟通（最早一条就是用户最初的需求原话）：

                ### 第 1 轮
                用户：深夜都市爱情 MV
                你的回复：请选方向

                ## 用户本轮的回答

                ## 来源技能步骤运行（只做这一步）

                工作流技能：`9e1ff446.0e95`（接入修订 6）。
                当前步骤：**准备环境与工作文件夹**（id `s0-setup`）
                用户这一步的要求：横屏 1920x1080，雨窗擦开一块露出霓虹

                本流程最初的用户要求：深夜都市爱情 MV，雨夜霓虹纯代码绘制

                把本轮回答和最初需求合起来理解。
                """;
        String query = CreationReferenceService.searchQuery(root, followUp);
        assertFalse(query.contains("本会话此前的方向沟通"));
        assertFalse(query.contains("来源技能步骤运行"));
        assertTrue(query.contains("深夜都市爱情 MV，雨夜霓虹纯代码绘制"));
        assertTrue(query.contains("横屏 1920x1080，雨窗擦开一块露出霓虹"));
    }

    @Test
    void blankIntentWithoutProjectPromptDoesNotSearchOrCreateLog() {
        var index = mock(SemanticIndex.class);

        assertEquals("", new CreationReferenceService(index).resolveCandidates(root, " "));

        assertFalse(Files.exists(root.resolve(CreationReferenceService.RETRIEVAL_LOG)));
        org.mockito.Mockito.verifyNoInteractions(index);
    }
}
