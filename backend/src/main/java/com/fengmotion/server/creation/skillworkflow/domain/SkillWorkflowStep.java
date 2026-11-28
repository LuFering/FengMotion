package com.fengmotion.server.creation.skillworkflow.domain;

import java.util.List;

import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * 台账里冻结的一步（来自接入说明 spec.steps）。
 *
 * <p>台账不会在运行中途随接入说明变化；接入修订变了整份台账标 stale，由用户重新应用。</p>
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record SkillWorkflowStep(String id, String title, String instruction, String sourceRef, boolean checkpoint,
                                List<String> outputs, List<String> allowedWrites) {
    public SkillWorkflowStep(String id,String title,String instruction,String sourceRef,boolean checkpoint,List<String> outputs){
        this(id,title,instruction,sourceRef,checkpoint,outputs,List.of());
    }
    public SkillWorkflowStep {
        outputs = outputs == null ? List.of() : List.copyOf(outputs);
        allowedWrites = allowedWrites == null ? List.of() : List.copyOf(allowedWrites);
    }
}
