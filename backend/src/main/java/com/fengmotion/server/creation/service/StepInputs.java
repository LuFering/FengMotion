package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import com.fengmotion.server.creation.skillworkflow.domain.SkillStepArtifact;
import com.fengmotion.server.creation.skillworkflow.service.SkillStepProgressReport;
import com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService;

/**
 * 把已确认的前置步骤产物带进本轮工作副本。
 *
 * <p>受控产物在项目的 {@code .fengmotion/skill-workflow-artifacts/} 下，源码副本不会带它们；
 * 如果不带进来，Agent 只能看到一串项目路径，实际读不到上一步的草图、样片或说明。
 * 这里<b>先按登记 hash 核对</b>每个前置产物，再用有界复制放到副本的
 * {@code .fengmotion/step-inputs/<原相对路径>}，返回「副本内路径 ← 原登记路径」的映射写进指令。
 * 只读复制，不改原归档；缺文件 / 内容变了都不复制，由调用方按前置冲突处理。</p>
 */
public final class StepInputs {
    static final String DIR = ".fengmotion/step-inputs";
    private static final long MAX_TOTAL = 256L * 1024 * 1024;
    private static final int MAX_FILES = 60;

    private StepInputs() { }

    /** 一个已复制进副本的入口。 */
    public record Entry(String original, String copy) { }

    /**
     * 本轮副本里实际可读的入口 + 读不到或已变化的原登记产物。
     *
     * @param entries 已复制进副本的映射
     * @param missing 读不到的原登记路径
     * @param changed 内容与登记 hash 不一致的原登记路径（被用户改过）
     */
    public record Result(List<Entry> entries, List<String> missing, List<String> changed) {
        public Result {
            entries = List.copyOf(entries);
            missing = List.copyOf(missing);
            changed = List.copyOf(changed);
        }

        public boolean conflicted() { return !missing.isEmpty() || !changed.isEmpty(); }
    }

    public static Result prepare(Path projectRoot, Path workspace, SkillWorkflowService.StepContext step) {
        return prepare(projectRoot, workspace, step.confirmedArtifacts(), step.confirmedArtifactRecords());
    }

    /**
     * @param expected  前置产物在台账里登记的「路径 + hash」；为空时退化为只按路径复制（旧调用/测试）
     * @param confirmed 兼容旧签名的路径清单（没有登记 hash 时使用）
     */
    public static Result prepare(Path projectRoot, Path workspace, List<String> confirmed, List<SkillStepArtifact> expected) {
        List<Entry> entries = new ArrayList<>();
        List<String> missing = new ArrayList<>();
        List<String> changed = new ArrayList<>();
        List<String> paths = new ArrayList<>();
        if (expected != null && !expected.isEmpty()) {
            for (var artifact : expected) paths.add(artifact.path());
        } else if (confirmed != null) {
            paths.addAll(confirmed);
        }
        if (paths.isEmpty()) return new Result(entries, missing, changed);
        Path root = projectRoot.toAbsolutePath().normalize();
        long total = 0;
        for (int i = 0; i < paths.size(); i++) {
            String original = paths.get(i);
            if (entries.size() >= MAX_FILES) { missing.add(original); continue; }
            var measured = SkillStepProgressReport.measure(root, original);
            if (measured == null) { missing.add(original); continue; }
            // 与台账登记核对：登记过的（有 hash）必须一致，用户改过就不带进去。
            if (expected != null && i < expected.size()) {
                var registered = expected.get(i);
                if (!registered.sha256().equals(measured.sha256()) || registered.sizeBytes() != measured.sizeBytes()) {
                    changed.add(original);
                    continue;
                }
            }
            // 超限判断必须在本文件加入之前：不能先算进去再超界。
            if (total + measured.sizeBytes() > MAX_TOTAL) { missing.add(original); continue; }
            String copy = DIR + "/" + original;
            Path target = workspace.resolve(copy).normalize();
            if (!target.startsWith(workspace.resolve(DIR))) { missing.add(original); continue; }
            try {
                Path parent = target.getParent();
                Path cursor = workspace;
                for (Path segment : workspace.relativize(parent)) {
                    cursor = cursor.resolve(segment);
                    if (Files.isSymbolicLink(cursor)) throw new IOException("unsafe");
                }
                Files.createDirectories(parent);
                Files.copy(root.resolve(original), target, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                if (!Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS)) { missing.add(original); continue; }
                entries.add(new Entry(original, copy));
                total += measured.sizeBytes();
            } catch (IOException | RuntimeException failure) {
                missing.add(original);
            }
        }
        return new Result(entries, missing, changed);
    }
}
