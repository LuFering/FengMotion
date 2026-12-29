package com.fengmotion.server.project.service;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.ManagedPaths;
import com.fengmotion.server.creation.service.VersionReviewService;
import com.fengmotion.server.project.api.dto.ProjectDetail;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.project.store.ProjectSceneRepository;
import com.fengmotion.server.render.service.VideoTimeline;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@ActiveProfiles("test")
@Transactional
class ArtifactLifecycleTest {
    @TempDir Path root;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;
    @Autowired ProjectRepository projects;
    @Autowired ProjectSceneRepository scenes;
    @Autowired ProjectQueryService query;
    @Autowired LocalStateStore documents;
    @Autowired ProjectDirectoryService directories;
    @Autowired ArtifactMaintenance maintenance;
    @Autowired ProjectOperationLock operations;
    final String id = UUID.randomUUID().toString();

    void create() throws Exception {
        projects.save(new Project(id, id, null, null, root.toString(), Instant.now()));
        directories.writeIdentity(root, id, id);
        Files.createDirectory(root.resolve("renders"));
    }

    void task(String status, String artifact) {
        jdbc.update("INSERT INTO tasks(id,project_id,kind,status,prompt,artifact_path,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                UUID.randomUUID().toString(), id, "render", status, "", artifact, Instant.now().toString(), Instant.now().toString());
    }

    @Test void aggregatesOnlyCurrentVerifiedEvidenceAndRejectsReplacement() throws Exception {
        create();
        assertEquals(new ProjectDetail.Counts(0,0,0,0,0), query.get(id).counts());
        String artifact = "renders/test.mp4";
        Path video = Files.writeString(root.resolve(artifact), "fixture");
        var film = json.readTree("""
                {"kind":"project-render","compositionId":"Main","sourceHash":"source",
                 "output":{"durationInFrames":60,"fps":30},
                 "shotTimeline":{"shots":[{"id":"a","sourceId":"intro","startFrame":0,"frames":30},
                                         {"id":"b","sourceId":"end","startFrame":30,"frames":30}]}}
                """);
        var tracks = VideoTimeline.fromFilm(json, json.readTree("""
                {"fps":30,"scenes":[{"durationSeconds":1,"text":"标题"},{"durationSeconds":1,"subtitle":"尾声"}]}
                """));
        VideoTimeline.write(json, video, artifact, tracks, 60, 30, "source", false);
        task("completed", artifact);
        scenes.commitWithSnapshot(id, 0, film, null, "", "", artifact, "task", null).orElseThrow();
        assertEquals(0, query.get(id).counts().doneScenes());
        String hash = VideoTimeline.videoHash(video);
        var data = json.createObjectNode();
        var entry = data.putArray("records").addObject();
        entry.set("request", json.valueToTree(new VersionReviewService.Request("req", 0L, "approved", null, hash, "verify")));
        entry.set("decision", json.valueToTree(new VersionReviewService.Decision("review", id, 1, "req",
                "approved", null, hash, "source", "verify", "local-review-api", Instant.now().toString())));
        documents.put("version-review", id + ":1", id, 0, data, false);
        var expected = new ProjectDetail.Counts(2, 2, 2, 1, 4);
        assertEquals(expected, query.get(id).counts());
        assertEquals(expected, query.list(null, id, null, null, 10).items().getFirst().counts());
        Files.writeString(video, "replaced");
        assertEquals(new ProjectDetail.Counts(2,0,2,1,0), query.get(id).counts());
        assertEquals(0, query.list(null,id,null,null,10).items().getFirst().counts().timelineClips());
    }

    @Test void maintenanceSkipsActiveAndReferencedFilesAndConfirmsPendingCommit() throws Exception {
        create();
        var snapshot = ".fengmotion/source-snapshots/one";
        var film = json.createObjectNode().put("sourceSnapshot", snapshot);
        String artifact = "renders/project-1-" + UUID.randomUUID() + ".mp4";
        Path video = Files.writeString(root.resolve(artifact), "old");
        Path marker = ArtifactMaintenance.begin(root, video, snapshot);
        Path track = Files.writeString(VideoTimeline.manifestPath(video), "tracks");
        Files.createDirectories(root.resolve(snapshot));
        var keep = old(".timeline-99999999-123.tmp");
        var taskFile = old(".timeline-99999999-124.tmp");
        var stale = old(".timeline-99999999-125.tmp");
        var user = Files.createFile(root.resolve("renders/.timeline-99999999-100.tmp"));
        Files.setLastModifiedTime(user, FileTime.fromMillis(1));
        var live = old(".timeline-" + ProcessHandle.current().pid() + "-123.tmp");
        var recent = Files.createFile(ManagedPaths.staging(root).resolve(".timeline-99999999-126.tmp"));
        task("completed", ".fengmotion/artifact-staging/" + taskFile.getFileName());
        film.put("attachment", ".fengmotion/artifact-staging/" + keep.getFileName());
        scenes.commitWithSnapshot(id, 0, film, null, "", "", artifact, "task", null).orElseThrow();
        scenes.commitWithSnapshot(id, 1, json.createObjectNode(), null, "", "", null, "task", null).orElseThrow();
        try (var lease = operations.participate(id)) {
            assertThrows(ApiException.class, () -> maintenance.inspect(id, root));
        }
        task("running", null);
        maintenance.inspect(id, root);
        assertTrue(Files.exists(stale));
        jdbc.update("UPDATE tasks SET status='completed' WHERE project_id=?", id);
        maintenance.inspect(id, root);
        maintenance.inspect(id, root);
        assertFalse(Files.exists(marker));
        assertFalse(Files.exists(stale));
        for (var path : java.util.List.of(keep, taskFile, user, live, recent, video, track, root.resolve(snapshot))) {
            assertTrue(Files.exists(path));
        }
    }

    private Path old(String name) throws Exception {
        Path path = Files.createFile(ManagedPaths.staging(root).resolve(name));
        return Files.setLastModifiedTime(path, FileTime.fromMillis(1));
    }

    @Test void rejectsLinkedParentsAndTraversalWithoutTouchingOutside(@TempDir Path outside) throws Exception {
        create();
        Path keep = Files.writeString(outside.resolve("file.mp4"), "outside");
        Files.createSymbolicLink(root.resolve("renders/link"), outside);
        assertFalse(ManagedPaths.safe(root, root.resolve("renders/link/missing/file")));
        assertFalse(ManagedPaths.safe(root, root.resolve("renders/../file")));
        assertThrows(ApiException.class, () -> VideoTimeline.projectVideo(root.toString(), "renders/link/file.mp4"));
        Files.createSymbolicLink(root.resolve(".fengmotion"), outside);
        assertThrows(ApiException.class, () -> new ProjectSourceSnapshots().capture(root));
        maintenance.inspect(id, root);
        assertEquals("outside", Files.readString(keep));
    }
}
