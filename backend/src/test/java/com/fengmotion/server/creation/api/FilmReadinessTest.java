package com.fengmotion.server.creation.api;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.junit.jupiter.api.Assertions.*;

class FilmReadinessTest {
    @Test void reportsRealSourceChangesWhileEntryIsStillMissing(@TempDir Path root) throws Exception {
        var config = new com.fengmotion.server.project.service.ProjectFilmConfig(new com.fasterxml.jackson.databind.ObjectMapper());
        Files.writeString(root.resolve("film.config.json"), """
                {"entry":"src/index.tsx","compositionId":"Film"}
                """);
        Files.createDirectory(root.resolve("src"));
        var file = Files.writeString(root.resolve("src/Scene.tsx"), "export const Scene = () => null");
        assertTrue(config.tryRead(root).isEmpty());
        var change = CreationController.latestSource(root, List.of("src/missing.ts", "src/Scene.tsx"));
        assertEquals("src/Scene.tsx", change.file());
        assertEquals(Files.getLastModifiedTime(file).toInstant(), change.updatedAt());
        Files.writeString(root.resolve("src/index.tsx"), "import './Scene'");
        assertTrue(config.tryRead(root).isPresent());
    }
}
