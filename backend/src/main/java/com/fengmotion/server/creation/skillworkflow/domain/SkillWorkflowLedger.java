package com.fengmotion.server.creation.skillworkflow.domain;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * `.fengmotion/skill-workflow.json` 的内容。只读写 JSON 树，不把整份状态当强类型反序列化，
 * 以免一次字段变动就把用户台账读成损坏。
 */
public final class SkillWorkflowLedger {
    public static final String SCHEMA = "fengmotion.skill-workflow/1";
    /** 每一步保留的过往尝试数上限。 */
    public static final int HISTORY = 5;

    private SkillWorkflowLedger() { }

    /** 步骤状态（与前端契约一致）。 */
    public static final class Status {
        public static final String PENDING = "pending";
        public static final String RUNNING = "running";
        public static final String NEEDS_INPUT = "needs_input";
        public static final String AWAITING_CONFIRMATION = "awaiting_confirmation";
        public static final String COMPLETED = "completed";
        public static final String FAILED = "failed";
        public static final String CANCELLED = "cancelled";
        public static final String STALE = "stale";
        private Status() { }

        public static final java.util.Set<String> ALL = java.util.Set.of(PENDING, RUNNING, NEEDS_INPUT,
                AWAITING_CONFIRMATION, COMPLETED, FAILED, CANCELLED, STALE);
    }

    /** 步骤记录的不可变副本，便于校验与测试。 */
    public record StepRecord(String id, String status, Map<String, Object> values) {
        public String requestId() { return text("requestId"); }
        public String message() { return text("message"); }
        @SuppressWarnings("unchecked")
        public List<SkillStepArtifact> artifacts() {
            Object value = values.get("artifacts");
            if (!(value instanceof List<?> list)) return List.of();
            List<SkillStepArtifact> out = new ArrayList<>();
            for (Object item : list) {
                if (item instanceof SkillStepArtifact artifact) out.add(artifact);
            }
            return List.copyOf(out);
        }
        private String text(String key) {
            Object value = values.get(key);
            return value instanceof String string ? string : null;
        }
    }

    /** 从 Jackson 树读出步骤记录；结构不对时返回空（由服务侧统一报损坏）。 */
    public static List<StepRecord> records(com.fasterxml.jackson.databind.JsonNode steps) {
        List<StepRecord> out = new ArrayList<>();
        if (steps == null || !steps.isArray()) return out;
        for (var step : steps) {
            if (!step.isObject()) continue;
            String state = step.path("state").asText(null);
            if (state == null || !Status.ALL.contains(state)) continue;
            Map<String, Object> values = new LinkedHashMap<>();
            step.fields().forEachRemaining(entry -> {
                String key = entry.getKey();
                var value = entry.getValue();
                if (value.isNull()) return;
                if ("artifacts".equals(key)) {
                    values.put(key, artifacts(value));
                } else if (value.isTextual()) {
                    values.put(key, value.asText());
                } else if (value.isBoolean()) {
                    values.put(key, value.booleanValue());
                } else if (value.isIntegralNumber()) {
                    values.put(key, value.asLong());
                }
            });
            out.add(new StepRecord(step.path("id").asText(), state, Map.copyOf(values)));
        }
        return List.copyOf(out);
    }

    /** 从单个步骤或历史快照的 {@code artifacts} JSON 节点解析产物清单。 */
    public static List<SkillStepArtifact> artifacts(com.fasterxml.jackson.databind.JsonNode value) {
        List<SkillStepArtifact> out = new ArrayList<>();
        if (value != null && value.isArray()) {
            for (var item : value) {
                if (item.path("path").isTextual() && item.path("sha256").isTextual()
                        && item.path("sizeBytes").isIntegralNumber()) {
                    out.add(new SkillStepArtifact(item.path("path").asText(),
                            item.path("sha256").asText(), item.path("sizeBytes").asLong()));
                }
            }
        }
        return List.copyOf(out);
    }
}
