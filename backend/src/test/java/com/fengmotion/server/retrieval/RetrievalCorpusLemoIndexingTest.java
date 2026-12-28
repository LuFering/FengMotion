package com.fengmotion.server.retrieval;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.util.ReflectionTestUtils;

import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * 验证 lemo-opuscar 真实 style.json 字段（cn / en / line_cn / uses 等）与
 * 根目录工艺文档（DIRECTOR.md / TECHNIQUE.md）能正确进入语义语料。
 */
@DisplayName("能力库 lemo-opuscar 元数据与工艺文档索引")
class RetrievalCorpusLemoIndexingTest {

    @TempDir Path temp;

    @Test
    @DisplayName("索引 style.json 的中英文元数据、用途标签以及 DIRECTOR.md / TECHNIQUE.md")
    void indexesLemoStyleJsonMetadataAndCraftGuides() throws IOException {
        Path lemo = Files.createDirectories(temp.resolve("lemo-opuscar"));
        Files.writeString(lemo.resolve("DIRECTOR.md"),
                "# Director\nUse multiplane parallax and in-medium transitions.\n", StandardCharsets.UTF_8);
        Files.writeString(lemo.resolve("TECHNIQUE.md"),
                "# Technique\nBuild 2.5D articulated rigs with continuous interpolation.\n", StandardCharsets.UTF_8);
        Path styleDir = Files.createDirectories(lemo.resolve("styles/cel-anime-80s"));
        Files.writeString(styleDir.resolve("STYLE.md"),
                "# 80s Cel Anime\nTwo-tone shadow separation with emissive bloom.\n", StandardCharsets.UTF_8);
        Files.writeString(styleDir.resolve("style.json"), """
                {
                  "slug": "cel-anime-80s",
                  "num": "27",
                  "en": "80s Cel Anime",
                  "cn": "80 年代赛璐璐动画",
                  "category_en": "Cartoon & Anime",
                  "category_cn": "卡通与动画",
                  "film": "City Lights, 1987",
                  "line": "A courier girl rides through a rain-soaked neon city.",
                  "line_cn": "快递少女骑车穿过雨后霓虹都市，赶在黎明发射前送到一盘磁带。",
                  "uses": ["Music videos", "Game trailers"]
                }
                """, StandardCharsets.UTF_8);

        RetrievalCorpus corpus = new RetrievalCorpus(null, null, null, new ObjectMapper());
        ReflectionTestUtils.setField(corpus, "capabilitiesDir", temp.toString());

        List<SemanticIndex.Doc> docs = corpus.fromCapabilities();
        Map<String, String> byId = docs.stream()
                .collect(Collectors.toMap(SemanticIndex.Doc::id, SemanticIndex.Doc::text));

        assertEquals(3, byId.size());
        String cel = byId.get("lemo:cel-anime-80s");
        assertTrue(cel.contains("80 年代赛璐璐动画"), cel);
        assertTrue(cel.contains("卡通与动画"), cel);
        assertTrue(cel.contains("雨后霓虹都市"), cel);
        assertTrue(cel.contains("Music videos"), cel);
        assertTrue(cel.contains("Two-tone shadow separation"), cel);

        String director = byId.get("lemo:guide-director");
        assertTrue(director.contains("多平面视差镜头"), director);
        assertTrue(director.contains("in-medium transitions"), director);

        String technique = byId.get("lemo:guide-technique");
        assertTrue(technique.contains("2.5D角色骨骼"), technique);
        assertTrue(technique.contains("articulated rigs"), technique);
    }
}
