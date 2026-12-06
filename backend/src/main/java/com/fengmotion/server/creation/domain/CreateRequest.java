package com.fengmotion.server.creation.domain;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fengmotion.server.harness.client.NativeHarnesses;

public record CreateRequest(String intent, JsonNode references, String previewImage, Long baseVersion,
                            String correction, String requestId, String sessionId, String userMessageId,
                            String harness, String model, String reasoningEffort, JsonNode workflow,
                            @JsonInclude(JsonInclude.Include.NON_NULL) String filmFormat,
                            @JsonInclude(JsonInclude.Include.NON_NULL) String outputMode,
                            @JsonInclude(JsonInclude.Include.NON_NULL) String sourceHash,
                            @JsonInclude(JsonInclude.Include.NON_NULL) com.fengmotion.server.project.domain.SourceTarget target,
                            @JsonInclude(JsonInclude.Include.NON_NULL) CreationScope scope,
                            @JsonInclude(JsonInclude.Include.NON_NULL) String skill,
                            /**
                             * 来源技能步骤运行（契约 skills.md §9）：只有由步骤服务预登记的请求才允许带，
                             * 普通制作 / 对话请求保持 null。放在 workflow 之外，避免改坏旧 workflow 树的比较。
                             */
                            @JsonInclude(JsonInclude.Include.NON_NULL) JsonNode skillStep) {
    /** 技能选择（契约 skills.md §3）：自动（默认，null 同义）。 */
    public static final String SKILL_AUTO = "auto";
    /** 技能选择：本轮不用任何技能。 */
    public static final String SKILL_NONE = "none";

    /** 不带技能选择的写法：skill 为 null（= 自动，项目已选用的技能沿用）。 */
    public CreateRequest(String intent, JsonNode references, String previewImage, Long baseVersion,
                         String correction, String requestId, String sessionId, String userMessageId,
                         String harness, String model, String reasoningEffort, JsonNode workflow, String filmFormat,
                         String outputMode, String sourceHash, com.fengmotion.server.project.domain.SourceTarget target,
                         CreationScope scope) {
        this(intent, references, previewImage, baseVersion, correction, requestId, sessionId, userMessageId,
                harness, model, reasoningEffort, workflow, filmFormat, outputMode, sourceHash, target, scope, null, null);
    }

    /** 换掉技能选择，其余原样（服务层把「沿用」解析成具体技能时用）。 */
    public CreateRequest withSkill(String chosen) {
        return new CreateRequest(intent, references, previewImage, baseVersion, correction, requestId, sessionId,
                userMessageId, harness, model, reasoningEffort, workflow, filmFormat, outputMode, sourceHash, target, scope, chosen, skillStep);
    }

    /** 不带结构化范围的写法：scope 为 null。旧调用方都走这里。 */
    public CreateRequest(String intent, JsonNode references, String previewImage, Long baseVersion,
                         String correction, String requestId, String sessionId, String userMessageId,
                         String harness, String model, String reasoningEffort, JsonNode workflow, String filmFormat,
                         String outputMode, String sourceHash, com.fengmotion.server.project.domain.SourceTarget target) {
        this(intent, references, previewImage, baseVersion, correction, requestId, sessionId, userMessageId,
                harness, model, reasoningEffort, workflow, filmFormat, outputMode, sourceHash, target, null);
    }
    public CreateRequest(String intent, JsonNode references, String previewImage, Long baseVersion,
                         String correction, String requestId, String sessionId, String userMessageId,
                         String harness, String model, String reasoningEffort, JsonNode workflow, String filmFormat, String outputMode) {
        this(intent, references, previewImage, baseVersion, correction, requestId, sessionId,
                userMessageId, harness, model, reasoningEffort, workflow, filmFormat, outputMode, null, null);
    }
    public CreateRequest(String intent, JsonNode references, String previewImage, Long baseVersion,
                         String correction, String requestId, String sessionId, String userMessageId,
                         String harness, String model, String reasoningEffort, JsonNode workflow, String filmFormat) {
        this(intent, references, previewImage, baseVersion, correction, requestId, sessionId,
                userMessageId, harness, model, reasoningEffort, workflow, filmFormat, null);
    }

    /** 换成另一份步骤元数据，其余原样（草稿作业重建请求时保留步骤身份）。 */
    public CreateRequest withSkillStep(JsonNode step) {
        return new CreateRequest(intent, references, previewImage, baseVersion, correction, requestId, sessionId,
                userMessageId, harness, model, reasoningEffort, workflow, filmFormat, outputMode, sourceHash, target, scope, skill, step);
    }

    /** 一次来源技能步骤作业的身份（契约 skills.md §9）；非步骤请求为 null。 */
    public SkillStepRef skillStepRef() {
        if (!skillStepRun()) return null;
        return new SkillStepRef(skillStep.path("workflowId").asText(null), skillStep.path("skillId").asText(null),
                skillStep.path("stepId").asText(null), skillStep.path("integrationRevision").asLong(0),
                skillStep.path("revision").asLong(0));
    }

    /** 步骤作业身份（只看这几个字段，避免把任意 workflow 树当作步骤凭据）。 */
    public record SkillStepRef(String workflowId, String skillId, String stepId, long integrationRevision, long revision) { }

    public boolean draftOnly() { return "draft".equals(outputMode); }

    /** 只提问 / Plan 模式（只读，不修改工程、不渲染、不写 corrections.md）。 */
    public boolean askOnly() { return "ask".equals(outputMode); }

    /** 是否是一次来源技能步骤作业（只改稿、不渲染、不推进下一步）。 */
    public boolean skillStepRun() { return skillStep != null && !skillStep.isNull(); }

    public void validateOutputMode() {
        if ((target != null || sourceHash != null || scope != null) && (!draftOnly() || baseVersion == null || baseVersion < 0
                || sourceHash == null || !sourceHash.matches("files=\\d+;sha256=(?:[0-9a-f]{64}|empty)"))) {
            throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "validation_error", "源码目标或修改范围需要 draft 模式、baseVersion 和 sourceHash");
        }
        if (skill != null && !SKILL_AUTO.equals(skill) && !SKILL_NONE.equals(skill)
                && !skill.matches("[0-9a-f-]{36}\\.[0-9a-f]{12}")) {
            throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "validation_error", "skill 只能是 auto、none 或技能 id");
        }
        if (outputMode != null && !"draft".equals(outputMode) && !"render".equals(outputMode) && !"ask".equals(outputMode)) {
            throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "validation_error", "outputMode 只能是 draft、render 或 ask");
        }
        if (askOnly() && (filmFormat != null || skillStepRun())) {
            throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "validation_error", "只提问模式不支持镜头装配或技能步骤运行");
        }
        if (draftOnly() && filmFormat != null) {
            throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "validation_error", "首次镜头制作不能使用 draft 输出模式");
        }
        if (scope != null) {
            if (filmFormat != null) throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "validation_error", "首次镜头制作不能指定修改范围");
            scope.validateShape(baseVersion);
        }
    }
    public CreateRequest(String intent, JsonNode references, String previewImage, Long baseVersion,
                         String correction, String requestId, String sessionId, String userMessageId,
                         String harness, String model, String reasoningEffort, JsonNode workflow) {
        this(intent, references, previewImage, baseVersion, correction, requestId, sessionId,
                userMessageId, harness, model, reasoningEffort, workflow, null);
    }
    public CreateRequest(String intent, JsonNode references, String previewImage, Long baseVersion,
                         String correction, String requestId, String sessionId, String userMessageId,
                         String harness, String model, String reasoningEffort) {
        this(intent, references, previewImage, baseVersion, correction, requestId, sessionId, userMessageId,
                harness, model, reasoningEffort, null);
    }

    public NativeHarnesses.Selection engineSelection() {
        return harness == null && model == null && reasoningEffort == null ? null
                : new NativeHarnesses.Selection(harness, model, reasoningEffort);
    }
}
