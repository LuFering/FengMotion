package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.project.domain.ProjectMediaSummary;
import com.fengmotion.server.project.domain.ProjectScene;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.render.service.VideoTimeline;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.LinkOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.attribute.FileTime;
import java.util.LinkedHashMap;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
class CurrentMediaSummary implements ProjectMediaSummary {
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;
    private final VersionReviewService reviews;

    private record Stamp(long bytes, FileTime modified, Object key) {
        static Stamp read(Path path) throws IOException {
            var attrs = Files.readAttributes(path, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
            if (!attrs.isRegularFile()) throw new IOException("无效的成片或轨道");
            return new Stamp(attrs.size(), attrs.lastModifiedTime(), attrs.fileKey());
        }
    }
    private record Key(Path video, String artifact, String source, Stamp file, Stamp manifest) {}
    private final Map<Key, VideoTimeline.Summary> cache = Collections.synchronizedMap(
            new LinkedHashMap<>(128, 0.75f, true) {
                @Override protected boolean removeEldestEntry(Map.Entry<Key, VideoTimeline.Summary> eldest) {
                    return size() > 512;
                }
            });

    private VideoTimeline.Summary summary(Path video, String artifact, String source, boolean verify) throws IOException {
        Path file = VideoTimeline.manifestPath(video);
        if (Files.notExists(file, LinkOption.NOFOLLOW_LINKS)) {
            return new VideoTimeline.Summary(verify ? VideoTimeline.videoHash(video) : null, 0);
        }
        var key = new Key(video, artifact, source, Stamp.read(video), Stamp.read(file));
        if (!verify) {
            var value = cache.get(key);
            if (value != null) return value;
        }
        var result = VideoTimeline.summary(json, video, artifact, source, verify);
        if (result.hash() != null) cache.put(key, result);
        return result;
    }

    private record Evidence(String id, long version, String root, String artifact, String review) {}

    @Override public Map<String, Counts> current(Map<String, ProjectScene> scenes, boolean verifyVideo) {
        if (scenes.isEmpty()) return Map.of();
        String params = String.join(",", Collections.nCopies(scenes.size(), "?"));
        // 只读取本页当前版本。先释放数据库连接，再读取文件。
        var evidence = jdbc.query("""
                SELECT v.project_id, v.version, p.root_path, v.artifact_path,
                       CASE WHEN json_valid(d.data) THEN json_extract(d.data,'$.records[#-1]') END
                FROM project_scenes s
                JOIN projects p ON p.id=s.project_id
                JOIN project_scene_versions v ON v.project_id=s.project_id AND v.version=s.version
                LEFT JOIN local_documents d ON d.project_id=v.project_id AND d.namespace='version-review'
                    AND d.document_id=v.project_id||':'||v.version AND d.deleted=0
                WHERE v.artifact_path IS NOT NULL AND s.project_id IN (
                """ + params + ")", (rs, i) -> new Evidence(rs.getString(1), rs.getLong(2),
                rs.getString(3), rs.getString(4), rs.getString(5)), scenes.keySet().toArray());
        Map<String, Counts> result = new HashMap<>();
        for (var row : evidence) {
            ProjectScene scene = scenes.get(row.id);
            if (scene == null || !scene.present() || scene.version() != row.version) continue;
            try {
                var video = VideoTimeline.projectVideo(row.root, row.artifact);
                String source = scene.film().path("sourceHash").asText(null);
                var media = summary(video, row.artifact, source, verifyVideo);
                result.put(row.id, new Counts(approved(row, media.hash(), source), media.clips()));
            } catch (IOException | RuntimeException unavailable) {
                // 缺失、越界或损坏的单个项目不能影响同页其他项目。
            }
        }
        return result;
    }

    private boolean approved(Evidence row, String hash, String source) {
        if (row.review == null || hash == null) return false;
        try {
            var data = json.createObjectNode();
            data.putArray("records").add(json.readTree(row.review));
            var document = new LocalStateStore.Document("version-review", row.id + ":" + row.version,
                    row.id, 0, data, false, null);
            var decision = reviews.envelope(document).path("records").path(0).path("decision");
            return "approved".equals(decision.path("decision").asText())
                    && hash.equals(decision.path("videoHash").asText())
                    && (source == null || source.equals(decision.path("sourceHash").asText()));
        } catch (IOException | RuntimeException invalid) { return false; }
    }
}
