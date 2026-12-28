package com.fengmotion.server.project.store;

import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import com.fengmotion.server.project.domain.Project;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.time.Instant;


/** 验证项目在测试数据库中的保存与查询。 */
@SpringBootTest 
@ActiveProfiles ("test")
// 每个测试结束后回滚，避免测试记录留在数据库中。
@Transactional 
class SqliteProjectRepositoryTest {
    @Autowired 
    private ProjectRepository projectRepository;
    @Autowired private ProjectSceneRepository scenes;
    @Autowired private ProjectDataRepository data;
    @Autowired private org.apache.ibatis.session.SqlSession sqlSession;

    private ProjectDataRepository.ProjectData current(String id) {
        // 场景事务走 JDBC，跨请求读取时不会复用测试事务内的 MyBatis 一级缓存。
        sqlSession.clearCache();
        return data.findActiveById(id).orElseThrow();
    }

    @Test void draftAndFilmAdvanceTheStageAndLaterEditsOnlyRefreshTheTimestamp() {
        String id = UUID.randomUUID().toString();
        projectRepository.save(new Project(id, "测试", null, null, null, Instant.EPOCH));
        assertEquals("idea", data.findActiveById(id).orElseThrow().stage());
        scenes.recordDraft(id);
        var draft = current(id);
        assertEquals("draft", draft.stage());
        assertTrue(Instant.parse(draft.updatedAt()).isAfter(Instant.EPOCH));
        assertTrue(scenes.commitWithSnapshot(id, 0, null, null, "", "", "renders/v1.mp4", "task", null).isPresent());
        var film = current(id);
        assertEquals("done", film.stage());
        assertTrue(Instant.parse(film.updatedAt()).isAfter(Instant.parse(draft.updatedAt())));
        scenes.recordDraft(id);
        var edited = current(id);
        assertEquals("done", edited.stage());
        assertTrue(Instant.parse(edited.updatedAt()).isAfter(Instant.parse(film.updatedAt())));
        assertTrue(!edited.etag().equals(film.etag()));
    }

    /** 验证完整项目可保存并按 ID 读取。 */
    @Test
    void saveAndFindsProject(){
        Project project = new Project(
            UUID.randomUUID().toString(),
            "测试项目",
            "genome-001",
            60000L,
            "/projects/test",
            Instant.parse("2026-01-01T10:00:00Z")
        );

        projectRepository.save(project);

        Project found = projectRepository.findById(project.id()).orElseThrow();

        assertEquals(project, found);
    }

    /** 不存在的 ID 返回空结果。 */
    @Test
    void returnEmptyWhenProjectDoesNotExist(){
        assertTrue(projectRepository.findById(UUID.randomUUID().toString()).isEmpty());
    }

    /** 数据库中的空时长读回后仍为 null，而不是零。 */
    @Test
    void preservesNullTargetDuration(){
        Project project = new Project(
            UUID.randomUUID().toString(),
            "没有目标时长的项目",
            null,
            null,
            null,
            Instant.parse("2026-01-01T10:00:00Z")
        );

        projectRepository.save(project);

        Project found = projectRepository.findById(project.id()).orElseThrow();

        assertNull(found.targetDurationMs());
        assertEquals(project, found);
    }

    
}
