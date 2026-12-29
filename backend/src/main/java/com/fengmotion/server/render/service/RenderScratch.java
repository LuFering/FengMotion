package com.fengmotion.server.render.service;

import com.fengmotion.server.common.ManagedPaths;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.util.FileSystemUtils;

/** 只删除本次调用独占的子目录。绝不按前缀扫描系统临时目录。 */
@Slf4j
record RenderScratch(Path root, Path dir) implements AutoCloseable {
    static RenderScratch create(String dataDir, Path fallback) throws IOException {
        Path root = (dataDir == null ? fallback : Path.of(dataDir)).toAbsolutePath().normalize();
        Files.createDirectories(root);
        Path base = ManagedPaths.child(root, root.resolve("render-tmp"));
        Files.createDirectories(base);
        Path dir = base.resolve(ProcessHandle.current().pid() + "-" + UUID.randomUUID() + ".partial");
        return new RenderScratch(root, Files.createDirectory(ManagedPaths.child(root, dir)));
    }

    void configure(ProcessBuilder builder) {
        for (String key : List.of("TMPDIR", "TEMP", "TMP")) builder.environment().put(key, dir.toString());
    }

    @Override public void close() {
        try { FileSystemUtils.deleteRecursively(ManagedPaths.child(root, dir)); }
        catch (IOException failure) { log.warn("本次渲染临时目录清理失败"); }
    }
}
