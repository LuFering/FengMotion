package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.nio.file.Files;
import java.nio.file.Path;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiExceptionHandler;
import com.fengmotion.server.creation.api.StillsBudgetController;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class StillsBudgetTest {
    @TempDir Path root;

    @Test void acceptsAliasesInEitherDirectionAndRejectsUnrelatedOrInvalidPaths() throws Exception {
        Path real = Files.createDirectory(root.resolve("real"));
        Path link = Files.createSymbolicLink(root.resolve("link"), real);
        for (Path opened : java.util.List.of(real, link)) {
            try (var turn = StillsBudget.open(opened, false)) {
                String permit = Files.readString(real.resolve(StillsBudget.PERMIT));
                for (String wrong : new String[]{null, " ", "\0", root.toString()}) {
                    var error = assertThrows(com.fengmotion.server.common.ApiException.class,
                            () -> StillsBudget.consume(permit, wrong));
                    assertEquals(403, error.getStatus().value());
                    assertEquals("stills_budget_inactive", error.getCode());
                }
                assertThrows(com.fengmotion.server.common.ApiException.class,
                        () -> StillsBudget.consume("wrong", real.toString()));
                assertTrue(StillsBudget.consume(permit, (opened.equals(real) ? link : real).toString()).ok());
                assertEquals(2, StillsBudget.consume(permit, opened.toString()).used());
                assertEquals(2, turn.used());
            }
        }
    }

    @Test void apiUsesOnlyTheActiveTurnEvenWithNoWorkspaceStateLeft() throws Exception {
        var mvc = MockMvcBuilders.standaloneSetup(new StillsBudgetController())
                .setControllerAdvice(new ApiExceptionHandler()).build();
        String url = "/api/internal/stills-budget/consume";
        String body;
        try (var turn = StillsBudget.open(root, false)) {
            var permit = Files.readString(root.resolve(StillsBudget.PERMIT));
            body = new ObjectMapper().writeValueAsString(new StillsBudgetController.Request(permit, root.toString()));
            Files.delete(root.resolve(StillsBudget.PERMIT));
            Files.delete(root.resolve(".fengmotion"));
            int limit = StillsBudget.limit(false);
            for (int i = 0; i <= limit; i++) {
                mvc.perform(post(url).contentType("application/json").content(body))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.limit").value(limit))
                        .andExpect(jsonPath("$.used").value(Math.min(i + 1, limit)))
                        .andExpect(jsonPath("$.ok").value(i < limit))
                        .andExpect(jsonPath("$.project").doesNotExist());
            }
            assertEquals(limit, turn.used());
        }
        try (var next = StillsBudget.open(root, true)) {
            mvc.perform(post(url).contentType("application/json").content(body))
                    .andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.error.code").value("stills_budget_inactive"));
            assertEquals(0, next.used());
        }
    }
}
