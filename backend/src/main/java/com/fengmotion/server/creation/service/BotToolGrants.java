package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fengmotion.server.project.store.LocalStateStore;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.List;

/** 绿灯只来自一次正在等待的用户投票。全局 Bot 代调环境工具时沿用析境的同一项目授权。 */
@Component
@RequiredArgsConstructor
final class BotToolGrants {
    private static final String STORE = "bot-tool-grant";
    private final LocalStateStore store;
    record Grant(String actor, String tool) {}

    private String key(String project, String actor, String tool) {
        return project + "/" + (tool.startsWith("env_") ? "environment" : actor) + "/" + tool;
    }

    boolean allows(String project, String actor, String tool) {
        return store.find(STORE, key(project, actor, tool))
                .filter(d -> !d.deleted() && project.equals(d.projectId())).isPresent();
    }

    List<Grant> list(String project) {
        return store.list(STORE, project, 100).stream()
                .map(d -> new Grant(d.data().path("actor").asText(), d.data().path("tool").asText())).toList();
    }

    synchronized void set(String project, String actor, String tool, boolean allow) {
        String id = key(project, actor, tool);
        var before = store.find(STORE, id);
        if (!allow && before.isEmpty()) return;
        var data = JsonNodeFactory.instance.objectNode().put("actor", tool.startsWith("env_") ? "environment" : actor)
                .put("tool", tool);
        store.put(STORE, id, project, before.map(LocalStateStore.Document::revision).orElse(0L), data, !allow);
    }
}
