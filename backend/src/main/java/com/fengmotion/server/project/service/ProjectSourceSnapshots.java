package com.fengmotion.server.project.service;

import com.fengmotion.server.common.ManagedPaths;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import lombok.extern.slf4j.Slf4j;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import com.fengmotion.server.common.ApiException;

/** 工程版本保存实际代码与素材副本，恢复失败时保留并还原原工作目录。 */
@Component
@Slf4j
public class ProjectSourceSnapshots {
    private static final Path DIRECTORY = Path.of(".fengmotion", "source-snapshots");
    private static final Path OBJECTS_DIR = Path.of(".fengmotion", "source-snapshots", ".objects");
    private static final Path STABLE_WORKSPACE = Path.of(".fengmotion", "agent-workspace");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String LAYOUT_MARKER = ".source-layout";
    static final int MAX_RECOVERY_BYTES = 1_048_576;
    /** 超过 1MB 的大文件（上传音视频/高清图/字体）通过独立只读对象池硬链接复用，避免每轮全字节重拷百兆媒体。 */
    static final long LARGE_MEDIA_THRESHOLD_BYTES = 1_048_576L;
    private record CachedHash(ProjectSourceFingerprint.Stamp stamp, String sha256) { }
    private static final int LARGE_HASH_CACHE_MAX = 512;
    private static final long OBJECT_GC_GRACE_MS = 60_000L;
    private static final java.util.Map<Path, CachedHash> LARGE_FILE_HASHES = java.util.Collections.synchronizedMap(
            new java.util.LinkedHashMap<Path, CachedHash>(64, 0.75f, true) {
                @Override protected boolean removeEldestEntry(java.util.Map.Entry<Path, CachedHash> eldest) {
                    return size() > LARGE_HASH_CACHE_MAX;
                }
            });

    private record Captured(String relative, String hash) { }

    public String capture(Path root) {
        return capture(root, root);
    }

    public String captureVerified(Path root, String expectedHash) {
        if (!expectedHash.equals(ProjectWorktreeService.fingerprintFresh(root))) throw sourceChanged();
        String relative = capture(root);
        try {
            // capture 已对落盘快照计算并写入 source.sha256，直接读回比对 + 末次复核工作目录，免去 3 遍冗余全盘 SHA-256
            String recorded = Files.readString(root.resolve(relative).resolve("source.sha256")).trim();
            if (!expectedHash.equals(recorded)
                    || !expectedHash.equals(ProjectWorktreeService.fingerprintFresh(root))) throw sourceChanged();
            return relative;
        } catch (IOException | RuntimeException failure) {
            discard(root, relative);
            if (failure instanceof RuntimeException runtime) throw runtime;
            throw sourceChanged();
        }
    }

    private static ApiException sourceChanged() {
        return new ApiException(HttpStatus.CONFLICT, "source_changed", "工作稿在准备快照时发生变化，请重新核对后出片");
    }

    public String capture(Path root, Path sourceRoot) {
        return captureWithHash(root, sourceRoot).relative();
    }

    private Captured captureWithHash(Path root, Path sourceRoot) {
        Path published = root.resolve(DIRECTORY).resolve(UUID.randomUUID().toString());
        Path target = published.resolveSibling(published.getFileName() + ".partial");
        Path objectStore = root.resolve(OBJECTS_DIR);
        boolean created = false;
        try {
            if (!ManagedPaths.safe(root, target) || !ManagedPaths.safe(root, objectStore)) {
                throw new IOException("快照目录不能是符号链接");
            }
            Files.createDirectories(target.getParent());
            Files.createDirectory(target);
            created = true;
            for (String name : ProjectSourceLayout.entries(sourceRoot)) {
                Path source = sourceRoot.resolve(name);
                if (Files.exists(source, LinkOption.NOFOLLOW_LINKS)) copyForSnapshot(source, target.resolve(name), objectStore);
            }
            String hash = ProjectSourceFingerprint.computeFresh(target);
            if (hash.startsWith("error:")) throw new IOException("工程指纹读取失败");
            Files.writeString(target.resolve("source.sha256"), hash);
            Files.writeString(target.resolve(LAYOUT_MARKER), "2");
            Files.move(target, published, java.nio.file.StandardCopyOption.ATOMIC_MOVE);
            return new Captured(root.relativize(published).toString().replace('\\', '/'), hash);
        } catch (IOException | RuntimeException failure) {
            if (created) discard(root, root.relativize(target).toString());
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "source_snapshot_failed",
                    "无法保存工程快照：" + failure.getMessage());
        }
    }

    public Workspace createWorkspace(Path root, String relative, String versionHash) {
        Path source = resolve(root, relative, versionHash);
        try {
            Path workspace = Files.createTempDirectory(ManagedPaths.child(root, root.resolve(".fengmotion")), "scene-edit-");
            try {
                for (String name : ProjectSourceLayout.entries(source)) {
                    Path entry = source.resolve(name);
                    if (Files.exists(entry, LinkOption.NOFOLLOW_LINKS)) copy(entry, workspace.resolve(name));
                }
                String actual = ProjectSourceFingerprint.computeFresh(workspace);
                if (!versionHash.equals(actual)) throw new IOException("隔离工作区与版本快照不一致");
                return new Workspace(workspace);
            } catch (IOException | RuntimeException failure) {
                new Workspace(workspace).close();
                throw failure;
            }
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "source_workspace_failed",
                    "无法准备元素编辑工作区：" + failure.getMessage());
        }
    }

    /**
     * 在项目下使用恒定路径（{@code .fengmotion/agent-workspace}）准备隔离工作区。
     *
     * <p>底层 Agent CLI（DSH / Claude Code / Codex）按 {@code cwd} 索引持久会话；
     * 固定工作区路径既保持原子快照写回与冲突保护，又让同一项目的多轮对话稳定复用同一原生会话。</p>
     */
    public Workspace createStableWorkspace(Path root, String relative, String versionHash) {
        Path source = resolve(root, relative, versionHash);
        Path normRoot = root.toAbsolutePath().normalize();
        Path meta = normRoot.resolve(".fengmotion");
        Path workspace = normRoot.resolve(STABLE_WORKSPACE);
        try {
            if (!ManagedPaths.safe(normRoot, workspace)) {
                throw new IOException("工作区目录不能是符号链接");
            }
            Files.createDirectories(meta);
            if (Files.exists(workspace, LinkOption.NOFOLLOW_LINKS)) {
                clearChildren(workspace);
            } else {
                Files.createDirectory(workspace);
            }
            try {
                for (String name : ProjectSourceLayout.entries(source)) {
                    Path entry = source.resolve(name);
                    if (Files.exists(entry, LinkOption.NOFOLLOW_LINKS)) copy(entry, workspace.resolve(name));
                }
                String actual = ProjectSourceFingerprint.computeFresh(workspace);
                if (!versionHash.equals(actual)) throw new IOException("隔离工作区与版本快照不一致");
                return new Workspace(workspace, true);
            } catch (IOException | RuntimeException failure) {
                new Workspace(workspace, true).close();
                throw failure;
            }
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "source_workspace_failed",
                    "无法准备持久创作工作区：" + failure.getMessage());
        }
    }

    private static void clearChildren(Path dir) throws IOException {
        if (dir == null || !Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return;
        try (var children = Files.list(dir)) {
            for (Path child : children.toList()) {
                deleteTree(child);
            }
        }
    }

    public void discard(Path root, String relative) {
        if (Files.isSymbolicLink(root.resolve(".fengmotion")) || Files.isSymbolicLink(root.resolve(DIRECTORY))) return;
        Path base = root.resolve(DIRECTORY).toAbsolutePath().normalize();
        Path reference;
        try {
            reference = Path.of(relative);
        } catch (RuntimeException invalid) {
            return;
        }
        Path snapshot = root.resolve(reference).toAbsolutePath();
        if (!ManagedPaths.safe(root, snapshot) || reference.isAbsolute() || !base.equals(snapshot.getParent()) || Files.isSymbolicLink(snapshot)
                || ".objects".equals(snapshot.getFileName().toString())) return;
        try {
            deleteTree(snapshot);
            pruneUnreferencedObjects(root);
        } catch (IOException | UncheckedIOException failure) {
            log.warn("未提交的工程快照清理失败");
        }
    }

    /**
     * 清理 `.fengmotion/source-snapshots/.objects/` 中不再被任何存活快照引用的孤立大对象。
     * POSIX 下直接按硬链接数 `unix:nlink <= 1` O(1) 判定，且跳过仍在保护窗口内的临时/新写对象，避免并发竞态。
     */
    static void pruneUnreferencedObjects(Path root) {
        if (root == null) return;
        Path objectStore = root.resolve(OBJECTS_DIR).toAbsolutePath().normalize();
        if (!ManagedPaths.safe(root, objectStore) || !Files.isDirectory(objectStore, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(objectStore)) return;
        long cutoffMs = System.currentTimeMillis() - OBJECT_GC_GRACE_MS;
        try (var stream = Files.list(objectStore)) {
            for (Path obj : stream.toList()) {
                if (!Files.isRegularFile(obj, LinkOption.NOFOLLOW_LINKS)) continue;
                String name = obj.getFileName().toString();
                if (name.matches("[.]tmp-[a-f0-9-]{36}")) {
                    try {
                        if (Files.getLastModifiedTime(obj, LinkOption.NOFOLLOW_LINKS).toMillis() < cutoffMs) {
                            obj.toFile().setWritable(true);
                            Files.deleteIfExists(obj);
                        }
                    } catch (IOException ignored) { }
                    continue;
                }
                if (!name.matches("[0-9a-f]{64}")) continue;
                try {
                    if (Files.getLastModifiedTime(obj, LinkOption.NOFOLLOW_LINKS).toMillis() >= cutoffMs) continue;
                    Object nlinkObj = Files.getAttribute(obj, "unix:nlink", LinkOption.NOFOLLOW_LINKS);
                    if (nlinkObj instanceof Number n && n.intValue() <= 1) {
                        obj.toFile().setWritable(true);
                        Files.deleteIfExists(obj);
                    }
                } catch (UnsupportedOperationException nonPosix) {
                    // 非 POSIX 文件系统（如 Windows）不支持 unix:nlink，跳过以避免误删仍被快照引用的对象
                    return;
                } catch (IOException ignored) { }
            }
        } catch (IOException ignored) { }
    }

    private static void deleteTree(Path root) throws IOException {
        if (root == null || Files.notExists(root, LinkOption.NOFOLLOW_LINKS)) return;
        try (var paths = Files.walk(root)) {
            for (Path path : paths.sorted(java.util.Comparator.reverseOrder()).toList()) {
                try {
                    Files.deleteIfExists(path);
                } catch (java.nio.file.AccessDeniedException winReadOnly) {
                    if (Files.isSymbolicLink(path)) throw winReadOnly;
                    path.toFile().setWritable(true);
                    Files.deleteIfExists(path);
                }
            }
        }
    }

    public Path resolve(Path root, String relative) {
        return resolve(root, relative, null);
    }

    public Path resolve(Path root, String relative, String versionHash) {
        Path base = root.resolve(DIRECTORY).toAbsolutePath().normalize();
        Path reference;
        try {
            if(relative==null || relative.isBlank()) throw new IllegalArgumentException();
            reference=Path.of(relative);
        } catch(IllegalArgumentException invalid) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY,"snapshot_corrupt","工程快照引用无效");
        }
        Path source = root.resolve(reference).toAbsolutePath();
        if (!ManagedPaths.safe(root, source) || reference.isAbsolute() || !base.equals(source.getParent()) || !Files.isDirectory(source, LinkOption.NOFOLLOW_LINKS)
                || source.getFileName().toString().endsWith(".partial") || ".objects".equals(source.getFileName().toString())
                || Files.isSymbolicLink(base) || Files.isSymbolicLink(source)
                || Files.isSymbolicLink(root.resolve(".fengmotion"))) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "snapshot_corrupt", "工程快照路径无效或已丢失");
        }
        try {
            Path layout = source.resolve(LAYOUT_MARKER);
            if (Files.exists(layout, LinkOption.NOFOLLOW_LINKS)
                    && (!Files.isRegularFile(layout, LinkOption.NOFOLLOW_LINKS) || Files.size(layout) != 1
                    || !"2".equals(Files.readString(layout)))) throw new IOException("不支持的源码快照范围版本");
            Path marker = source.resolve("source.sha256");
            if (!Files.isRegularFile(marker, LinkOption.NOFOLLOW_LINKS)) throw new IOException("缺少快照指纹");
            String expected;
            try (var input = Files.newInputStream(marker, LinkOption.NOFOLLOW_LINKS)) {
                byte[] content = input.readNBytes(129);
                if (content.length > 128) throw new IOException("快照指纹无效");
                expected = new String(content, StandardCharsets.UTF_8);
            }
            if (versionHash != null && !versionHash.equals(expected)) {
                throw new IOException("工程快照与该版本记录的内容不一致");
            }
            try (var files = Files.walk(source)) {
                if (files.anyMatch(Files::isSymbolicLink)) throw new IOException("工程快照不能包含符号链接");
            }
            String actual = ProjectSourceFingerprint.computeFresh(source);
            if (actual.startsWith("error:") || !expected.equals(actual)) throw new IOException("内容校验不一致");
        } catch (IOException | UncheckedIOException failure) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "snapshot_corrupt", "工程快照不可用：" + failure.getMessage());
        }
        return source;
    }

    public Recovery restore(Path root, String relative, String expectedHash) {
        return restore(root, relative, expectedHash, null);
    }

    /** 采用候选时同时核对原稿和目标，覆盖快照读取及暂存期间的外部改动。 */
    public Recovery restore(Path root, String relative, String expectedHash, String expectedSourceHash) {
        if (expectedHash == null || expectedHash.isBlank()) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "snapshot_corrupt", "工程快照与该版本记录的内容不一致");
        }
        Path source = resolve(root, relative, expectedHash);
        try {
            if (!Files.exists(source.resolve(LAYOUT_MARKER), LinkOption.NOFOLLOW_LINKS)
                    && ProjectSourceLayout.hasExtendedEntries(root, source)) {
                throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "source_snapshot_scope_unknown",
                        "旧快照未记录根目录源码的备份范围，无法安全恢复；已保留工作稿，可继续预览旧版或先备份迁移");
            }
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "snapshot_corrupt", "无法核对旧快照的恢复范围");
        }
        if (Files.isSymbolicLink(root.resolve(".fengmotion").resolve("restore-backups"))) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "snapshot_corrupt", "恢复备份目录不能是符号链接");
        }
        Recovery recovery = new Recovery(root, root.resolve(".fengmotion").resolve("restore-backups").resolve(UUID.randomUUID().toString()));
        try {
            var sourceEntries=ProjectSourceLayout.entries(root,source);
            Files.createDirectories(recovery.backup);
            // 先复制到暂存区，源快照读失败时不碰当前工程。
            Path staged = recovery.backup.resolve("staged");
            Files.createDirectories(staged);
            for (String name : sourceEntries) if (Files.exists(source.resolve(name), LinkOption.NOFOLLOW_LINKS)) copy(source.resolve(name), staged.resolve(name));
            Path original = recovery.backup.resolve("original");
            Files.createDirectory(original);
            for (String name : sourceEntries) if (Files.exists(root.resolve(name), LinkOption.NOFOLLOW_LINKS)) copy(root.resolve(name), original.resolve(name));
            String beforeHash = ProjectWorktreeService.fingerprintFresh(original);
            if ((expectedSourceHash != null && !expectedSourceHash.equals(beforeHash))
                    || !beforeHash.equals(ProjectWorktreeService.fingerprintFresh(root))
                    || !expectedHash.equals(ProjectWorktreeService.fingerprintFresh(staged))) {
                throw new ApiException(HttpStatus.CONFLICT, "source_changed", "准备恢复时工程或快照已变化，未替换工作稿");
            }
            recovery.journal = JSON.createObjectNode().put("state", "prepared").put("pid", ProcessHandle.current().pid())
                    .put("beforeHash", beforeHash).put("afterHash", expectedHash);
            ObjectNode entries = recovery.journal.putObject("entries");
            for (String name : sourceEntries) entries.putObject(name)
                    .put("before",SourceEntryFingerprint.compute(original.resolve(name)))
                    .put("after",SourceEntryFingerprint.compute(staged.resolve(name)));
            recovery.persist("prepared");
            for (String name : sourceEntries) {
                if (!SourceEntryFingerprint.compute(root.resolve(name)).equals(entries.path(name).path("before").asText())) {
                    throw new ApiException(HttpStatus.CONFLICT, "source_changed", "恢复期间发现外部修改，未继续替换工作稿");
                }
                recovery.journal.put("replacing",name);
                recovery.persist("prepared");
                Path current = root.resolve(name);
                if (Files.exists(current, LinkOption.NOFOLLOW_LINKS)) Files.move(current, recovery.backup.resolve(name));
                recovery.moved.add(name);
                if (Files.exists(staged.resolve(name), LinkOption.NOFOLLOW_LINKS)) Files.move(staged.resolve(name), current);
                recovery.installed.add(name);
            }
            if (!expectedHash.equals(ProjectWorktreeService.fingerprintFresh(root))) throw new ApiException(HttpStatus.CONFLICT,
                    "source_changed", "恢复结果与快照不一致，已尝试还原原工作稿");
            recovery.journal.remove("replacing");
            recovery.persist("applied");
            return recovery;
        } catch (IOException | RuntimeException failure) {
            try { recovery.close(); } catch (IOException rollback) { failure.addSuppressed(rollback); }
            if (failure instanceof RuntimeException runtime) throw runtime;
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "source_restore_failed",
                    "工程恢复未完成；原文件保存在 " + recovery.backup + "：" + failure.getMessage());
        }
    }

    private void copy(Path source, Path destination) throws IOException {
        if (Files.isSymbolicLink(source)) throw new IOException("工程中存在符号链接，无法创建独立快照：" + source);
        if (Files.isDirectory(source, LinkOption.NOFOLLOW_LINKS)) {
            Files.createDirectories(destination);
            try (var children = Files.list(source)) {
                for (Path child : children.toList()) copy(child, destination.resolve(child.getFileName()));
            }
        } else {
            if(!Files.isRegularFile(source,LinkOption.NOFOLLOW_LINKS)) throw new IOException("工程中存在特殊文件："+source);
            Files.copy(source, destination);
            // 独立工作副本与恢复目录需要可编辑。不要改动快照和对象池共享的只读 inode。
            if (Files.size(destination) > LARGE_MEDIA_THRESHOLD_BYTES && !Files.isWritable(destination)
                    && !destination.toFile().setWritable(true, true)) {
                throw new IOException("无法恢复大素材副本的写权限");
            }
        }
    }

    /**
     * 快照写入专用拷贝：≤1MB 的源码/配置保持独立文件拷贝；>1MB 的大媒体文件先归档到独立只读对象池
     * （绝不与原工作区共享 inode），随后硬链接进快照目录，使连续多轮百兆媒体快照达到毫秒级零额外拷盘。
     */
    private void copyForSnapshot(Path source, Path destination, Path objectStore) throws IOException {
        if (Files.isSymbolicLink(source)) throw new IOException("工程中存在符号链接，无法创建独立快照：" + source);
        if (Files.isDirectory(source, LinkOption.NOFOLLOW_LINKS)) {
            Files.createDirectories(destination);
            try (var children = Files.list(source)) {
                for (Path child : children.toList()) copyForSnapshot(child, destination.resolve(child.getFileName()), objectStore);
            }
            return;
        }
        if (!Files.isRegularFile(source, LinkOption.NOFOLLOW_LINKS)) throw new IOException("工程中存在特殊文件：" + source);
        long size = Files.size(source);
        if (size > LARGE_MEDIA_THRESHOLD_BYTES && objectStore != null && !Files.isSymbolicLink(objectStore)) {
            if (tryLinkViaObjectStore(source, destination, objectStore)) {
                return;
            }
        }
        Files.copy(source, destination);
    }

    private static boolean tryLinkViaObjectStore(Path source, Path destination, Path objectStore) {
        try {
            Path normSource = source.toAbsolutePath().normalize();
            var stamp = ProjectSourceFingerprint.Stamp.read(normSource);
            String sha256 = resolveLargeFileHash(normSource, stamp);
            if (sha256 == null) return false;
            Files.createDirectories(objectStore);
            Path obj = objectStore.resolve(sha256);
            if (!Files.isRegularFile(obj, LinkOption.NOFOLLOW_LINKS)) {
                Path tmp = objectStore.resolve(".tmp-" + UUID.randomUUID());
                try {
                    // 独立拷贝进只读对象池，确保与原工作区 inode 完全隔离
                    Files.copy(normSource, tmp);
                    tmp.toFile().setReadOnly();
                    try {
                        Files.move(tmp, obj, java.nio.file.StandardCopyOption.ATOMIC_MOVE);
                    } catch (IOException raceOrCross) {
                        if (!Files.isRegularFile(obj, LinkOption.NOFOLLOW_LINKS)) {
                            Files.move(tmp, obj, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                        } else {
                            Files.deleteIfExists(tmp);
                        }
                    }
                } catch (IOException writeErr) {
                    Files.deleteIfExists(tmp);
                    return false;
                }
            }
            Files.createLink(destination, obj);
            return true;
        } catch (UnsupportedOperationException | IOException | SecurityException fallback) {
            return false;
        }
    }

    private static String resolveLargeFileHash(Path normSource, ProjectSourceFingerprint.Stamp stamp) throws IOException {
        CachedHash cached = LARGE_FILE_HASHES.get(normSource);
        if (cached != null && stamp.changed() != null && stamp.equals(cached.stamp())) {
            return cached.sha256();
        }
        java.security.MessageDigest digest;
        try {
            digest = java.security.MessageDigest.getInstance("SHA-256");
        } catch (java.security.NoSuchAlgorithmException never) {
            return null;
        }
        byte[] buf = new byte[65536];
        try (var in = Files.newInputStream(normSource, LinkOption.NOFOLLOW_LINKS)) {
            int n;
            while ((n = in.read(buf)) > 0) digest.update(buf, 0, n);
        }
        String hex = java.util.HexFormat.of().formatHex(digest.digest());
        if (!stamp.equals(ProjectSourceFingerprint.Stamp.read(normSource))) throw new IOException("复制时素材发生变化");
        LARGE_FILE_HASHES.put(normSource, new CachedHash(stamp, hex));
        return hex;
    }

    public static final class Workspace implements AutoCloseable {
        private final Path path;
        private final boolean keepRootDir;

        private Workspace(Path path) { this(path, false); }

        private Workspace(Path path, boolean keepRootDir) {
            this.path = path;
            this.keepRootDir = keepRootDir;
        }

        public Path path() { return path; }

        @Override public void close() {
            try {
                ManagedPaths.child(path.getParent().getParent(), path);
                if (keepRootDir) clearChildren(path);
                else deleteTree(path);
            } catch (IOException | UncheckedIOException failure) {
                log.warn("元素编辑临时工作区清理失败");
            }
        }
    }

    /** 数据库提交失败则把本次恢复内容移到旁边，再原样放回动手前的工程。 */
    public static final class Recovery implements AutoCloseable {
        private final Path root;
        private final Path backup;
        private final List<String> moved = new ArrayList<>();
        private final java.util.Set<String> installed = new java.util.HashSet<>();
        private boolean committed;
        private ObjectNode journal;

        private Recovery(Path root, Path backup) { this.root = root; this.backup = backup; }
        private void persist(String state) throws IOException {
            if (journal == null) return;
            journal.put("state", state);
            Path temporary = backup.resolve("recovery.json.tmp");
            byte[] content = journal.toString().getBytes(StandardCharsets.UTF_8);
            if (content.length > MAX_RECOVERY_BYTES) throw new IOException("恢复日志超出容量，未继续替换源码");
            Files.write(temporary, content);
            Files.move(temporary, backup.resolve("recovery.json"), java.nio.file.StandardCopyOption.ATOMIC_MOVE,
                    java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        }

        public void commit() {
            committed = true;
            try { persist("committed"); }
            catch (IOException failure) { log.error("工程已提交，但恢复日志未收尾：{}", backup, failure); }
        }

        public void retainPending() { committed=true; }

        public void commitAndDiscardBackup() {
            commit();
            try { deleteTree(backup); }
            catch (IOException | UncheckedIOException failure) { log.warn("工作稿已应用，但备份清理失败：{}", backup, failure); }
        }

        @Override public void close() throws IOException {
            if (committed) return;
            IOException failure = null;
            for (String name : moved.reversed()) {
                try {
                    Path current = root.resolve(name);
                    if (journal != null && Files.exists(current, LinkOption.NOFOLLOW_LINKS)
                            && !SourceEntryFingerprint.compute(current).equals(journal.path("entries").path(name).path("after").asText())) {
                        throw new IOException("回滚前源码已被外部修改，保留现场：" + name);
                    }
                    if (journal != null && installed.contains(name) && !Files.exists(current, LinkOption.NOFOLLOW_LINKS)
                            && !"missing".equals(journal.path("entries").path(name).path("after").asText())) {
                        throw new IOException("回滚前源码已被外部删除，保留现场：" + name);
                    }
                    if (Files.exists(current, LinkOption.NOFOLLOW_LINKS)) Files.move(current, backup.resolve("uncommitted-" + name));
                    if (Files.exists(backup.resolve(name), LinkOption.NOFOLLOW_LINKS)) Files.move(backup.resolve(name), current);
                } catch (IOException problem) {
                    if (failure == null) failure = problem; else failure.addSuppressed(problem);
                }
            }
            if (failure != null) throw failure;
            persist("rolled_back");
        }
    }
}
