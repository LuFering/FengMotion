package com.fengmotion.server.project.domain;

/** 项目域只读查询：工作流定义是否仍被某个项目的默认绑定引用。 */
public interface WorkflowBindingReferenceGuard {
    boolean referencesWorkflow(String projectId, String workflowId);
}
