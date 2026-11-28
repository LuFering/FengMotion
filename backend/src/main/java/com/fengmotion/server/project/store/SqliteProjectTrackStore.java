package com.fengmotion.server.project.store;

import java.time.Instant;
import java.util.List;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import com.fengmotion.server.project.domain.ProjectTrack;
import com.fengmotion.server.project.domain.ProjectTrackClip;

import lombok.RequiredArgsConstructor;

/**
 * 项目当前轨道的 SQLite 实现。
 *
 * <p>整体替换在单个事务内完成：先删片段再删轨，插入时先轨后片段，满足外键约束。
 * 中途失败会整体回滚，不会留下「有片段没有轨」的残留。</p>
 */
@Repository
@RequiredArgsConstructor
public class SqliteProjectTrackStore implements ProjectTrackStore {

    private final JdbcTemplate jdbc;

    @Override
    public List<ProjectTrack> tracks(String projectId) {
        return jdbc.query(
                "SELECT project_id, track_id, name, kind, ordinal, origin, created_at FROM project_tracks"
                        + " WHERE project_id = ? ORDER BY ordinal ASC, track_id ASC",
                (rs, i) -> new ProjectTrack(
                        rs.getString("project_id"),
                        rs.getString("track_id"),
                        rs.getString("name"),
                        rs.getString("kind"),
                        rs.getInt("ordinal"),
                        rs.getString("origin"),
                        Instant.parse(rs.getString("created_at"))),
                projectId);
    }

    @Override
    public List<ProjectTrackClip> clips(String projectId) {
        return jdbc.query(
                "SELECT project_id, clip_id, track_id, name, kind, start_ms, duration_ms, updated_at"
                        + " FROM project_track_clips WHERE project_id = ? ORDER BY start_ms ASC, clip_id ASC",
                (rs, i) -> new ProjectTrackClip(
                        rs.getString("project_id"),
                        rs.getString("clip_id"),
                        rs.getString("track_id"),
                        rs.getString("name"),
                        rs.getString("kind"),
                        rs.getLong("start_ms"),
                        rs.getLong("duration_ms"),
                        Instant.parse(rs.getString("updated_at"))),
                projectId);
    }

    @Override
    @Transactional
    public void replace(String projectId, List<ProjectTrack> tracks, List<ProjectTrackClip> clips) {
        jdbc.update("DELETE FROM project_track_clips WHERE project_id = ?", projectId);
        jdbc.update("DELETE FROM project_tracks WHERE project_id = ?", projectId);
        for (ProjectTrack track : tracks) {
            jdbc.update("INSERT INTO project_tracks (project_id, track_id, name, kind, ordinal, origin, created_at)"
                            + " VALUES (?, ?, ?, ?, ?, ?, ?)",
                    projectId, track.trackId(), track.name(), track.kind(), track.ordinal(),
                    track.origin(), track.createdAt().toString());
        }
        for (ProjectTrackClip clip : clips) {
            jdbc.update("INSERT INTO project_track_clips"
                            + " (project_id, clip_id, track_id, name, kind, start_ms, duration_ms, updated_at)"
                            + " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    projectId, clip.clipId(), clip.trackId(), clip.name(), clip.kind(),
                    clip.startMs(), clip.durationMs(), clip.updatedAt().toString());
        }
    }

    @Override
    public boolean initialized(String projectId) {
        Integer count = jdbc.queryForObject("SELECT COUNT(*) FROM project_tracks WHERE project_id = ?",
                Integer.class, projectId);
        return count != null && count > 0;
    }
}
