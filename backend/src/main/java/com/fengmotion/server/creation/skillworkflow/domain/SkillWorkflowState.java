package com.fengmotion.server.creation.skillworkflow.domain;

import java.util.List;

import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * GET /api/projects/{pid}/skill-workflow 与 run/confirm/skip 的返回体（契约字段；stepsTotal 是便于前端计数的额外字段）。
 *
 * <p>{@code canRender} 只说明「每一步都已被用户确认、工作稿未在最后一步之后变过、且项目已具备可渲染的 film.config.json 配置」，
 * 它不触发渲染；出片仍走用户显式发起的常规入口。</p>
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record SkillWorkflowState(String projectId, String workflowId, String skillId, Long integrationRevision,
                                 long revision, String activeRequestId, List<Step> steps, boolean canRender,
                                 int stepsTotal, String renderReadyReason) {

    public SkillWorkflowState(String projectId, String workflowId, String skillId, Long integrationRevision,
                              long revision, String activeRequestId, List<Step> steps, boolean canRender,
                              int stepsTotal) {
        this(projectId, workflowId, skillId, integrationRevision, revision, activeRequestId, steps, canRender, stepsTotal, null);
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Step(String id, String title, String instruction, String sourceRef, boolean checkpoint,
                       List<String> outputs, String status, String requestId, List<SkillStepArtifact> artifacts,
                       String message, String skippedReason) {
        public Step(String id, String title, String instruction, String sourceRef, boolean checkpoint,
                    List<String> outputs, String status, String requestId, List<SkillStepArtifact> artifacts,
                    String message) {
            this(id, title, instruction, sourceRef, checkpoint, outputs, status, requestId, artifacts, message, null);
        }
    }
}
