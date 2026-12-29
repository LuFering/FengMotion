package com.fengmotion.server.common;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;

/** 以已登记的项目或数据目录为锚。逐级检查，包括尚未创建的目标和悬空链接。 */
public final class ManagedPaths {
    private ManagedPaths() {}

    public static Path child(Path root, Path candidate) throws IOException {
        Path base = root.toAbsolutePath().normalize();
        Path target = candidate.toAbsolutePath().normalize();
        if (target.equals(base) || !target.startsWith(base) || !candidate.toAbsolutePath().equals(target)
                || !Files.isDirectory(base, LinkOption.NOFOLLOW_LINKS)) throw invalid();
        Path real = base.toRealPath();
        if (!real.equals(base.toRealPath(LinkOption.NOFOLLOW_LINKS))) throw invalid();
        Path current = base;
        for (var part : base.relativize(target)) {
            current = current.resolve(part);
            if (Files.notExists(current, LinkOption.NOFOLLOW_LINKS)) break;
            if (Files.isSymbolicLink(current) || !current.toRealPath().startsWith(real)) throw invalid();
        }
        return target;
    }

    /** 临时文件不得与可上传同名文件的 renders 目录混放。 */
    public static Path staging(Path project) throws IOException {
        return Files.createDirectories(child(project, project.resolve(".fengmotion/artifact-staging")));
    }

    public static boolean safe(Path root, Path candidate) {
        try { child(root, candidate); return true; }
        catch (IOException | SecurityException failure) { return false; }
    }

    private static IOException invalid() { return new IOException("受管路径越界或含链接"); }
}
