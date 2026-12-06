package com.fengmotion.server.creation.api;

import static org.junit.jupiter.api.Assertions.*;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.UUID;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.project.store.ProjectSceneRepository;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
@DisplayName("技能自出成片直接登记为版本")
class SkillFilmControllerTest {
    @Autowired MockMvc mvc;
    @Autowired ProjectRepository projects;
    @Autowired ProjectSceneRepository scenes;
    @TempDir Path root;

    private static boolean ffmpegAvailable() {
        try {
            return new ProcessBuilder("ffmpeg", "-version").redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD)
                    .start().waitFor() == 0;
        } catch (Exception e) {
            return false;
        }
    }

    @Test
    void listsSkillVideosAndRegistersOneWithoutReRendering() throws Exception {
        assumeTrue(ffmpegAvailable(), "需要 ffmpeg 生成测试视频");
        String id = UUID.randomUUID().toString();
        projects.save(new Project(id, "技能成片", null, null, root.toString(), Instant.now()));
        Path film = root.resolve("mv-r1.mp4");
        Process gen = new ProcessBuilder("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=30:d=1",
                "-pix_fmt", "yuv420p", film.toString()).redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start();
        assertEquals(0, gen.waitFor());
        Files.createDirectories(root.resolve("frames"));
        Files.writeString(root.resolve("frames/000001.mp4"), "not a candidate");

        mvc.perform(get("/api/projects/{id}/skill-films", id))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].path").value("mv-r1.mp4"))
                .andExpect(jsonPath("$.length()").value(1));

        mvc.perform(post("/api/projects/{id}/skill-films", id).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"path\":\"mv-r1.mp4\",\"baseVersion\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.width").value(320))
                .andExpect(jsonPath("$.fps").value(30.0));
        var version = scenes.findVersion(id, 1).orElseThrow();
        assertTrue(version.artifactPath().startsWith("renders/skill-"));
        assertTrue(Files.isRegularFile(root.resolve(version.artifactPath())), "成片应复制进 renders/，之后改写原文件不影响已登记版本");
        assertEquals("skill-film", version.film().path("origin").asText());

        mvc.perform(post("/api/projects/{id}/skill-films", id).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"path\":\"mv-r1.mp4\",\"baseVersion\":0}"))
                .andExpect(status().isConflict());
        mvc.perform(post("/api/projects/{id}/skill-films", id).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"path\":\"../outside.mp4\",\"baseVersion\":1}"))
                .andExpect(status().isBadRequest());
    }
}
