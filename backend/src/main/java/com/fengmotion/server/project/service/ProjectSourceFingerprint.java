package com.fengmotion.server.project.service;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.nio.file.attribute.FileTime;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import lombok.extern.slf4j.Slf4j;

@Slf4j
public final class ProjectSourceFingerprint {
    public static final String EMPTY = "files=0;sha256=empty";
    static final String INVALID_ENTRY = "error:invalid_entry:";

    record Stamp(long size, FileTime modified, Object fileKey, Object changed) {
        static Stamp read(Path path) throws java.io.IOException {
            var attrs = Files.readAttributes(path, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
            Object changed = null;
            if (attrs.size() > ProjectSourceSnapshots.LARGE_MEDIA_THRESHOLD_BYTES
                    && path.getFileSystem().supportedFileAttributeViews().contains("unix")) {
                changed = Files.getAttribute(path, "unix:ctime", LinkOption.NOFOLLOW_LINKS);
            }
            return new Stamp(attrs.size(), attrs.lastModifiedTime(), attrs.fileKey(), changed);
        }
    }

    // 历史版本散列的是路径与文件原始字节串。只有前缀也一致才可复用读到文件末尾时的摘要状态。
    private record Cached(Stamp stamp, String prefix, MessageDigest after) {}
    private static final Map<Path, Cached> LARGE_FILES = Collections.synchronizedMap(
            new LinkedHashMap<>(64, 0.75f, true) {
                @Override protected boolean removeEldestEntry(Map.Entry<Path, Cached> eldest) {
                    return size() > 512;
                }
            });

    private ProjectSourceFingerprint() {}

    public static String compute(Path projectRoot) {
        return compute(projectRoot, true);
    }

    static String computeFresh(Path projectRoot) {
        return compute(projectRoot, false);
    }

    private static String compute(Path projectRoot, boolean cached) {
        try {
            List<Path> files = ProjectSourceLayout.files(projectRoot);
            if (files.isEmpty()) return EMPTY;
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[65536];
            for (Path file : files) {
                digest.update(projectRoot.relativize(file).toString().getBytes(StandardCharsets.UTF_8));
                digest.update((byte) 0);
                digest = append(digest, file, buffer, cached);
                digest.update((byte) 0);
            }
            return "files=" + files.size() + ";sha256=" + HexFormat.of().formatHex(digest.digest());
        } catch (ProjectSourceLayout.InvalidEntry invalid) {
            return INVALID_ENTRY + invalid.getMessage();
        } catch (Exception failure) {
            log.warn("计算源码指纹失败：{}", projectRoot, failure);
            return "error:" + failure.getClass().getSimpleName();
        }
    }

    private static MessageDigest append(MessageDigest digest, Path file, byte[] buffer, boolean cached)
            throws java.io.IOException {
        Path key = file.toAbsolutePath().normalize();
        Stamp stamp = cached ? Stamp.read(file) : null;
        String prefix = null;
        if (stamp != null && stamp.size() > ProjectSourceSnapshots.LARGE_MEDIA_THRESHOLD_BYTES) {
            try {
                prefix = HexFormat.of().formatHex(((MessageDigest) digest.clone()).digest());
                Cached hit = LARGE_FILES.get(key);
                if (hit != null && stamp.equals(hit.stamp()) && prefix.equals(hit.prefix())) {
                    return (MessageDigest) hit.after().clone();
                }
            } catch (CloneNotSupportedException unsupported) {
                prefix = null;
            }
        }
        try (var input = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
            int count;
            while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
        }
        if (prefix != null && stamp.equals(Stamp.read(file))) {
            try {
                LARGE_FILES.put(key, new Cached(stamp, prefix, (MessageDigest) digest.clone()));
            } catch (CloneNotSupportedException ignored) { /* 不支持复制状态时仅使用流式读取。 */ }
        }
        return digest;
    }
}
