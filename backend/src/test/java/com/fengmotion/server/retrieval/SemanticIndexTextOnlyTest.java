package com.fengmotion.server.retrieval;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.Path;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

class SemanticIndexTextOnlyTest {
    @TempDir Path temp;
    @Test void coldStartWithoutEmbeddingKeepsTextSearchableAndRemovesDisabledSkills(){
        var jdbc=new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:"+temp.resolve("index.db")));
        jdbc.execute("CREATE TABLE semantic_index(ref_kind TEXT,ref_id TEXT,chunk_no INTEGER,text TEXT,content_hash TEXT,model TEXT,dim INTEGER,vector BLOB,updated_at TEXT,PRIMARY KEY(ref_kind,ref_id,chunk_no))");
        var embeddings=mock(EmbeddingProvider.class);when(embeddings.available()).thenReturn(false);
        var index=new SemanticIndex(jdbc,embeddings);
        index.synchronizeKind("skill",List.of(new SemanticIndex.Doc("skill","auxiliary-style",0,"柔和纸张风格 标题布局")));
        var result=index.search("纸张风格",List.of("skill"),5);assertTrue(result.usable());assertTrue(result.degraded());assertEquals("auxiliary-style",result.hits().getFirst().id());
        index.upsert(List.of(new SemanticIndex.Doc("technique","other",0,"另一技法")));
        index.synchronizeKind("skill",List.of());assertEquals(1,index.size());assertFalse(index.search("纸张风格",List.of("skill"),5).usable());
    }

    @Test void literalFallbackFiltersLowScoreSingleTermNoise() {
        var jdbc = new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:" + temp.resolve("noise.db")));
        jdbc.execute("CREATE TABLE semantic_index(ref_kind TEXT,ref_id TEXT,chunk_no INTEGER,text TEXT,content_hash TEXT,model TEXT,dim INTEGER,vector BLOB,updated_at TEXT,PRIMARY KEY(ref_kind,ref_id,chunk_no))");
        var embeddings = mock(EmbeddingProvider.class);
        when(embeddings.available()).thenReturn(false);
        var index = new SemanticIndex(jdbc, embeddings);
        index.synchronizeKind("capability", List.of(
                new SemanticIndex.Doc("capability", "shotcraft:bento", 0, "科技产品卡片视频模板 渐变图标与价格布局"),
                new SemanticIndex.Doc("capability", "lemo:cel-anime-80s", 0, "80年代赛璐璐动画 雨夜都市霓虹 胶片光晕与氛围镜头")));

        String longNarrativeQuery = "做一段30秒16:9横屏80年代赛璐璐动画风格雨夜都市霓虹氛围音乐视频，不要任何文字";
        var result = index.search(longNarrativeQuery, List.of("capability"), 5);
        assertEquals(RetrievalResult.Status.DEGRADED_LITERAL_WITH_HITS, result.status());
        assertEquals(List.of("lemo:cel-anime-80s"), result.hits().stream().map(SemanticIndex.Hit::id).toList(),
                "仅偶然命中单个泛词的低分噪声条目应被字面阈值滤除");

        var unrelated = index.search("量子纠缠猫咪太空歌剧交响乐团星际漫游视频", List.of("capability"), 5);
        assertEquals(RetrievalResult.Status.DEGRADED_LITERAL_NO_MATCH, unrelated.status(),
                "长查询仅碰上一个泛词「视频」时应返回 DEGRADED_LITERAL_NO_MATCH");
    }
}
