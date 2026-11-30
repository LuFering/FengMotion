package com.fengmotion.server.creation.skillworkflow.domain;

import java.util.List;

import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * 工作流列表卡片所需的项目步骤进度只读摘要（由 {@code GET /api/skill-workflows/summaries} 返回）。
 *
 * <p>只汇总当前台账或固定接入说明的真实状态，绝不推断未运行步骤为已完成，也不返回未登记文件。</p>
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record SkillWorkflowSummary(
        String projectId,
        String workflowId,
        String skillId,
        Long integrationRevision,
        long revision,
        int stepsTotal,
        int completedCount,
        int checkpointCount,
        String overallStatus,
        String currentStepId,
        Integer currentStepIndex,
        String currentStepTitle,
        String currentStepStatus,
        boolean canRender,
        PreviewArtifact latestPreviewArtifact,
        List<StepDigest> steps) {

    /** 最近一份可安全预览的登记产物（仅限图片 / 视频，前端仍通过受控 /artifacts 接口读取）。 */
    public record PreviewArtifact(String stepId, String path, String kind) { }

    /** 列表卡片微型流程图所需的轻量步骤状态。 */
    public record StepDigest(String id, String status, boolean checkpoint) { }
}
