package com.fengmotion.server.harness.config;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fengmotion.server.harness.client.DshLauncher;
import com.fengmotion.server.harness.client.DshModelCatalog;
import com.fengmotion.server.harness.domain.HarnessDescriptor;
import com.fengmotion.server.harness.service.HarnessService;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class DshProfileDefaultsTest {
    private static final String PROVIDER = "- id: llm-pi-ai\n  config: {}\n";
    private static final String ROUTE = PROVIDER + """
            - id: agent-default-model
              config: {provider: example, model: model-a}
            """;
    @TempDir Path home;

    private Path write(String profile, String yaml) throws IOException {
        Path dir = Files.createDirectories(home.resolve("profiles").resolve(profile));
        return Files.writeString(dir.resolve("cordis.patch.yml"), yaml);
    }

    private HarnessProperties defaults() {
        var properties = new HarnessProperties();
        properties.setDshHome(home.toString());
        properties.setPatch("auto");
        return properties;
    }

    @Test void emptySdkSharesOnlyModelConfigAndKeepsSdkProtocol() throws Exception {
        write("sdk", "[]");
        Path file = write("acp", ROUTE);
        var properties = defaults();
        properties.configureDsh();
        assertEquals("sdk", properties.getProfile());
        assertEquals(file, properties.patchPath());
        assertEquals("example", properties.getProvider());
        assertEquals("model-a", properties.getModel());
    }

    @Test void sdkRouteIsNotAddedTwiceAndExplicitModelWins() throws Exception {
        write("sdk", ROUTE);
        write("acp", ROUTE);
        var properties = defaults();
        properties.setModel("model-b");
        properties.configureDsh();
        assertNull(properties.patchPath());
        assertEquals("example", properties.getProvider());
        assertEquals("model-b", properties.getModel());
    }

    @Test void malformedOrAmbiguousConfigCannotSilentlySwitchProfiles() throws Exception {
        write("acp", ROUTE);
        for (String yaml : List.of("[", ROUTE + ROUTE, "- id: agent-default-model\n  config: {}")) {
            write("sdk", yaml);
            var properties = defaults();
            properties.configureDsh();
            assertNull(properties.getModel());
            assertNull(properties.patchPath());
        }
    }

    @Test void noAutoImportOfPluginsOrDifferentProviders() throws Exception {
        for (String yaml : List.of(ROUTE + "- id: plugin\n  config: {}", ROUTE + "- insert: []",
                ROUTE.replace("id: llm-pi-ai", "id: llm-pi-ai\n  name: plugin"))) {
            write("acp", yaml);
            var properties = defaults();
            properties.configureDsh();
            assertNull(properties.patchPath());
            assertNull(properties.getProvider());
        }
        write("acp", ROUTE);
        var properties = defaults();
        properties.setProvider("different");
        properties.configureDsh();
        assertNull(properties.patchPath());
        assertNull(properties.getModel());
    }

    @Test void desktopAndExplicitPathsPreserveLegacyProviderOnlyInstallations() throws Exception {
        write("sdk", ROUTE);
        Path legacy = write("desktop", PROVIDER);
        Path custom = write("custom", PROVIDER);
        for (Path file : List.of(legacy, custom)) {
            var properties = defaults();
            if (file.equals(custom)) properties.setPatch(custom.toString());
            properties.configureDsh();
            assertEquals(file, properties.patchPath());
            assertEquals("agent2api-ecs", properties.getProvider());
            assertEquals("deepseek-v4.1-flash", properties.getModel());
        }
    }

    @Test void explicitOverridesAndDisabledModesAreRespected() throws Exception {
        Path file = write("custom", ROUTE);
        write("desktop", ROUTE);
        write("acp", ROUTE);
        var explicit = defaults();
        explicit.setPatch(file.toString());
        explicit.setProvider("different");
        explicit.setModel("different-model");
        explicit.configureDsh();
        assertEquals(file, explicit.patchPath());
        assertEquals("different", explicit.getProvider());
        assertEquals("different-model", explicit.getModel());
        var noPatch = defaults();
        noPatch.setPatch("");
        noPatch.configureDsh();
        assertNull(noPatch.patchPath());
        assertNull(noPatch.getProvider());
        var disabled = defaults();
        disabled.setEnabled(false);
        disabled.configureDsh();
        assertNull(disabled.getProvider());
    }

    @Test void missingExplicitPatchOrAbsentDefaultCannotProduceAnAvailableProbe() throws Exception {
        var properties = defaults();
        write("sdk", ROUTE);
        properties.setPatch(home.resolve("missing.yml").toString());
        properties.configureDsh();
        var launcher = mock(DshLauncher.class);
        when(launcher.isBinReachable()).thenReturn(true);
        when(launcher.probeVersion()).thenReturn("fixture");
        var catalog = mock(DshModelCatalog.class);
        var service = new HarnessService(properties, launcher, catalog, null);
        assertEquals("patch_missing", service.probe().reasonCode());
        verifyNoInteractions(catalog);
        properties.setPatch("auto");
        properties.configureDsh();
        when(catalog.read("example")).thenReturn(List.of(
                new DshModelCatalog.Entry("other", "Other", null, null, List.of())));
        service.refresh("dsh-sdk");
        var probe = service.probe();
        assertEquals(HarnessDescriptor.Status.MISCONFIGURED, probe.descriptor().status());
        assertFalse(probe.models().getFirst().isDefault());
    }
}
