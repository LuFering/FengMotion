package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.domain.ProjectSceneVersion;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.ProjectSceneRepository;
import com.fengmotion.server.skill.domain.SkillIntegration;
import com.fengmotion.server.skill.service.SkillCatalog;
import com.fengmotion.server.skill.service.SkillIntegrationService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.nio.file.Path;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ProductionServiceTest {
    private final ObjectMapper json = new ObjectMapper();
    private final SkillCatalog catalog = mock(SkillCatalog.class);
    private final SkillIntegrationService integrations = mock(SkillIntegrationService.class);
    private final ProjectWorktreeService sources = mock(ProjectWorktreeService.class);
    private final ProjectSceneRepository scenes = mock(ProjectSceneRepository.class);
    private final ProjectWorkflowBindingService bindings = mock(ProjectWorkflowBindingService.class);
    @TempDir Path root;
    private LocalStateStore store() {
        var documents = new LocalStateStore(new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:" + root.resolve("test.db"))), json);
        ReflectionTestUtils.invokeMethod(documents, "init");
        return documents;
    }
    @Test void helperIsPinnedAndScopedAndCheckedAgainWhenDispatched() throws Exception {
        var store = store();
        var skill = new SkillCatalog.AvailableSkill("s", "pkg", "repo", "sha", "断句", "", "SKILL.md", "s", true, 1, false);
        when(catalog.find("s")).thenReturn(Optional.of(skill));
        when(catalog.list()).thenReturn(List.of(skill));
        var accepted = new SkillIntegration("s", 2, "checked", new SkillIntegration.Source("pkg", "sha", "SKILL.md", "hash"),
                json.readTree("""
                        {"purpose":"helper","steps":[{"instruction":"按意群分行","recommendedBot":"subtitle"}],"requirements":[{"kind":"command","name":"ignored"}]}
                        """), List.of(), true, "now");
        when(integrations.requireExecutable("s", 2)).thenReturn(accepted);
        when(integrations.read("s")).thenReturn(accepted);
        var registry = new BotRegistry(store, json, new BotEvents(), mock(ProjectFilmRenderService.class), new BotHelpers(catalog, integrations));
        var selection = json.createObjectNode().put("helperId", "s").put("helperRevision", 2);
        var member = registry.member("p", "subtitle");
        assertThrows(ApiException.class, () -> registry.mount("p", new BotRegistry.Mount("visual", "s", 2, false)));
        var mount = new BotRegistry.Mount("subtitle", "s", 2, false);
        registry.mount("p", mount);
        assertEquals(1, registry.mount("p", mount).path("helpers").size());
        assertEquals(1, new ProductionService(store, sources, scenes, catalog, integrations, bindings).skills().get("pkg").mounted());
        assertEquals("按意群分行", registry.helper("p", member, selection).notes().strip());
        assertThrows(ApiException.class, () -> registry.helper("q", member, selection));
        assertThrows(ApiException.class, () -> registry.helper("p", member, selection.deepCopy().put("helperRevision", 3)));
        when(catalog.find("s")).thenReturn(Optional.empty());
        assertThrows(ApiException.class, () -> registry.helper("p", member, selection));
        assertTrue(registry.mount("p", new BotRegistry.Mount("subtitle", "s", 2, true)).path("helpers").isEmpty());
    }
    @Test void extractsOnlyGenericStructureAndRejectsOtherVersions() throws Exception {
        var store = store();
        when(sources.read("p")).thenReturn(new ProjectWorktreeService.State("p", 3, "h", "h", false, "clean", false, "film.mp4"));
        when(scenes.findVersion("p", 3)).thenReturn(Optional.of(new ProjectSceneVersion("p", 3, json.createObjectNode(), "original", "客户名字和口播", "历史记录", "film.mp4", "task", null, null)));
        store.put("creation-request", "request", "p", 0, json.readTree("""
                {"state":"edited","request":{"intent":"镜头 客户保密","references":[{"kind":"upload","mimeType":"image/png","name":"secret.png"}]}}
                """), false);
        store.put("bot-task", "task", "p", 0, json.readTree("""
                {"role":"subtitle","state":"applied","summary":"历史记录"}
                """), false);
        var service = new ProductionService(store, sources, scenes, catalog, integrations, bindings);
        var recipe = service.extract("p", 3);
        assertEquals(List.of("图片"), recipe.slots());
        assertEquals(List.of("subtitle"), recipe.roles());
        assertTrue(recipe.brief().contains("镜头") && recipe.brief().contains("口播"));
        assertFalse(recipe.toString().matches("(?s).*(客户|历史记录|secret|film.mp4|original).*"));
        assertTrue(service.facts("p").hasDraft());
        assertThrows(ApiException.class, () -> service.extract("p", 2));
    }
}
