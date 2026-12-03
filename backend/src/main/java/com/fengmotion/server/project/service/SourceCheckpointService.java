package com.fengmotion.server.project.service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.store.ProjectRepository;

import lombok.extern.slf4j.Slf4j;

/**
 * 轮次级源码 Checkpoint、真实文件 Diff 与一键回退服务（对齐 T3 Code 的 Turn Checkpoint/Diff/Revert 模型）。
 *
 * <p>依赖 {@link ProjectSourceSnapshots} 已有的受管快照与只读大媒体对象池：
 * 仅在某轮确实改动了工程文件时保留该轮开工前的基线快照（每项目最多保留 {@value #MAX_CHECKPOINTS} 轮，
 * 超出自动淘汰并触发 {@code .objects/} 孤立对象 GC），避免重复拷贝百兆媒体。</p>
 */
@Service
@Slf4j
public class SourceCheckpointService {
    private static final Path MANIFEST_REL = Path.of(".fengmotion", "source-snapshots", "checkpoints.json");
    static final int MAX_CHECKPOINTS = 10;
    private static final long MAX_TEXT_DIFF_BYTES = 128 * 1024;
    private static final int MAX_PATCH_LINES = 160;
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ConcurrentHashMap<Path, Object> LOCKS = new ConcurrentHashMap<>();

    private final ProjectRepository projects;
    private final ProjectOperationLock operations;
    private final ProjectSourceSnapshots snapshots;

    public SourceCheckpointService(ProjectRepository projects, ProjectOperationLock operations,
                                   ProjectSourceSnapshots snapshots) {
        this.projects = projects;
        this.operations = operations;
        this.snapshots = snapshots;
    }

    public record FileChange(String path, String status, int addedLines, int deletedLines) { }

    public record CheckpointRecord(
            String id,
            String sessionId,
            String requestId,
            String prompt,
            String createdAt,
            String beforeSnapshot,
            String beforeHash,
            String afterHash,
            List<FileChange> files) { }

    public record FileDiff(String path, String status, int addedLines, int deletedLines, boolean binary, String patch) { }

    public record DiffResponse(String checkpointId, String prompt, String createdAt, List<FileDiff> files) { }

    public record RevertResponse(String checkpointId, String restoredHash, String restoredAt, String safetyCheckpointId) { }

    /**
     * 记录一轮真实改动后的基线检查点，并固定该基线快照免于在会话关闭时立即丢弃。
     *
     * @return 若实际发生改动并成功记录则返回新检查点 ID，否则返回 {@code null}
     */
    public static String recordCheckpoint(
            ProjectSourceSnapshots snapshots,
            Path projectRoot,
            String sessionId,
            String requestId,
            String prompt,
            String beforeSnapshot,
            String beforeHash,
            String afterHash) {
        if (projectRoot == null || beforeSnapshot == null || beforeSnapshot.isBlank()
                || beforeHash == null || afterHash == null || beforeHash.equals(afterHash)) {
            return null;
        }
        Path normRoot = projectRoot.toAbsolutePath().normalize();
        synchronized (lockFor(normRoot)) {
            try {
                Path snapshotDir = normRoot.resolve(beforeSnapshot).toAbsolutePath().normalize();
                if (!Files.isDirectory(snapshotDir, LinkOption.NOFOLLOW_LINKS)) return null;
                List<FileChange> files = summarizeChanges(snapshotDir, normRoot);
                if (files.isEmpty()) return null;

                List<CheckpointRecord> existing = new ArrayList<>(readManifest(normRoot));
                String id = "cp-" + UUID.randomUUID().toString().substring(0, 12);
                String summaryPrompt = prompt == null ? "" : prompt.strip();
                if (summaryPrompt.length() > 240) summaryPrompt = summaryPrompt.substring(0, 240) + "…";
                existing.add(0, new CheckpointRecord(
                        id,
                        sessionId,
                        requestId,
                        summaryPrompt,
                        Instant.now().toString(),
                        beforeSnapshot,
                        beforeHash,
                        afterHash,
                        files));

                // 保留最近 MAX_CHECKPOINTS 轮，超出部分按序淘汰并释放基线快照与孤立大对象
                List<CheckpointRecord> evicted = new ArrayList<>();
                while (existing.size() > MAX_CHECKPOINTS) {
                    evicted.add(existing.remove(existing.size() - 1));
                }
                writeManifest(normRoot, existing);
                for (CheckpointRecord old : evicted) {
                    if (snapshots != null && old.beforeSnapshot() != null) {
                        snapshots.discard(normRoot, old.beforeSnapshot());
                    }
                }
                return id;
            } catch (IOException | RuntimeException failure) {
                log.warn("记录轮次检查点失败（非致命）：{}", failure.getMessage());
                return null;
            }
        }
    }

    public List<CheckpointRecord> list(String projectId) {
        try (var activity = operations.participate(projectId)) {
            Path root = projectRoot(projectId);
            synchronized (lockFor(root)) {
                return readManifest(root).stream()
                        .filter(cp -> cp.beforeSnapshot() != null
                                && Files.isDirectory(root.resolve(cp.beforeSnapshot()), LinkOption.NOFOLLOW_LINKS))
                        .toList();
            }
        }
    }

    public DiffResponse diff(String projectId, String checkpointId) {
        try (var activity = operations.participate(projectId)) {
            Path root = projectRoot(projectId);
            CheckpointRecord target = findCheckpoint(root, checkpointId);
            Path beforeDir = snapshots.resolve(root, target.beforeSnapshot(), target.beforeHash());
            List<FileDiff> diffs = computeDetailedDiffs(beforeDir, root);
            return new DiffResponse(target.id(), target.prompt(), target.createdAt(), diffs);
        }
    }

    public RevertResponse revert(String projectId, String checkpointId) {
        operations.acquire(projectId);
        try {
            Path root = projectRoot(projectId);
            CheckpointRecord target = findCheckpoint(root, checkpointId);
            String currentHash = ProjectWorktreeService.fingerprint(root);
            // 先为当前工作区拍一份防误操作检查点，让「回退」本身也可撤销
            String safetyId = null;
            String safetySnapshot = null;
            if (!currentHash.equals(target.beforeHash())) {
                safetySnapshot = snapshots.captureVerified(root, currentHash);
            }
            try (var guard = SourceWriteGuard.acquire(root);
                 var recovery = snapshots.restore(root, target.beforeSnapshot(), target.beforeHash())) {
                recovery.commitAndDiscardBackup();
            } catch (IOException failure) {
                if (safetySnapshot != null) snapshots.discard(root, safetySnapshot);
                throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "checkpoint_revert_failed",
                        "无法回退到该检查点：" + failure.getMessage());
            }
            if (safetySnapshot != null) {
                safetyId = recordCheckpoint(snapshots, root, target.sessionId(), null,
                        "回退前自动备份（回退至 " + target.id() + "）",
                        safetySnapshot, currentHash, target.beforeHash());
                if (safetyId == null) snapshots.discard(root, safetySnapshot);
            }
            return new RevertResponse(target.id(), target.beforeHash(), Instant.now().toString(), safetyId);
        } finally {
            operations.release(projectId);
        }
    }

    private CheckpointRecord findCheckpoint(Path root, String checkpointId) {
        if (checkpointId == null || checkpointId.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "检查点标识不能为空");
        }
        synchronized (lockFor(root)) {
            return readManifest(root).stream()
                    .filter(cp -> checkpointId.equals(cp.id()))
                    .findFirst()
                    .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "检查点不存在或已过期清理"));
        }
    }

    private Path projectRoot(String projectId) {
        Project project = projects.findById(projectId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
        if (project.rootPath() == null || project.rootPath().isBlank()) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "project_root_missing", "项目缺少源码目录");
        }
        Path root = Path.of(project.rootPath()).toAbsolutePath().normalize();
        if (!Files.isDirectory(root)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目目录不存在");
        }
        return root;
    }

    private static Object lockFor(Path root) {
        return LOCKS.computeIfAbsent(root.toAbsolutePath().normalize(), ignored -> new Object());
    }

    private static List<CheckpointRecord> readManifest(Path root) {
        Path file = root.resolve(MANIFEST_REL);
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return List.of();
        try {
            if (Files.size(file) > 2 * 1024 * 1024) return List.of();
            return JSON.readValue(Files.readString(file), new TypeReference<List<CheckpointRecord>>() { });
        } catch (IOException | RuntimeException failure) {
            return List.of();
        }
    }

    private static void writeManifest(Path root, List<CheckpointRecord> records) throws IOException {
        Path file = root.resolve(MANIFEST_REL);
        Files.createDirectories(file.getParent());
        Path tmp = Files.createTempFile(file.getParent(), ".checkpoints-", ".tmp");
        try {
            Files.writeString(tmp, JSON.writerWithDefaultPrettyPrinter().writeValueAsString(records));
            Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    private static Map<String, Path> collectManagedFiles(Path dir) throws IOException {
        Map<String, Path> files = new LinkedHashMap<>();
        for (String entryName : ProjectSourceLayout.entries(dir)) {
            Path entry = dir.resolve(entryName);
            if (!Files.exists(entry, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(entry)) continue;
            if (Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS)) {
                files.put(entryName, entry);
            } else if (Files.isDirectory(entry, LinkOption.NOFOLLOW_LINKS)) {
                try (var stream = Files.walk(entry)) {
                    for (Path p : stream.filter(f -> Files.isRegularFile(f, LinkOption.NOFOLLOW_LINKS)).sorted().toList()) {
                        String rel = dir.relativize(p).toString().replace('\\', '/');
                        files.put(rel, p);
                    }
                }
            }
        }
        return files;
    }

    private static List<FileChange> summarizeChanges(Path beforeDir, Path afterDir) throws IOException {
        Map<String, Path> before = collectManagedFiles(beforeDir);
        Map<String, Path> after = collectManagedFiles(afterDir);
        Set<String> allPaths = new TreeSet<>();
        allPaths.addAll(before.keySet());
        allPaths.addAll(after.keySet());

        List<FileChange> changes = new ArrayList<>();
        for (String rel : allPaths) {
            Path a = before.get(rel);
            Path b = after.get(rel);
            if (a == null && b != null) {
                int added = countTextLines(b);
                changes.add(new FileChange(rel, "added", added, 0));
            } else if (a != null && b == null) {
                int deleted = countTextLines(a);
                changes.add(new FileChange(rel, "deleted", 0, deleted));
            } else if (a != null && b != null && !sameContent(a, b)) {
                int[] counts = countLineDelta(a, b);
                changes.add(new FileChange(rel, "modified", counts[0], counts[1]));
            }
        }
        changes.sort(Comparator.comparing(FileChange::path));
        return changes;
    }

    private static List<FileDiff> computeDetailedDiffs(Path beforeDir, Path afterDir) {
        try {
            Map<String, Path> before = collectManagedFiles(beforeDir);
            Map<String, Path> after = collectManagedFiles(afterDir);
            Set<String> allPaths = new TreeSet<>();
            allPaths.addAll(before.keySet());
            allPaths.addAll(after.keySet());

            List<FileDiff> out = new ArrayList<>();
            for (String rel : allPaths) {
                Path a = before.get(rel);
                Path b = after.get(rel);
                if (a != null && b != null && sameContent(a, b)) continue;
                String status = a == null ? "added" : b == null ? "deleted" : "modified";
                if (!isSmallText(a) || !isSmallText(b)) {
                    out.add(new FileDiff(rel, status, 0, 0, true, ""));
                    continue;
                }
                List<String> oldLines = a == null ? List.of() : readLines(a);
                List<String> newLines = b == null ? List.of() : readLines(b);
                PatchResult patch = buildUnifiedPatch(oldLines, newLines);
                out.add(new FileDiff(rel, status, patch.added(), patch.deleted(), false, patch.patch()));
            }
            return out;
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "checkpoint_diff_failed",
                    "读取改动对比失败：" + failure.getMessage());
        }
    }

    private static boolean sameContent(Path a, Path b) throws IOException {
        if (Files.size(a) != Files.size(b)) return false;
        return Files.mismatch(a, b) == -1L;
    }

    private static boolean isSmallText(Path p) throws IOException {
        if (p == null) return true;
        long size = Files.size(p);
        if (size > MAX_TEXT_DIFF_BYTES) return false;
        byte[] sample = Files.readAllBytes(p);
        int check = Math.min(sample.length, 4096);
        for (int i = 0; i < check; i++) {
            if (sample[i] == 0) return false;
        }
        return true;
    }

    private static List<String> readLines(Path p) throws IOException {
        String content = Files.readString(p, StandardCharsets.UTF_8);
        if (content.isEmpty()) return List.of();
        return Arrays.asList(content.split("\\R", -1));
    }

    private static int countTextLines(Path p) throws IOException {
        if (!isSmallText(p)) return 0;
        return readLines(p).size();
    }

    private static int[] countLineDelta(Path a, Path b) throws IOException {
        if (!isSmallText(a) || !isSmallText(b)) return new int[]{0, 0};
        PatchResult res = buildUnifiedPatch(readLines(a), readLines(b));
        return new int[]{res.added(), res.deleted()};
    }

    private record PatchResult(int added, int deleted, String patch) { }

    /** 轻量前后缀裁剪 + LCS 行级 diff（单文件限幅防大文件退化）。 */
    private static PatchResult buildUnifiedPatch(List<String> oldLines, List<String> newLines) {
        int start = 0;
        int oldEnd = oldLines.size();
        int newEnd = newLines.size();
        while (start < oldEnd && start < newEnd && oldLines.get(start).equals(newLines.get(start))) start++;
        while (oldEnd > start && newEnd > start && oldLines.get(oldEnd - 1).equals(newLines.get(newEnd - 1))) {
            oldEnd--;
            newEnd--;
        }
        int m = oldEnd - start;
        int n = newEnd - start;
        StringBuilder sb = new StringBuilder();
        int added = 0;
        int deleted = 0;
        int emitted = 0;

        int ctxStart = Math.max(0, start - 2);
        if (m > 0 || n > 0) {
            sb.append("@@ -").append(ctxStart + 1).append(',').append(Math.min(oldLines.size(), oldEnd + 2) - ctxStart)
                    .append(" +").append(ctxStart + 1).append(',').append(Math.min(newLines.size(), newEnd + 2) - ctxStart)
                    .append(" @@\n");
            for (int i = ctxStart; i < start && emitted < MAX_PATCH_LINES; i++, emitted++) {
                sb.append(' ').append(oldLines.get(i)).append('\n');
            }
        }

        if (m * n <= 200_000) {
            int[][] dp = new int[m + 1][n + 1];
            for (int i = m - 1; i >= 0; i--) {
                for (int j = n - 1; j >= 0; j--) {
                    if (oldLines.get(start + i).equals(newLines.get(start + j))) {
                        dp[i][j] = dp[i + 1][j + 1] + 1;
                    } else {
                        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
                    }
                }
            }
            int i = 0, j = 0;
            while (i < m || j < n) {
                if (i < m && j < n && oldLines.get(start + i).equals(newLines.get(start + j))) {
                    if (emitted < MAX_PATCH_LINES) { sb.append(' ').append(oldLines.get(start + i)).append('\n'); emitted++; }
                    i++; j++;
                } else if (j < n && (i == m || dp[i][j + 1] >= dp[i + 1][j])) {
                    added++;
                    if (emitted < MAX_PATCH_LINES) { sb.append('+').append(newLines.get(start + j)).append('\n'); emitted++; }
                    j++;
                } else {
                    deleted++;
                    if (emitted < MAX_PATCH_LINES) { sb.append('-').append(oldLines.get(start + i)).append('\n'); emitted++; }
                    i++;
                }
            }
        } else {
            deleted = m;
            added = n;
            for (int i = start; i < oldEnd && emitted < MAX_PATCH_LINES; i++, emitted++) {
                sb.append('-').append(oldLines.get(i)).append('\n');
            }
            for (int j = start; j < newEnd && emitted < MAX_PATCH_LINES; j++, emitted++) {
                sb.append('+').append(newLines.get(j)).append('\n');
            }
        }

        int ctxEnd = Math.min(oldLines.size(), oldEnd + 2);
        for (int i = oldEnd; i < ctxEnd && emitted < MAX_PATCH_LINES; i++, emitted++) {
            sb.append(' ').append(oldLines.get(i)).append('\n');
        }
        if (emitted >= MAX_PATCH_LINES) {
            sb.append("…（差异较长，仅展示前 ").append(MAX_PATCH_LINES).append(" 行）\n");
        }
        return new PatchResult(added, deleted, sb.toString());
    }
}
