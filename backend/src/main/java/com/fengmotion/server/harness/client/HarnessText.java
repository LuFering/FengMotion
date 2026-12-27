package com.fengmotion.server.harness.client;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.harness.config.HarnessProperties;
import com.fengmotion.server.harness.domain.HarnessEngine;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.time.Duration;

/** Single-use analysis. The caller supplies text only, never a project or package directory. */
@Component
@RequiredArgsConstructor
public class HarnessText {
    private final NativeHarnesses engines;
    private final DshDirectTextModel dsh;
    private final HarnessProperties config;

    public String generate(NativeHarnesses.Selection selection, String system, String prompt, String errorCode,
                           String provider, String defaultModel, long timeoutMs) {
        try {
            if (!config.isEnabled()) throw new IOException();
            if (selection != null && (HarnessEngine.find(selection.harness()).isEmpty() || selection.executionMode() != null))
                throw new IllegalArgumentException();
            if (selection != null && selection.nativeEngine()) {
                return engines.readText(selection, system + "\n\n" + prompt, Duration.ofMillis(timeoutMs), null);
            }
            String model = selection != null && selection.model() != null ? selection.model() : defaultModel;
            return dsh.generate(new DshDirectTextModel.Request(provider == null ? config.getProvider() : provider,
                    model == null ? config.getModel() : model, system, prompt, 12000, timeoutMs)).text();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, errorCode, "整理已中断，原稿保留");
        } catch (IOException | IllegalArgumentException failed) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, errorCode, "所选引擎暂时无法整理，请检查登录和模型选择。原稿保留");
        }
    }
}
