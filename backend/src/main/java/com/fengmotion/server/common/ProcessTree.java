package com.fengmotion.server.common;

import java.io.IOException;
import java.nio.file.DirectoryIteratorException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.function.Consumer;

public final class ProcessTree {
    private ProcessTree() { }

    /** 获取清理时的后代快照。Linux 上 JDK 的 descendants 会遍历整机进程，可能耗尽取消时限。 */
    public static List<ProcessHandle> descendants(Process process) {
        if (!process.isAlive()) return List.of();
        if (!"Linux".equals(System.getProperty("os.name"))) return process.descendants().toList();

        // 取消通常由中断触发，不能让已有的中断标记提前关闭 procfs 读取通道。
        boolean interrupted = Thread.interrupted();
        var found = new LinkedHashSet<ProcessHandle>();
        try {
            var pending = new ArrayDeque<ProcessHandle>();
            pending.add(process.toHandle());
            while (!pending.isEmpty()) {
                var parent = pending.remove();
                if (!parent.isAlive()) continue;
                forEachChild(parent, child -> {
                    if (found.add(child)) pending.add(child);
                });
            }
        } catch (IOException | DirectoryIteratorException | NumberFormatException | SecurityException
                | UnsupportedOperationException unavailable) {
            // 内核未开放 children、线程消失或权限不足时沿用 JDK，同时保留已找到的后代。
            if (process.isAlive()) process.descendants().forEach(found::add);
        } finally {
            if (interrupted) Thread.currentThread().interrupt();
        }
        return List.copyOf(found);
    }

    private static void forEachChild(ProcessHandle parent, Consumer<ProcessHandle> visit) throws IOException {
        // children 按创建子进程的线程列出，必须检查所有线程。
        Path tasks = Path.of("/proc", Long.toString(parent.pid()), "task");
        try (var threads = Files.newDirectoryStream(tasks)) {
            for (Path thread : threads) {
                String children = Files.readString(thread.resolve("children")).strip();
                if (children.isEmpty()) continue;
                for (String pid : children.split("\\s+")) {
                    var child = ProcessHandle.of(Long.parseLong(pid)).orElse(null);
                    // 读取期间 PID 可能已复用，只保留仍属于该父进程的句柄。
                    if (child != null && child.parent().filter(parent::equals).isPresent()) visit.accept(child);
                }
            }
        }
    }
}
