package com.fengmotion.server.fx.service;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.util.Arrays;

import org.apache.ibatis.annotations.Insert;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.annotation.Transactional;

import com.fengmotion.server.fx.domain.FxStates;
import com.fengmotion.server.fx.store.FxTechniqueRepository;
import com.fengmotion.server.fx.store.FxTechniqueRepository.FxQuery;
import com.fengmotion.server.fx.store.mapper.FxTechniqueMapper;
import com.fengmotion.server.fx.store.mapper.FxTechniqueRow;
import com.fengmotion.server.render.service.RenderRuntimePaths;

@SpringBootTest
@ActiveProfiles("test")
@Transactional
class FxKitCatalogImporterTest {
    @Autowired FxKitCatalogImporter importer;
    @Autowired FxTechniqueRepository repository;

    @Test
    void startupImportsRealSearchableComponentsWithoutCapabilitiesDirectory() {
        var items = repository.search(new FxQuery(null, null, null, null, null, false, false,
                "@fengmotion/kit", "cat", 50, 0));
        assertEquals(6, items.size());
        for (var item : items) {
            assertEquals("kit", item.sourceKind());
            assertEquals(FxKitCatalogImporter.PROJECT, item.sourceProject());
            assertFalse(item.demo());
            assertEquals(FxStates.Kind.COMPONENT, item.kind());
            assertEquals(FxStates.ExecType.COMPOSABLE, item.execType());
            assertEquals(FxStates.ExecutionStatus.NOT_IMPLEMENTED, item.executionStatus());
            assertTrue(item.sourceVersion().matches("v2\\+sha256:[a-f0-9]{64}"));
            assertTrue(item.steps().stream().anyMatch(s -> s.contains("import {") && s.contains("@fengmotion/kit")));
            assertFalse(item.params().isEmpty());
        }
    }

    @Test
    void refreshIsIdempotentAndPreservesFavoriteAndViewedState(@TempDir Path temp) throws Exception {
        Path source = RenderRuntimePaths.script("", "render-fx-preview.mjs").getParent().resolve("kit/v2");
        try (var paths = Files.walk(source)) {
            for (Path path : paths.toList()) {
                Path target = temp.resolve(source.relativize(path));
                if (Files.isDirectory(path)) Files.createDirectories(target);
                else Files.copy(path, target);
            }
        }
        var first = importer.importFrom(temp);
        assertEquals(6, first.total());
        String id = "kit-v2-keyword-card";
        repository.setFavorite(id, true);
        repository.touchViewed(id);
        var before = repository.userState(id).orElseThrow();
        var importedAt = repository.findById(id).orElseThrow().importedAt();
        var repeat = importer.importFrom(temp);
        assertEquals(0, repeat.imported());
        assertEquals(6, repeat.unchanged());

        // 组件源码变化也会刷新目录身份，不只看 catalog.json 修改时间。
        Files.writeString(temp.resolve("Talking.tsx"), Files.readString(temp.resolve("Talking.tsx")) + "\n// fixture change\n");
        var changed = importer.importFrom(temp);
        assertEquals(6, changed.imported());
        assertNotEquals(first.fingerprint(), changed.fingerprint());
        assertEquals(before, repository.userState(id).orElseThrow());
        assertEquals(importedAt, repository.findById(id).orElseThrow().importedAt());
        assertEquals(0, importer.importFrom(temp).imported());
    }

    @Test
    void invalidPreviewDoesNotPartiallyRefreshCatalog(@TempDir Path temp) throws Exception {
        Files.createDirectories(temp.resolve("library"));
        Files.writeString(temp.resolve("library/catalog.json"), """
                {"schemaVersion":1,"defaults":{},"items":[
                  {"id":"kit-v2-broken","sourcePath":"../outside.tsx","preview":{"module":"../outside.tsx"}}
                ]}
                """);
        int before = repository.countAll();
        assertThrows(IllegalStateException.class, () -> importer.importFrom(temp));
        assertEquals(before, repository.countAll());
    }

    @Test
    void mapperUpsertPreservesForeignKeyChildrenWithEnforcementEnabled() throws Exception {
        // 直接执行真实 Mapper SQL；REPLACE 在 foreign_keys=ON 时会删除收藏。
        String sql = String.join("\n", FxTechniqueMapper.class.getMethod("upsert", FxTechniqueRow.class)
                .getAnnotation(Insert.class).value());
        String[] columns = sql.substring(sql.indexOf('(') + 1, sql.indexOf(')')).split(",");
        try (var connection = DriverManager.getConnection("jdbc:sqlite::memory:"); var statement = connection.createStatement()) {
            statement.execute("PRAGMA foreign_keys=ON");
            statement.execute("CREATE TABLE fx_techniques (" + String.join(",", Arrays.stream(columns)
                    .map(String::trim).map(c -> c + (c.equals("id") ? " TEXT PRIMARY KEY" : " TEXT")).toList()) + ")");
            statement.execute("CREATE TABLE favorites (id TEXT REFERENCES fx_techniques(id) ON DELETE CASCADE)");
            try (var upsert = connection.prepareStatement(sql.replaceAll("#\\{[^}]+}", "?"))) {
                for (int i = 1; i <= columns.length; i++) upsert.setString(i, i == 1 ? "kit-id" : "original");
                upsert.executeUpdate();
                statement.execute("INSERT INTO favorites VALUES ('kit-id')");
                upsert.setString(2, "updated title");
                upsert.executeUpdate();
            }
            try (var result = statement.executeQuery("SELECT COUNT(*) FROM favorites")) {
                assertTrue(result.next());
                assertEquals(1, result.getInt(1));
            }
        }
    }
}
