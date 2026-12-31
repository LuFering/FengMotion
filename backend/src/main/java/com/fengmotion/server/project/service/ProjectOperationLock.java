package com.fengmotion.server.project.service;

import java.util.HashSet;
import java.util.Set;
import java.util.Map;
import java.util.HashMap;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import com.fengmotion.server.common.ApiException;

/** 同进程内串行化同一项目的源码创作、渲染与恢复。 */
@Component
public class ProjectOperationLock implements com.fengmotion.server.common.ProjectActivityGate {
    private final Set<String> busy = ConcurrentHashMap.newKeySet();
    private final Set<String> cleaning = ConcurrentHashMap.newKeySet();
    private final Set<String> deleting = ConcurrentHashMap.newKeySet();
    private final Set<String> configuring = ConcurrentHashMap.newKeySet();
    private final Map<String, Integer> activities = new HashMap<>();

    private final Map<String, Integer> foreground = new HashMap<>();
    private final Map<String, Set<Lease>> background = new HashMap<>();

    public synchronized void acquire(String projectId) {
        requireAvailable(projectId);
        if (!busy.add(projectId)) throw new ApiException(HttpStatus.CONFLICT, "project_busy",
                "这个项目正在创作、渲染或恢复，请等本轮结束后再提交");
        preemptBackground(projectId);
    }

    /** 配置切换不能抢占已接受但尚未执行的任务；准入与排队租约检查必须原子完成。 */
    public synchronized void acquireIdleConfiguration(String projectId) {
        requireAvailable(projectId);
        if (busy.contains(projectId) || activities.containsKey(projectId)) throw new ApiException(HttpStatus.CONFLICT, "project_busy",
                "项目仍有制作、出片或预览占用，请等操作结束后再更换工作流");
        configuring.add(projectId);
        busy.add(projectId);
        preemptBackground(projectId);
    }

    public synchronized void release(String projectId) { busy.remove(projectId); configuring.remove(projectId); }
    public boolean isBusy(String projectId) { return busy.contains(projectId); }

    public synchronized Lease participate(String projectId) {
        if (projectId == null || projectId.isBlank()) return new Lease(null, Kind.ACTIVITY, null);
        requireAvailable(projectId);
        activities.merge(projectId, 1, Integer::sum);
        return new Lease(projectId, Kind.ACTIVITY, null);
    }

    /** 从受理（含等待队列）直到收尾都暂停后台工作，不改变原有项目写锁语义。 */
    public synchronized Lease participateForeground(String projectId) {
        if (projectId == null || projectId.isBlank()) return participate(projectId);
        requireAvailable(projectId);
        activities.merge(projectId, 1, Integer::sum);
        foreground.merge(projectId, 1, Integer::sum);
        preemptBackground(projectId);
        return new Lease(projectId, Kind.FOREGROUND, null);
    }

    /** 后台只保护项目不被删除。抢占回调只发停止信号，不做 I/O 或等待子进程。 */
    public synchronized Lease participateBackground(String projectId, Runnable stop) {
        requireAvailable(projectId);
        if (busy.contains(projectId) || foreground.containsKey(projectId)) {
            throw new ApiException(HttpStatus.CONFLICT, "project_busy", "项目有制作任务，暂不启动后台预渲染");
        }
        Lease lease = new Lease(projectId, Kind.BACKGROUND, stop);
        background.computeIfAbsent(projectId, ignored -> new HashSet<>()).add(lease);
        return lease;
    }

    private void preemptBackground(String projectId) {
        var leases = background.get(projectId);
        if (leases != null) for (var lease : leases) lease.stop.run();
    }

    public synchronized Lease beginDeletion(String projectId) {
        requireAvailable(projectId);
        if (busy.contains(projectId) || activities.containsKey(projectId) || background.containsKey(projectId)) {
            throw new ApiException(HttpStatus.CONFLICT, "project_busy",
                    "项目仍有创作、聊天、出片或预览占用，请等任务退出并关闭实时预览后再删除");
        }
        deleting.add(projectId);
        return new Lease(projectId, Kind.DELETION, null);
    }

    public synchronized Lease beginCacheCleanup(String projectId) {
        requireAvailable(projectId);
        if (busy.contains(projectId) || activities.containsKey(projectId) || background.containsKey(projectId)) {
            throw new ApiException(HttpStatus.CONFLICT, "project_busy", "项目仍在使用，请等任务结束并关闭实时预览后再清理");
        }
        cleaning.add(projectId);
        return new Lease(projectId, Kind.CLEANUP, null);
    }

    private void requireAvailable(String projectId) {
        if (cleaning.contains(projectId)) throw new ApiException(HttpStatus.CONFLICT, "project_busy", "项目正在清理缓存，请稍后重试");
        if (deleting.contains(projectId)) throw new ApiException(HttpStatus.CONFLICT, "project_deleting", "项目正在删除，请稍后重新读取项目列表");
        if (configuring.contains(projectId)) throw new ApiException(HttpStatus.CONFLICT, "project_busy", "项目正在更换工作流，请完成后重试");
    }

    private enum Kind { ACTIVITY, FOREGROUND, BACKGROUND, CLEANUP, DELETION }

    public final class Lease implements com.fengmotion.server.common.ProjectActivityGate.Scope {
        private final String projectId;
        private final Kind kind;
        private final Runnable stop;
        private boolean closed;

        private Lease(String projectId, Kind kind, Runnable stop) {
            this.projectId = projectId;
            this.kind = kind;
            this.stop = stop;
        }

        @Override public void close() {
            synchronized (ProjectOperationLock.this) {
                if (closed || projectId == null) return;
                closed = true;
                switch (kind) {
                    case CLEANUP -> cleaning.remove(projectId);
                    case DELETION -> deleting.remove(projectId);
                    case BACKGROUND -> {
                        var leases = background.get(projectId);
                        leases.remove(this);
                        if (leases.isEmpty()) background.remove(projectId);
                    }
                    case ACTIVITY, FOREGROUND -> {
                        activities.computeIfPresent(projectId, (key, count) -> count == 1 ? null : count - 1);
                        if (kind == Kind.FOREGROUND) {
                            foreground.computeIfPresent(projectId, (key, count) -> count == 1 ? null : count - 1);
                        }
                    }
                }
            }
        }
    }
}
