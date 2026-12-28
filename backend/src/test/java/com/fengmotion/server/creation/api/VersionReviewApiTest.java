package com.fengmotion.server.creation.api;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.project.store.ProjectSceneRepository;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class VersionReviewApiTest {
    @TempDir Path root;
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired ProjectRepository projects;
    @Autowired ProjectSceneRepository scenes;

    @Test void versionReviewReadEndpointIsNoStoreAndGenericDocumentsCannotForgeIt() throws Exception {
        String id = UUID.randomUUID().toString();
        projects.save(new Project(id, "review", null, null, root.toString(), Instant.now()));
        Files.writeString(root.resolve("film.mp4"), "video");
        scenes.commitWithSnapshot(id, 0, json.createObjectNode(), null, "", "", "film.mp4", "task", null);
        String route = "/api/projects/" + id + "/scene/versions/1/reviews";
        mvc.perform(get(route)).andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.state").value("unreviewed"));
        mvc.perform(put("/api/local-documents/version-review/" + id + ":1").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedRevision\":1,\"data\":{\"decision\":\"approved\"}}"))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/local-documents/page").param("namespace", "version-review"))
                .andExpect(status().isBadRequest());
    }
}
