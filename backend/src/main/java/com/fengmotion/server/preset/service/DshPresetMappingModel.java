package com.fengmotion.server.preset.service;

import com.fengmotion.server.harness.client.NativeHarnesses.Selection;


import org.springframework.beans.factory.annotation.Value;

import org.springframework.stereotype.Component;

import com.fengmotion.server.harness.client.HarnessText;
import com.fengmotion.server.harness.config.HarnessProperties;

/** 兼容已保存的预设与旧客户端。显式传入引擎时沿用当前选择。 */
@Component
public class DshPresetMappingModel implements PresetMappingModel {

    private final HarnessText model;
    private final HarnessProperties properties;
    private final long timeoutMs;
    private final String provider;
    private final String modelId;

    public DshPresetMappingModel(HarnessText model, HarnessProperties properties,
                                 @Value("${fengmotion.preset.mapping-timeout-ms:120000}") long timeoutMs,
                                 @Value("${fengmotion.preset.mapping-provider:}") String provider,
                                 @Value("${fengmotion.preset.mapping-model:}") String modelId) {
        this.model = model;
        this.properties = properties;
        this.timeoutMs = timeoutMs;
        this.provider = provider == null || provider.isBlank() ? properties.getProvider() : provider.strip();
        this.modelId = modelId == null || modelId.isBlank() ? properties.getModel() : modelId.strip();
    }

    @Override
    public boolean available() {
        if (!properties.isEnabled() || provider == null || provider.isBlank() || modelId == null || modelId.isBlank()) return false;
        String binary = properties.getBin();
        if (binary == null || binary.isBlank()) return false;
        java.nio.file.Path executable = java.nio.file.Path.of(binary);
        if (executable.isAbsolute() || binary.contains("/") || binary.contains("\\")) return java.nio.file.Files.isExecutable(executable);
        return java.util.Arrays.stream(System.getenv().getOrDefault("PATH", "").split(java.io.File.pathSeparator))
                .filter(part -> !part.isBlank()).map(part -> java.nio.file.Path.of(part).resolve(binary))
                .anyMatch(java.nio.file.Files::isExecutable);
    }

    @Override
    public String generate(String system, String prompt) {
        return generate(system, prompt, null);
    }

    @Override public String generate(String system, String prompt, Selection engine) {
        return model.generate(engine, system, prompt, "model_unavailable", engine == null ? provider : null,
                engine == null ? modelId : null, timeoutMs);
    }
}
