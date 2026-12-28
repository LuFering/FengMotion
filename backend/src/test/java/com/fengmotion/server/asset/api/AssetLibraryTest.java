package com.fengmotion.server.asset.api;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class AssetLibraryTest {
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;

    @BeforeEach
    void reset() {
        jdbc.update("delete from resource_refs where resource_kind='asset'");
        jdbc.update("delete from assets");
    }

    private void seed(int n) {
        jdbc.update("""
                WITH RECURSIVE seq(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM seq WHERE i < ?)
                INSERT INTO assets(id,name,media_type,mime_type,size_bytes,source_type,
                    processing_status,review_status,availability,license_status,storage_path,created_at,updated_at,etag)
                SELECT printf('id-%05d', i),'资料 ' || i,'doc','text/plain',i,'imported',
                    'ready','none','enabled','unknown','docs/' || i,'2026-12-01T03:00:00Z','2026-12-01T03:00:00Z','v'
                FROM seq
                """, n);
    }

    private ResultActions browse(String... pairs) throws Exception {
        var request = get("/api/assets").param("view", "library").param("limit", "80");
        for (int i = 0; i < pairs.length; i += 2) request.param(pairs[i], pairs[i + 1]);
        return mvc.perform(request);
    }

    @Test
    void reachesBeyondTwentyThousandAndClampsStalePageAfterRemoval() throws Exception {
        seed(25001);
        browse().andExpect(status().isOk()).andExpect(jsonPath("$.total").value(25001))
                .andExpect(jsonPath("$.items.length()").value(80)).andExpect(jsonPath("$.items[0].id").value("id-00001"))
                .andExpect(jsonPath("$.page").value(1));
        browse("page", "313").andExpect(jsonPath("$.items.length()").value(41))
                .andExpect(jsonPath("$.items[40].id").value("id-25001"));
        browse("term", "资料 25001").andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.libraryTotal").value(25001)).andExpect(jsonPath("$.items[0].id").value("id-25001"));
        jdbc.update("delete from assets where id > 'id-24960'");
        browse("page", "2147483647").andExpect(jsonPath("$.page").value(312))
                .andExpect(jsonPath("$.items[79].id").value("id-24960"));
    }

    @Test
    void searchAndScopeAreAppliedBeforeTypeCountsAndSorting() throws Exception {
        seed(12);
        jdbc.update("update assets set tags_json=?, project_id='p1', media_type='video', duration_ms=100 where id='id-00010'",
                "[\"★\",\"风景\",\"延时_A\"]");
        jdbc.update("update assets set license_details='仅内部 100%_AB', project_id='p1', last_used_at='2026-12-15T00:00:00Z' where id='id-00002'");
        jdbc.update("insert into resource_refs values ('asset','id-00010','project','p1','试片','2026-12-01T00:00:00Z')");
        browse("scope", "proj:p1", "type", "video").andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.mediaCounts.doc").value(1)).andExpect(jsonPath("$.mediaCounts.video").value(1))
                .andExpect(jsonPath("$.items[0].refs[0].label").value("试片"));
        browse("scope", "tag:风").andExpect(jsonPath("$.total").value(0));
        browse("scope", "tag:风景").andExpect(jsonPath("$.total").value(1));
        browse("scope", "favorites", "term", "延时_a").andExpect(jsonPath("$.total").value(1));
        browse("term", "%_ab").andExpect(jsonPath("$.items[0].id").value("id-00002"));
        browse("term", "100%X").andExpect(jsonPath("$.total").value(0));
        browse("scope", "refs:none").andExpect(jsonPath("$.total").value(11));
        browse("order", "used").andExpect(jsonPath("$.items[0].id").value("id-00002"));
        browse("order", "duration").andExpect(jsonPath("$.items[0].id").value("id-00010"));
        browse("order", "name").andExpect(jsonPath("$.items[1].name").value("资料 2"))
                .andExpect(jsonPath("$.items[9].name").value("资料 10"));
        browse("order", "size").andExpect(jsonPath("$.items[0].name").value("资料 12"));
        mvc.perform(get("/api/assets/organization")).andExpect(jsonPath("$.counts.all").value(12))
                .andExpect(jsonPath("$.counts.favorites").value(1)).andExpect(jsonPath("$.counts.recent").value(1))
                .andExpect(jsonPath("$.counts.refsNone").value(11)).andExpect(jsonPath("$.counts.unassigned").value(10))
                .andExpect(jsonPath("$.projects.p1").value(2)).andExpect(jsonPath("$.tags.length()").value(2));
    }

    @Test
    void rejectsInvalidInputsAndReturnsAnUnambiguousEmptyLibrary() throws Exception {
        browse("page", "7").andExpect(jsonPath("$.page").value(1)).andExpect(jsonPath("$.items").isEmpty())
                .andExpect(jsonPath("$.total").value(0)).andExpect(jsonPath("$.libraryTotal").value(0));
        for (var pair : new String[][]{{"page", "0"}, {"type", "nonsense"}, {"order", "id"}, {"scope", "folder:"}}) {
            browse(pair).andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("validation_error"));
        }
        mvc.perform(get("/api/assets").param("view", "library").param("limit", "201")).andExpect(status().isBadRequest());
    }
}
