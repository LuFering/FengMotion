package com.fengmotion.server.chat.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.util.List;
import org.junit.jupiter.api.Test;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.harness.config.HarnessProperties;
import com.fengmotion.server.harness.service.HarnessService;

class ChatSelectionTest {
    private ChatStreamService serviceWith(List<HarnessService.ModelEntry> models) {
        HarnessService harness = mock(HarnessService.class);
        when(harness.listModels(HarnessService.DSH_ID)).thenReturn(models);
        HarnessProperties properties = new HarnessProperties();
        properties.setModel("model-b");
        return new ChatStreamService(harness, null, null, null, properties, null, null, null, null, null, null);
    }

    private static final List<HarnessService.ModelEntry> catalog = List.of(
            new HarnessService.ModelEntry("model-b", "B", false, null, null, List.of("low", "medium", "high")),
            new HarnessService.ModelEntry("unknown", "Unknown", false, null, null, null),
            new HarnessService.ModelEntry("no-reasoning", "No reasoning", false, null, null, List.of()));

    @Test
    void onlyAcceptsModelsFromCurrentCatalogAndKnownLevels() {
        var service = serviceWith(catalog);
        assertDoesNotThrow(() -> service.validateSelection(null, null));
        assertDoesNotThrow(() -> service.validateSelection("model-b", "high"));
        assertThrows(ApiException.class, () -> service.validateSelection("unknown", "ultra"));
        assertThrows(ApiException.class, () -> service.validateSelection("model-b", "turbo"));
        assertThrows(ApiException.class, () -> service.validateSelection("other", null));
        assertThrows(ApiException.class, () -> service.validateSelection("", null));
        assertThrows(ApiException.class, () -> service.validateSelection(null, "  "));
    }

    @Test
    void rejectsUnadvertisedLevelsInsteadOfSilentlyChangingTheSelection() {
        var service = serviceWith(catalog);
        assertThrows(ApiException.class, () -> service.validateSelection("model-b", "max"));
        assertThrows(ApiException.class, () -> service.validateSelection("no-reasoning", "high"));
        assertDoesNotThrow(() -> service.validateSelection("deepseek", "model-b", "low"));
        assertThrows(ApiException.class, () -> service.validateSelection("unknown-engine", "model-b", "high"));
        assertDoesNotThrow(() -> service.validateSelection(null, "medium"));
        var other = serviceWith(List.of(new HarnessService.ModelEntry("new-model", "New", true, null, null, List.of("xhigh"))));
        assertDoesNotThrow(() -> other.validateSelection("new-model", "xhigh"));
        assertThrows(ApiException.class, () -> other.validateSelection("new-model", "low"));
    }
}
