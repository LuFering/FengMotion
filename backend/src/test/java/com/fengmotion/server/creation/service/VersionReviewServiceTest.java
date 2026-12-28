package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.domain.*;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.store.*;
import com.fengmotion.server.render.service.VideoTimeline;

class VersionReviewServiceTest {
    @TempDir Path root;
    private final ObjectMapper json = new ObjectMapper();
    private final ProjectRepository projects = mock(ProjectRepository.class);
    private final ProjectSceneRepository scenes = mock(ProjectSceneRepository.class);
    private LocalStateStore documents;
    private VersionReviewService service;
    private String hash;

    @BeforeEach void setup() throws Exception {
        Path video = Files.writeString(root.resolve("video.mp4"), "original-video");
        hash = VideoTimeline.videoHash(video);
        documents = new LocalStateStore(new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:" + root.resolve("review.db"))), json);
        var init = LocalStateStore.class.getDeclaredMethod("init"); init.setAccessible(true); init.invoke(documents);
        when(projects.findById("project")).thenReturn(Optional.of(new Project("project", "review", null, null, root.toString(), Instant.now())));
        var film = json.createObjectNode().put("sourceHash", "source");
        when(scenes.findVersion("project", 1)).thenReturn(Optional.of(new ProjectSceneVersion("project", 1, film, null, "", "", "video.mp4", "task", null, Instant.now())));
        when(scenes.find("project")).thenReturn(Optional.of(new ProjectScene("project", 1, film, null, Instant.now())));
        service = new VersionReviewService(projects, scenes, new ProjectOperationLock(), documents, json);
    }

    private void storeReview(String decision, String requestId) {
        var request = new VersionReviewService.Request(requestId, 0L, decision,
                "rejected".equals(decision) ? "需要修改" : null, hash,
                "approved".equals(decision) ? "verify-one" : null);
        var stored = new VersionReviewService.Decision("review-one", "project", 1, requestId, decision,
                request.note(), hash, "source", request.verificationRequestId(), "local-review-api", Instant.now().toString());
        var data = json.createObjectNode();
        var record = data.putArray("records").addObject();
        record.set("request", json.valueToTree(request));
        record.set("decision", json.valueToTree(stored));
        documents.put("version-review", "project:1", "project", 0, data, false);
    }

    @Test void readsStoredDecisionAndMarksChangedVideoStale() throws Exception {
        assertEquals("unreviewed", service.read("project", 1).state());
        storeReview("rejected", "reject-one");
        var current = service.read("project", 1);
        assertEquals("rejected", current.state());
        assertEquals(1, current.revision());
        assertEquals(1, current.history().size());
        assertEquals("review-one", current.latest().reviewId());
        Files.writeString(root.resolve("video.mp4"), "changed-video");
        assertEquals("stale", service.read("project", 1).state());
    }

    @Test void unknownProjectOrVersionIsReportedAsNotFound() {
        assertEquals("not_found", assertThrows(ApiException.class, () -> service.read("other", 1)).getCode());
        assertEquals("not_found", assertThrows(ApiException.class, () -> service.read("project", 2)).getCode());
        assertEquals("not_found", assertThrows(ApiException.class, () -> service.read("other", 2)).getCode());
    }

    @Test void malformedStoredReviewIsNotReportedAsAnApproval() {
        var data = json.createObjectNode();
        data.putArray("records").addObject().putObject("decision").put("decision", "approved");
        documents.put("version-review", "project:1", "project", 0, data, false);
        assertEquals("review_record_invalid", assertThrows(ApiException.class, () -> service.read("project", 1)).getCode());
        assertEquals(1, documents.find("version-review", "project:1").orElseThrow().data().path("records").size());
    }
}
