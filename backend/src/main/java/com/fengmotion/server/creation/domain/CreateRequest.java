package com.fengmotion.server.creation.domain;

import java.util.List;
import com.fengmotion.server.harness.domain.PermissionMode;
import com.fengmotion.server.harness.domain.HarnessEngine;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.domain.SourceTarget;
import org.springframework.http.HttpStatus;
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
                            @JsonInclude(JsonInclude.Include.NON_NULL) JsonNode skillStep,
                            @JsonInclude(JsonInclude.Include.NON_NULL) List<SourceNote> sourceTargets,
                            @JsonInclude(JsonInclude.Include.NON_NULL) Boolean botDispatch,
                            @JsonInclude(JsonInclude.Include.NON_NULL) String executionMode,
                            @JsonInclude(JsonInclude.Include.NON_NULL) String permissionMode) {
    public CreateRequest(String intent, JsonNode references, String previewImage, Long baseVersion,
                         String correction, String requestId, String sessionId, String userMessageId,
                         String harness, String model, String reasoningEffort, JsonNode workflow, String filmFormat,
                         String outputMode, String sourceHash, SourceTarget target, CreationScope scope,
                         String skill, JsonNode skillStep, List<SourceNote> sourceTargets, Boolean botDispatch, String executionMode) {
        this(intent, references, previewImage, baseVersion, correction, requestId, sessionId, userMessageId,
                harness, model, reasoningEffort, workflow, filmFormat, outputMode, sourceHash, target, scope,
                skill, skillStep, sourceTargets, botDispatch, executionMode, null);
    }

    public CreateRequest withDefaultPermission(String fallback) {
        if (permissionMode != null || askOnly() || "full_access".equals(fallback)) return this;
        return new CreateRequest(intent, references, previewImage, baseVersion, correction, requestId, sessionId,
                userMessageId, harness, model, reasoningEffort, workflow, filmFormat, outputMode, sourceHash, target, scope,
                skill, skillStep, sourceTargets, botDispatch, executionMode, fallback);
    }

    /** 上一轮只读规划仍在等待用户回答提问卡时，本轮表单回复继承 plan 权限，避免提前转入写工程抢跑。 */
    public CreateRequest inheritPlanOnly() {
        if (askOnly()) return this;
        return new CreateRequest(intent, references, previewImage, baseVersion, correction, requestId, sessionId,
                userMessageId, harness, model, reasoningEffort, workflow, filmFormat, outputMode, sourceHash, target, scope,
                skill, skillStep, sourceTargets, botDispatch, executionMode, "plan");
    }

    public CreateRequest(String intent, JsonNode references, String previewImage, Long baseVersion,
                         String correction, String requestId, String sessionId, String userMessageId,
                         String harness, String model, String reasoningEffort, JsonNode workflow, String filmFormat,
                         String outputMode, String sourceHash, SourceTarget target, CreationScope scope,
                         String skill, JsonNode skillStep, List<SourceNote> sourceTargets, Boolean botDispatch) {
        this(intent, references, previewImage, baseVersion, correction, requestId, sessionId, userMessageId,
                harness, model, reasoningEffort, workflow, filmFormat, outputMode, sourceHash, target, scope,
                skill, skillStep, sourceTargets, botDispatch, null);
    }

    public CreateRequest(String intent, JsonNode references, String previewImage, Long baseVersion,
                         String correction, String requestId, String sessionId, String userMessageId,
                         String harness, String model, String reasoningEffort, JsonNode workflow, String filmFormat,
                         String outputMode, String sourceHash, SourceTarget target, CreationScope scope,
                         String skill, JsonNode skillStep, List<SourceNote> sourceTargets) {
        this(intent, references, previewImage, baseVersion, correction, requestId, sessionId, userMessageId,
                harness, model, reasoningEffort, workflow, filmFormat, outputMode, sourceHash, target, scope, skill, skillStep, sourceTargets, null);
    }

    public record SourceNote(String instruction, SourceTarget target) { }

    /** 单目标、技能和其他既有调用继续沿用原签名。 */
    public CreateRequest(String intent, JsonNode references, String previewImage, Long baseVersion,
                         String correction, String requestId, String sessionId, String userMessageId,
                         String harness, String model, String reasoningEffort, JsonNode workflow, String filmFormat,
                         String outputMode, String sourceHash, SourceTarget target, CreationScope scope,
                         String skill, JsonNode skillStep) {
        this(intent, references, previewImage, baseVersion, correction, requestId, sessionId, userMessageId,
                harness, model, reasoningEffort, workflow, filmFormat, outputMode, sourceHash, target, scope, skill, skillStep, null);
    }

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
                userMessageId, harness, model, reasoningEffort, workflow, filmFormat, outputMode, sourceHash, target, scope, chosen, skillStep, sourceTargets, botDispatch, executionMode, permissionMode);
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
                userMessageId, harness, model, reasoningEffort, workflow, filmFormat, outputMode, sourceHash, target, scope, skill, step, sourceTargets, botDispatch, executionMode, permissionMode);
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

    public boolean draftOnly() { return "draft".equals(outputMode) && !askOnly(); }

    /** 只提问 / Plan 模式（只读，不修改工程、不渲染、不写 corrections.md）。 */
    public boolean askOnly() { return "ask".equals(outputMode) || "plan".equals(permissionMode) || requestsPlan(intent); }

    /** 是否是一次来源技能步骤作业（只改稿、不渲染、不推进下一步）。 */
    public boolean skillStepRun() { return skillStep != null && !skillStep.isNull(); }

    // 只检查本轮输入。历史问答、工程指引和续接提示均在后续阶段拼接。
    private static final java.util.regex.Pattern PLAN_FIRST = java.util.regex.Pattern.compile(
            "先(?:给我看|给我|出|制[订定]|拟[定订]|整理|提供|写|做|拿出)[^，。！？；\\n]{0,16}方案");
    public static boolean requestsPlan(String words) {
        if (words == null) return false;
        String latest = words.split("用户指定的目标与上下文", 2)[0].strip();
        return !latest.matches("(?s)^(?:好的?[，, ]*)?(?:按方案做|开始制作|确认执行)(?:[。！!，, ].*)?$")
                && PLAN_FIRST.matcher(latest).find();
    }

    public PermissionMode permission() {
        return askOnly() ? PermissionMode.PLAN : permissionMode == null ? PermissionMode.FULL_ACCESS : PermissionMode.parse(permissionMode);
    }

    public void validateOutputMode() {
        if (permissionMode != null) PermissionMode.parse(permissionMode);
        if (permission().interactive()) {
            if (HarnessEngine.find(harness).orElse(HarnessEngine.DSH) == HarnessEngine.DSH)
                throw new ApiException(HttpStatus.CONFLICT, "capability_unavailable", "当前引擎不支持运行中审批");
            if (requestId == null || requestId.isBlank() || sessionId == null || sessionId.isBlank())
                throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "审批需要请求与会话身份");
        }
        if (executionMode != null) {
            boolean supported = switch (executionMode) {
                case "standard", "fast" -> "codex".equals(harness) || "claude".equals(harness);
                case "ultracode" -> "claude".equals(harness) && reasoningEffort == null;
                default -> false;
            };
            if (!supported || (!draftOnly() && !askOnly()) || model == null || model.isBlank()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "当前引擎、模型或任务不支持所选运行模式");
            }
        }
        // 显式 outputMode="ask" 仍严格拒绝 botDispatch 与源码目标；仅对 draft 请求因先出方案或 plan 权限降级只读时豁免。
        boolean implicitPlan = !"ask".equals(outputMode) && askOnly();
        if (!implicitPlan && Boolean.TRUE.equals(botDispatch)) {
            if (harness != null && com.fengmotion.server.harness.domain.HarnessEngine.find(harness).isEmpty()) throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY,
                    "capability_unavailable", "当前引擎尚未接入 Bot 派遣");
            if (!draftOnly() || skillStepRun() || workflow != null || sessionId == null || sessionId.isBlank()
                    || userMessageId == null || userMessageId.isBlank() || requestId == null || requestId.isBlank()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "Bot 派遣需要工作台改稿会话和消息身份");
            }
        }
        if (!implicitPlan && (target != null || sourceTargets != null || sourceHash != null || scope != null) && (!draftOnly() || baseVersion == null || baseVersion < 0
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
        if (sourceTargets != null) {
            if (target != null || scope != null || previewImage != null || skillStepRun()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "多个源码目标不能与单个目标、画面范围、截图或技能步骤混用");
            }
            if (sourceTargets.size() < CreationScope.MIN_ITEMS || sourceTargets.size() > CreationScope.MAX_ITEMS) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "请指定 2–8 个源码目标");
            }
            for (var note : sourceTargets) {
                if (note == null || note.target() == null || note.instruction() == null || note.instruction().isBlank()
                        || note.instruction().length() > CreationScope.MAX_INSTRUCTION
                        || note.instruction().chars().anyMatch(c -> Character.isISOControl(c) && c != '\n' && c != '\r' && c != '\t')) {
                    throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "每条批注需有源码目标及不超过 2000 字的修改要求");
                }
            }
        }
        if (scope != null) {
            if (filmFormat != null) throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "validation_error", "首次镜头制作不能指定修改范围");
            scope.validateShape(baseVersion);
            if (scope.clip() != null && target != null) throw new com.fengmotion.server.common.ApiException(
                    org.springframework.http.HttpStatus.BAD_REQUEST, "validation_error", "轨道片段与源码目标不能同时指定");
            if (scope.annotations()) {
                if (target != null) throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.BAD_REQUEST,
                        "validation_error", "多条批注与源码目标不能同时指定");
                /* 多条批注里的画面区域没有单独的截图：客户端把各区域的完整原帧等比缩放后拼成一张带编号和标框的拼图作为 previewImage，
                   编号与整个 items 的顺序一致。有区域时拼图必填；只有时间段 / 轨道批注时截图无法说明属于哪一条，仍然禁止。 */
                boolean hasImage = previewImage != null && !previewImage.isBlank();
                if (scope.hasRegionItems() && !hasImage) throw new com.fengmotion.server.common.ApiException(
                        org.springframework.http.HttpStatus.BAD_REQUEST, "validation_error", "画面区域批注需要附带标注各区域的参考拼图");
                if (!scope.hasRegionItems() && hasImage) throw new com.fengmotion.server.common.ApiException(
                        org.springframework.http.HttpStatus.BAD_REQUEST, "validation_error", "多条批注不能附带截图，请为需要画面说明的那一条单独提交");
            }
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
                : new NativeHarnesses.Selection(harness, model, reasoningEffort, executionMode, permissionMode == null && !askOnly() ? null : permission());
    }
}
