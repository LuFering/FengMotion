package com.fengmotion.server.project.domain;

import java.util.Map;

/** 由掌握成片和审片协议的模块提供，避免项目模块反向依赖渲染与创作。 */
public interface ProjectMediaSummary {
    record Counts(boolean approved, int clips) {
        public static final Counts EMPTY = new Counts(false, 0);
    }

    Map<String, Counts> current(Map<String, ProjectScene> scenes, boolean verifyVideo);
}
