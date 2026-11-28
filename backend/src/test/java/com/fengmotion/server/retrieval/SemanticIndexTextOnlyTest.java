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
}
