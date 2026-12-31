package com.fengmotion.server.render.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.project.service.ProjectFilmConfig;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.util.ReflectionTestUtils;
import static org.junit.jupiter.api.Assertions.*;

class PreviewMasterIntegrationTest {
    @Test
    @EnabledIfEnvironmentVariable(named = "FENGMOTION_PREVIEW_RENDER_TEST", matches = "1")
    void backgroundMasterSurvivesRealProbeAndCopy(@TempDir Path temp) throws Exception {
        var root = Files.createDirectory(temp.resolve("project"));
        Files.writeString(root.resolve("film.config.json"), """
                {"entry":"index.tsx","compositionId":"Main","width":320,"height":180,"fps":24,"durationInFrames":12}
                """);
        Files.writeString(root.resolve("index.tsx"), """
                import React from 'react'
                import {Composition, registerRoot, AbsoluteFill} from 'remotion'
                const Main = () => <AbsoluteFill style={{background:'teal'}} />
                registerRoot(() => <Composition id="Main" component={Main} width={320} height={180} fps={24} durationInFrames={12}/>)
                """);
        var json = new ObjectMapper();
        var renderer = new ProjectFilmRenderer(json);
        ReflectionTestUtils.setField(renderer, "dataDir", temp.toString());
        ReflectionTestUtils.setField(renderer, "nodeBinary", "node");
        ReflectionTestUtils.setField(renderer, "timeoutSeconds", 120L);
        ReflectionTestUtils.setField(renderer, "stallSeconds", 60L);
        var config = new ProjectFilmConfig(json).read(root);
        var hash = ProjectWorktreeService.fingerprint(root);
        var file = Files.createDirectories(root.resolve(PreviewRenderService.CACHE_DIR))
                .resolve(PreviewRenderService.hashKey(hash) + ".mp4");
        var rendered = renderer.render(root, config, file, ProjectFilmRenderer.Quality.BACKGROUND);
        assertNotNull(rendered.finalProfile());
        PreviewMaster.publish(root, file, PreviewMaster.prepare(root, file, hash, rendered));
        var output = root.resolve("renders/version.mp4");
        var copied = PreviewMaster.copyMatching(root, root, hash, config, renderer, new VideoTimelineProbe(json, "ffprobe"), output);
        assertNotNull(copied);
        assertEquals(-1, Files.mismatch(file, output));
        assertEquals(rendered.sequences(), copied.sequences());
    }
}
