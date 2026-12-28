package com.fengmotion.server.retrieval;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fengmotion.server.skill.service.SkillCatalog;

class SemanticIndexBalanceTest {
    @TempDir Path tempDir;

    @Test
    void deduplicatesChunksAndPreservesPerKindQuota() {
        List<SemanticIndex.Hit> raw = List.of(
                new SemanticIndex.Hit("technique", "kit-v2-card", 0, "c0", 0.95),
                new SemanticIndex.Hit("technique", "kit-v2-card", 1, "c1", 0.94),
                new SemanticIndex.Hit("technique", "kit-v2-hero", 0, "h0", 0.93),
                new SemanticIndex.Hit("technique", "kit-v2-wire", 0, "w0", 0.92),
                new SemanticIndex.Hit("technique", "kit-v2-end", 0, "e0", 0.91),
                new SemanticIndex.Hit("technique", "kit-v2-sub", 0, "s0", 0.90),
                new SemanticIndex.Hit("capability", "lemo:cel-anime-80s", 0, "anime", 0.72),
                new SemanticIndex.Hit("capability", "lemo:halftone-dossier", 0, "riso", 0.70),
                new SemanticIndex.Hit("capability", "lemo:ink-wash", 0, "ink", 0.68),
                new SemanticIndex.Hit("skill", "motion-quality", 0, "motion", 0.66),
                new SemanticIndex.Hit("skill", "animation-vocabulary", 0, "vocab", 0.64)
        );

        List<SemanticIndex.Hit> selected = SemanticIndex.selectBalanced(
                raw, List.of("capability", "skill", "technique"), 9);

        assertEquals(9, selected.size());
        // 同一条目不重复占槽
        assertEquals(1, selected.stream().filter(h -> "kit-v2-card".equals(h.id())).count());
        // capability 与 skill 均有保底名额，不被 technique 霸榜淹没
        assertEquals(3, selected.stream().filter(h -> "capability".equals(h.kind())).count());
        assertEquals(2, selected.stream().filter(h -> "skill".equals(h.kind())).count());
    }

    @Test
    void fairBudgetAllowsLateSkillsToEnterIndexEvenWhenEarlierSkillsAreLarge() throws Exception {
        List<SkillCatalog.AvailableSkill> skills = new ArrayList<>();
        String largeDoc = "动画视觉规范 ".repeat(12_000); // > 60K chars each
        for (int i = 0; i < 25; i++) {
            Path dir = tempDir.resolve("pkg-" + i);
            Files.createDirectories(dir);
            Files.writeString(dir.resolve("SKILL.md"), "# Skill " + i + "\n" + largeDoc);
            skills.add(new SkillCatalog.AvailableSkill(
                    "pkg-" + i + ".main", "pkg-" + i, "owner/repo-" + i, "rev",
                    "skill-" + i, "desc " + i, "SKILL.md", "main", true, 1, false));
        }
        var catalog = mock(SkillCatalog.class);
        when(catalog.enabled()).thenReturn(skills);

        var corpus = new ImportedSkillCorpus(catalog, packageId -> Optional.of(tempDir.resolve(packageId)));
        List<SemanticIndex.Doc> docs = corpus.collect();

        long indexedSkillCount = docs.stream().map(SemanticIndex.Doc::id).distinct().count();
        assertEquals(25, indexedSkillCount, "即使前序技能很大，第 25 个启用技能仍应获得保底配额并入库");
        assertTrue(docs.stream().anyMatch(d -> "pkg-24.main".equals(d.id())));
    }

    @Test
    void relaxesThresholdOnlyAcrossLanguagesWhileKeepingSameLanguageGate() {
        assertEquals(SemanticIndex.MIN_SEMANTIC_SCORE,
                SemanticIndex.minScoreFor(true, "深夜都市雨夜镜头与多莉变焦"));
        assertEquals(SemanticIndex.MIN_SEMANTIC_SCORE,
                SemanticIndex.minScoreFor(false, "Cinematic noir rain neon silhouette"));
        assertEquals(SemanticIndex.MIN_CROSS_LINGUAL_SCORE,
                SemanticIndex.minScoreFor(true, "Cinematic noir rain neon silhouette"));
        assertEquals(SemanticIndex.MIN_CROSS_LINGUAL_SCORE,
                SemanticIndex.minScoreFor(false, "深夜都市雨夜镜头与多莉变焦"));
        assertEquals(SemanticIndex.MIN_CROSS_LINGUAL_SCORE,
                SemanticIndex.minScoreFor(true,
                        "80 年代赛璐璐动画 80s Cel Anime Two-tone cel shading with emissive bloom, wet asphalt reflections, and multiplane parallax camera motion."),
                "仅带简短中文前缀、正文仍以英文为主的能力文档与中文查询应走跨语种阈值");
        assertTrue(SemanticIndex.MIN_CROSS_LINGUAL_SCORE < SemanticIndex.MIN_SEMANTIC_SCORE);
        assertTrue(SemanticIndex.MIN_CROSS_LINGUAL_SCORE >= 0.40);
    }
}
