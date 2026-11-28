package com.fengmotion.server.project.store;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Path;
import java.time.Instant;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import com.fengmotion.server.config.DatabaseMigration;
import com.fengmotion.server.project.domain.ProjectTrack;
import com.fengmotion.server.project.domain.ProjectTrackClip;
import com.fengmotion.server.project.service.ProjectTrackInitializer;

/** 项目轨道表：迁移可建、仓储可读写、初始化只建基础轨且幂等。 */
class ProjectTrackStoreTest {

    @TempDir Path tempDir;

    private JdbcTemplate migrated() {
        JdbcTemplate jdbc = new JdbcTemplate(new DriverManagerDataSource(
                "jdbc:sqlite:" + tempDir.resolve("tracks.db")));
        jdbc.execute("CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, genome_id TEXT,"
                + " target_duration_ms INTEGER, root_path TEXT, created_at TEXT NOT NULL)");
        jdbc.update("INSERT INTO projects (id,name,created_at) VALUES (?,?,?)", "p1", "测试项目", "2026-01-01T00:00:00Z");
        DatabaseMigration.migrate(jdbc);
        return jdbc;
    }

    @Test
    void migrationCreatesTrackTables() {
        JdbcTemplate jdbc = migrated();
        List<String> tables = jdbc.query("SELECT name FROM sqlite_master WHERE type='table'",
                (rs, row) -> rs.getString("name"));
        assertTrue(tables.contains("project_tracks"));
        assertTrue(tables.contains("project_track_clips"));
    }

    @Test
    void initializerCreatesOnlyBasePictureTrackAndIsIdempotent() {
        JdbcTemplate jdbc = migrated();
        ProjectTrackInitializer initializer = new ProjectTrackInitializer(new SqliteProjectTrackStore(jdbc));

        initializer.initialize("p1");
        List<ProjectTrack> tracks = new SqliteProjectTrackStore(jdbc).tracks("p1");
        assertEquals(1, tracks.size(), "项目建立时只有一条基础画面轨，不预设具体轨道数");
        assertEquals(ProjectTrackInitializer.BASE_PICTURE, tracks.get(0).trackId());
        assertEquals("shape", tracks.get(0).kind());

        initializer.initialize("p1");
        assertEquals(1, new SqliteProjectTrackStore(jdbc).tracks("p1").size(), "重复初始化不应叠加轨道");
    }

    @Test
    void replaceWritesTracksAndClipsTogether() {
        JdbcTemplate jdbc = migrated();
        SqliteProjectTrackStore store = new SqliteProjectTrackStore(jdbc);
        Instant now = Instant.parse("2026-01-02T00:00:00Z");
        store.replace("p1",
                List.of(new ProjectTrack("p1", "picture", "画面", "shape", 0, ProjectTrack.ORIGIN_PROJECT, now),
                        new ProjectTrack("p1", "captions", "字幕", "text", 1, ProjectTrack.ORIGIN_PROJECT, now)),
                List.of(new ProjectTrackClip("p1", "c1", "captions", "第一句", "text", 0, 1000, now)));

        assertEquals(2, store.tracks("p1").size());
        assertEquals(1, store.clips("p1").size());
        assertTrue(store.initialized("p1"));

        // 整体替换：旧的片段不会残留在新轨道结构里。
        store.replace("p1",
                List.of(new ProjectTrack("p1", "picture", "画面", "shape", 0, ProjectTrack.ORIGIN_PROJECT, now)),
                List.of());
        assertEquals(1, store.tracks("p1").size());
        assertTrue(store.clips("p1").isEmpty(), "整体替换后旧片段不应残留");
    }
}
