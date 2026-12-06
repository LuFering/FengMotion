package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import com.fengmotion.server.project.service.ProjectSourceLayout;

import lombok.extern.slf4j.Slf4j;

/**
 * 来源技能步骤工作流的非源码工作目录跨步持久化。
 *
 * <p><strong>为什么需要</strong>：普通 Remotion 源码快照（{@link ProjectSourceLayout}）只托管
 * {@code src/ public/ components/ scenes/ styles/ assets/} 与根目录源码/JSON，{@link ProjectNotes}
 * 只托管根目录 {@code .md}。而外部技能在多步工作流里会生成自己的原生工程目录与中间产物
 * （如 {@code mv/}、{@code evidence/}、{@code fixtures/}、{@code lib/}、{@code kit/}、{@code fonts/}、
 * {@code voice/}、{@code out/}、{@code renders/}、{@code covers/}、{@code reference-uploads/}、
 * {@code lyrics.srt}、{@code character-sheet.png} 等）。如果不在步骤工作流期间同步回项目目录，
 * 临时工作副本一关闭就会把前一步的工程骨架全部清空，导致后续步骤断链。</p>
 *
 * <p><strong>安全边界</strong>：</p>
 * <ul>
 *   <li>跳过所有隐藏条目（{@code .*}）、依赖与构建缓存（{@code node_modules/ dist/ build/ __pycache__/ venv/ target/}）、
 *       {@link ProjectSourceLayout} 托管条目、根目录 {@code .md}（由 {@link ProjectNotes} 负责）及平台状态文件；</li>
 *   <li>逐级拒绝符号链接与路径越界；单文件上限 256MB，整份同步上限 2GB / 4000 文件；</li>
 *   <li>基于 SHA-256 基线增量写回：只原子写回本轮新增或改动的文件，执行期间被外部改过的不覆盖。</li>
 * </ul>
 */
@Slf4j
public final class SkillWorkspaceFiles {
    static final long MAX_FILE_BYTES = 256L * 1024 * 1024;
    static final long MAX_TOTAL_BYTES = 2L * 1024 * 1024 * 1024;
    static final int MAX_FILES = 4000;

    private static final Set<String> IGNORED_DIRS = Set.of(
            "node_modules", "dist", "build", "__pycache__", "venv", "target");
    /**
     * 逐帧渲染的中间产物目录（如 music-mv 的 {@code render_frames --out frames}，整首约 7500 张）：
     * 整首 1080p 帧远超 2GB / 4000 个文件的同步上限，本来就无法完整跨步同步；硬塞只会挤占名额，把 {@code mv/}、{@code render.mp4}
     * 等真正的产物挤出同步清单。只影响步骤面板的隔离副本模式；自然对话直接在项目根工作，帧目录照常保留、断点续渲不受影响。
     */
    private static final Set<String> FRAME_DIRS = Set.of("frames", "draft", "_frames", "frame_cache", "tmp_frames");
    private static final Set<String> PLATFORM_STATE_FILES = Set.of(
            "project.json", "creation-state.json", "recovery.json", "render-plan.json", "package-lock.json");

    private SkillWorkspaceFiles() { }

    /** 带进副本时的文件快照：项目相对路径（/ 分隔） → SHA-256。 */
    public record Baseline(Map<String, String> hashes) {
        public Baseline {
            hashes = Map.copyOf(hashes);
        }
    }

    /** 判断项目根目录是否已存在由外部技能维护的非源码目录或产物文件。 */
    public static boolean hasManagedFiles(Path root) {
        if (root == null || !Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) return false;
        Path normRoot = root.toAbsolutePath().normalize();
        try (var topEntries = Files.list(normRoot)) {
            for (Path entry : topEntries.toList()) {
                String name = entry.getFileName().toString();
                if (shouldManageTopEntry(name, entry)) return true;
            }
        } catch (IOException ignored) {
            return false;
        }
        return false;
    }

    /** 判断工作副本里相对基线是否有新增、修改或删除的外部技能工作文件。 */
    public static boolean hasChanges(Path workspace, Baseline baseline) {
        if (workspace == null || baseline == null) return false;
        Path normWork = workspace.toAbsolutePath().normalize();
        Map<String, Path> current = new LinkedHashMap<>();
        long[] totalBytes = { 0L };
        try (var topEntries = Files.list(normWork)) {
            for (Path entry : topEntries.sorted().toList()) {
                if (current.size() >= MAX_FILES) break;
                String name = entry.getFileName().toString();
                if (!shouldManageTopEntry(name, entry)) continue;
                collectWorkspaceFiles(normWork, entry, current, totalBytes, new boolean[1]);
            }
        } catch (IOException failure) {
            return false;
        }
        if (current.size() != baseline.hashes().size()) return true;
        for (var item : current.entrySet()) {
            String before = baseline.hashes().get(item.getKey());
            if (before == null) return true;
            try {
                if (!Files.isRegularFile(item.getValue(), LinkOption.NOFOLLOW_LINKS)) continue;
                if (Files.size(item.getValue()) > MAX_FILE_BYTES) continue;
                if (!before.equals(sha256(item.getValue()))) return true;
            } catch (IOException ignored) {
                return true;
            }
        }
        return false;
    }

    /**
     * 把项目里由外部技能维护的非源码目录与文件复制到临时工作副本，返回基线哈希表。
     */
    public static Baseline copyIn(Path root, Path workspace) {
        Map<String, String> hashes = new LinkedHashMap<>();
        Path normRoot = root.toAbsolutePath().normalize();
        Path normWork = workspace.toAbsolutePath().normalize();
        long[] totalBytes = { 0L };
        try (var topEntries = Files.list(normRoot)) {
            for (Path entry : topEntries.sorted().toList()) {
                if (hashes.size() >= MAX_FILES) break;
                String name = entry.getFileName().toString();
                if (!shouldManageTopEntry(name, entry)) continue;
                copyEntryIn(normRoot, normWork, entry, hashes, totalBytes);
            }
        } catch (IOException failure) {
            log.warn("技能工作目录未能完整带进工作副本（后续步骤可能读不到前一步文件）：{}", failure.getMessage());
        }
        return new Baseline(hashes);
    }

    /**
     * 把工作副本里新增、修改或明确删除的技能工作文件增量同步回项目根目录。
     *
     * @return 写回与清理的文件数
     */
    public static int writeBack(Path workspace, Path root, Baseline baseline) {
        if (baseline == null) return 0;
        Path normWork = workspace.toAbsolutePath().normalize();
        Path normRoot = root.toAbsolutePath().normalize();
        Map<String, Path> current = new LinkedHashMap<>();
        long[] totalBytes = { 0L };
        boolean[] truncated = { false };
        try (var topEntries = Files.list(normWork)) {
            for (Path entry : topEntries.sorted().toList()) {
                if (current.size() >= MAX_FILES) { truncated[0] = true; break; }
                String name = entry.getFileName().toString();
                if (!shouldManageTopEntry(name, entry)) continue;
                collectWorkspaceFiles(normWork, entry, current, totalBytes, truncated);
            }
        } catch (IOException failure) {
            log.warn("扫描工作副本里的技能工作目录失败：{}", failure.getMessage());
            return 0;
        }
        if (truncated[0]) {
            log.warn("技能工作目录超过同步上限（{} 个文件 / {} 字节），本轮只写回已收集的改动，不做删除同步", MAX_FILES, MAX_TOTAL_BYTES);
        }

        int changed = 0;
        for (var item : current.entrySet()) {
            String rel = item.getKey();
            Path source = item.getValue();
            try {
                if (!Files.isRegularFile(source, LinkOption.NOFOLLOW_LINKS)) continue;
                long size = Files.size(source);
                if (size > MAX_FILE_BYTES) continue;
                String newHash = sha256(source);
                String beforeHash = baseline.hashes().get(rel);
                if (newHash.equals(beforeHash)) continue;

                Path target = resolveSafe(normRoot, rel);
                if (target == null) continue;
                String diskHash = Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS) ? sha256(target) : null;
                if (!Objects.equals(diskHash, beforeHash)) {
                    log.info("技能工作文件 {} 在本轮期间被外部改过，跳过覆盖", rel);
                    continue;
                }
                if (hasSymlinkAncestor(normRoot, target.getParent())) continue;
                Files.createDirectories(target.getParent());
                Path temp = Files.createTempFile(target.getParent(), ".skillws-", ".tmp");
                try {
                    Files.copy(source, temp, StandardCopyOption.REPLACE_EXISTING);
                    Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
                } finally {
                    Files.deleteIfExists(temp);
                }
                changed++;
            } catch (IOException failure) {
                log.warn("写回技能工作文件 {} 失败：{}", rel, failure.getMessage());
            }
        }

        /* 清单被上限截断时，「不在清单里」不代表 agent 删了它 —— 绝不能据此删项目根的文件（会误删 mv/index.html）。 */
        for (var prev : truncated[0] ? java.util.List.<Map.Entry<String, String>>of() : baseline.hashes().entrySet()) {
            String rel = prev.getKey();
            if (current.containsKey(rel)) continue;
            try {
                Path target = resolveSafe(normRoot, rel);
                if (target == null || !Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS)) continue;
                if (!Objects.equals(sha256(target), prev.getValue())) continue;
                Files.deleteIfExists(target);
                pruneEmptyParents(normRoot, target.getParent());
                changed++;
            } catch (IOException failure) {
                log.warn("清理已删除的技能工作文件 {} 失败：{}", rel, failure.getMessage());
            }
        }
        if (changed > 0) log.info("同步技能工作目录文件 {} 个", changed);
        return changed;
    }

    /** 判断项目顶层条目是否应由 SkillWorkspaceFiles 托管。 */
    static boolean shouldManageTopEntry(String name, Path entry) {
        if (name == null || name.isBlank() || name.startsWith(".")) return false;
        if (Files.isSymbolicLink(entry)) return false;
        if (PLATFORM_STATE_FILES.contains(name)) return false;
        if (Files.isDirectory(entry, LinkOption.NOFOLLOW_LINKS)) {
            if (IGNORED_DIRS.contains(name) || FRAME_DIRS.contains(name)) return false;
            return !ProjectSourceLayout.contains(Path.of(name));
        }
        if (!Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS)) return false;
        // 根目录 .md 交给 ProjectNotes 托管；源码 / JSON 配置交给 ProjectSourceLayout 托管。
        if (name.endsWith(".md")) return false;
        return !ProjectSourceLayout.contains(Path.of(name));
    }

    private static void copyEntryIn(Path root, Path workspace, Path entry,
                                    Map<String, String> hashes, long[] totalBytes) throws IOException {
        if (Files.isSymbolicLink(entry)) return;
        if (Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS)) {
            copySingleIn(root, workspace, entry, hashes, totalBytes);
            return;
        }
        if (!Files.isDirectory(entry, LinkOption.NOFOLLOW_LINKS)) return;
        try (var stream = Files.list(entry)) {
            for (Path child : stream.sorted(Comparator.naturalOrder()).toList()) {
                if (hashes.size() >= MAX_FILES) break;
                String childName = child.getFileName().toString();
                if (childName.startsWith(".") || Files.isSymbolicLink(child)) continue;
                if (Files.isDirectory(child, LinkOption.NOFOLLOW_LINKS)) {
                    if (IGNORED_DIRS.contains(childName) || FRAME_DIRS.contains(childName)) continue;
                    copyEntryIn(root, workspace, child, hashes, totalBytes);
                } else if (Files.isRegularFile(child, LinkOption.NOFOLLOW_LINKS)) {
                    copySingleIn(root, workspace, child, hashes, totalBytes);
                }
            }
        }
    }

    private static void copySingleIn(Path root, Path workspace, Path source,
                                     Map<String, String> hashes, long[] totalBytes) throws IOException {
        long size = Files.size(source);
        if (size > MAX_FILE_BYTES || totalBytes[0] + size > MAX_TOTAL_BYTES) return;
        String rel = root.relativize(source).toString().replace('\\', '/');
        Path target = resolveSafe(workspace, rel);
        if (target == null || hasSymlinkAncestor(workspace, target.getParent())) return;
        if (Files.exists(target, LinkOption.NOFOLLOW_LINKS)) return;
        Files.createDirectories(target.getParent());
        Files.copy(source, target);
        hashes.put(rel, sha256(source));
        totalBytes[0] += size;
    }

    private static void collectWorkspaceFiles(Path workspace, Path entry,
                                              Map<String, Path> out, long[] totalBytes, boolean[] truncated) throws IOException {
        if (Files.isSymbolicLink(entry)) return;
        if (Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS)) {
            long size = Files.size(entry);
            if (size > MAX_FILE_BYTES) return;
            if (totalBytes[0] + size > MAX_TOTAL_BYTES) { truncated[0] = true; return; }
            String rel = workspace.relativize(entry).toString().replace('\\', '/');
            out.put(rel, entry);
            totalBytes[0] += size;
            return;
        }
        if (!Files.isDirectory(entry, LinkOption.NOFOLLOW_LINKS)) return;
        try (var stream = Files.list(entry)) {
            for (Path child : stream.sorted(Comparator.naturalOrder()).toList()) {
                if (out.size() >= MAX_FILES) { truncated[0] = true; break; }
                String childName = child.getFileName().toString();
                if (childName.startsWith(".") || Files.isSymbolicLink(child)) continue;
                if (Files.isDirectory(child, LinkOption.NOFOLLOW_LINKS)) {
                    if (IGNORED_DIRS.contains(childName) || FRAME_DIRS.contains(childName)) continue;
                    collectWorkspaceFiles(workspace, child, out, totalBytes, truncated);
                } else if (Files.isRegularFile(child, LinkOption.NOFOLLOW_LINKS)) {
                    collectWorkspaceFiles(workspace, child, out, totalBytes, truncated);
                }
            }
        }
    }

    private static Path resolveSafe(Path base, String rel) {
        if (rel == null || rel.isBlank() || rel.contains("\\") || rel.indexOf('\0') >= 0) return null;
        Path path = base.resolve(rel).normalize();
        if (!path.startsWith(base) || path.equals(base)) return null;
        if (Files.isSymbolicLink(path)) return null;
        return path;
    }

    private static boolean hasSymlinkAncestor(Path base, Path dir) {
        if (dir == null || !dir.startsWith(base)) return true;
        Path cursor = base;
        for (Path part : base.relativize(dir)) {
            if (part.toString().isEmpty()) continue;
            cursor = cursor.resolve(part);
            if (Files.isSymbolicLink(cursor)) return true;
        }
        return false;
    }

    private static void pruneEmptyParents(Path root, Path dir) {
        Path cursor = dir;
        while (cursor != null && cursor.startsWith(root) && !cursor.equals(root)) {
            try (var entries = Files.list(cursor)) {
                if (entries.findAny().isPresent()) break;
                Files.deleteIfExists(cursor);
            } catch (IOException ignored) {
                break;
            }
            cursor = cursor.getParent();
        }
    }

    private static String sha256(Path file) throws IOException {
        try (InputStream in = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[65536];
            int count;
            while ((count = in.read(buffer)) != -1) digest.update(buffer, 0, count);
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
