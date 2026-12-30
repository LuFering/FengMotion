package com.fengmotion.server.harness.domain;

import com.fasterxml.jackson.annotation.JsonValue;
import com.fengmotion.server.common.ApiException;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import org.springframework.http.HttpStatus;

public enum PermissionMode {
    PLAN("plan"), APPROVAL_REQUIRED("default"), AUTO_ACCEPT_EDITS("acceptEdits"),
    AUTO("default"), FULL_ACCESS("bypassPermissions");

    public final String claude;
    PermissionMode(String claude) { this.claude = claude; }
    @JsonValue public String wire() { return name().toLowerCase(Locale.ROOT); }
    public boolean interactive() { return this != PLAN && this != FULL_ACCESS; }
    public String policy() { return this == APPROVAL_REQUIRED ? "untrusted" : interactive() ? "on-request" : "never"; }
    public String sandbox() { return this == PLAN ? "read-only" : interactive() ? "workspace-write" : "danger-full-access"; }

    public static List<String> supported(HarnessEngine engine) {
        return Arrays.stream(values()).filter(mode -> engine != HarnessEngine.DSH || !mode.interactive())
                .map(PermissionMode::wire).toList();
    }

    public static PermissionMode parse(String value) {
        for (var mode : values()) if (mode.wire().equals(value)) return mode;
        throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "不支持的 permissionMode");
    }
}
