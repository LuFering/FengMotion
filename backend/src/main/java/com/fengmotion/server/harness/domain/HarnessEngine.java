package com.fengmotion.server.harness.domain;

import java.util.Arrays;
import java.util.Optional;

/** Only registered engines may launch a process. Keep legacy aliases at the boundary. */
public enum HarnessEngine {
    DSH("dsh-sdk", "DeepSeek", "sdk"),
    CODEX("codex", "Codex", "headless"),
    CLAUDE("claude", "Claude Code", "headless"),
    OPENCODE("opencode", "OpenCode", "acp"),
    AGY("agy", "Antigravity", "acp");

    public final String id;
    public final String label;
    public final String kind;

    HarnessEngine(String id, String label, String kind) {
        this.id = id;
        this.label = label;
        this.kind = kind;
    }

    public boolean acp() { return kind.equals("acp"); }

    public static Optional<HarnessEngine> find(String id) {
        if ("deepseek".equals(id)) return Optional.of(DSH);
        return Arrays.stream(values()).filter(engine -> engine.id.equals(id)).findFirst();
    }

    public static HarnessEngine selected(String id) {
        if (id == null || id.isBlank()) return DSH;
        return find(id).orElseThrow(() -> new IllegalArgumentException("未知引擎"));
    }
}
