package com.fengmotion.server.retrieval;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.support.StaticListableBeanFactory;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.skill.domain.SkillInventory;
import com.fengmotion.server.skill.domain.SkillPackage;
import com.fengmotion.server.skill.service.BuiltinSkills;
import com.fengmotion.server.skill.service.SkillCatalog;
import com.fengmotion.server.skill.service.SkillInventoryScanner;
import com.fengmotion.server.skill.store.SkillPackageRepository;

/**
 * {@code GET /api/retrieval/source} 的响应形状：字段一个不少，空值显式为 null。
 */
class RetrievalSourceControllerTest {

    @TempDir Path temp;

    private final Memory repo = new Memory();
    private SkillCatalog catalog;
    private RetrievalSourceController controller;

    @BeforeEach
    void setUp() throws IOException {
        Path packages = Files.createDirectories(temp.resolve("packages"));
        Path pkg = Files.createDirectories(packages.resolve("demo"));
        Files.writeString(pkg.resolve("SKILL.md"), "---\nname: demo\ndescription: 演示\n---\n正文\n");
        Path capabilities = Files.createDirectories(temp.resolve("capabilities"));
        Files.writeString(capabilities.resolve("readme.txt"), "x");
        catalog = new SkillCatalog(repo, new ObjectMapper(), packages.toString(), BuiltinSkills.none());
        SkillInventory report = new SkillInventoryScanner().scan(pkg);
        String packageId = "11111111-1111-4111-8111-000000000001";
        repo.save(new SkillPackage(packageId, "acme", "demo", null, "b".repeat(40), "", pkg.toString(),
                report.files().size(), 1, report, Instant.now()));
        ImportedSkillCorpus skills = new ImportedSkillCorpus(catalog, id -> Optional.of(pkg));
        RetrievalSourceService service = new RetrievalSourceService(skills, catalog,
                new StaticListableBeanFactory().getBeanProvider(
                        com.fengmotion.server.fx.service.FxTechniqueService.class));
        try {
            var field = RetrievalSourceService.class.getDeclaredField("capabilitiesDir");
            field.setAccessible(true);
            field.set(service, capabilities.toString());
        } catch (ReflectiveOperationException impossible) {
            throw new IllegalStateException(impossible);
        }
        controller = new RetrievalSourceController(service);
    }

    @Test
    @DisplayName("清单响应含全部契约字段，未读正文时 content / path / nextOffset 显式为 null")
    void listShape() {
        String id = catalog.list().get(0).id();
        Map<String, Object> body = controller.source("skill", id, null, 0);

        for (String key : List.of("kind", "id", "sourceVersion", "entryPath", "files", "path", "content",
                "nextOffset", "truncated")) {
            assertTrue(body.containsKey(key), "缺少字段：" + key);
        }
        assertEquals("skill", body.get("kind"));
        assertEquals(id, body.get("id"));
        assertEquals("b".repeat(40), body.get("sourceVersion"));
        assertEquals("SKILL.md", body.get("entryPath"));
        assertTrue(body.get("content").toString().contains("正文"));
        assertEquals("SKILL.md",body.get("path"));
        assertNull(body.get("nextOffset"));
        assertNull(body.get("truncated"));
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> files = (List<Map<String, Object>>) body.get("files");
        assertEquals("SKILL.md", files.get(0).get("path"));
        assertTrue(files.get(0).get("sizeBytes") instanceof Long);
    }

    @Test
    @DisplayName("读正文时 path / content / nextOffset 均出现")
    void contentShape() {
        String id = catalog.list().get(0).id();
        Map<String, Object> body = controller.source("skill", id, "SKILL.md", 0);

        assertEquals("SKILL.md", body.get("path"));
        assertTrue(((String) body.get("content")).contains("正文"));
        assertNull(body.get("nextOffset"));
    }

    static final class Memory implements SkillPackageRepository {
        final Map<String, SkillPackage> rows = new ConcurrentHashMap<>();

        public void save(SkillPackage pkg) { rows.put(pkg.id(), pkg); }

        public Optional<SkillPackage> findById(String id) { return Optional.ofNullable(rows.get(id)); }

        public Optional<SkillPackage> findByIdentity(String o, String r, String c, String s) {
            return Optional.empty();
        }

        public List<SkillPackage> findAll() { return List.copyOf(rows.values()); }

        public boolean delete(String id) { return rows.remove(id) != null; }
    }
}
