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
    private static final long MAX_TOTAL = 512L * 1024 * 1024;
    private static final int MAX_FILES = 200;

    private StepInputs() { }

    /** 一个已复制进副本的入口。 */
    public record Entry(String original, String copy) { }

    /**
     * 本轮副本里实际可读的入口 + 读不到或已变化的原登记产物 + 完好但超出复制预算的较早步骤产物。
     *
     * @param entries 已复制进副本的映射
     * @param missing 读不到的原登记路径（真实缺失，应触发前置冲突）
     * @param changed 内容与登记 hash 不一致的原登记路径（被用户改过，应触发前置冲突）
     * @param omitted 文件完好且 hash 一致，但超出本轮副本数量/体积预算而省略复制的较早步骤产物（不触发 409 死锁）
     */
    public record Result(List<Entry> entries, List<String> missing, List<String> changed, List<String> omitted) {
        public Result(List<Entry> entries, List<String> missing, List<String> changed) {
            this(entries, missing, changed, List.of());
        }

        public Result {
            entries = List.copyOf(entries);
            missing = List.copyOf(missing);
            changed = List.copyOf(changed);
            omitted = omitted == null ? List.of() : List.copyOf(omitted);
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
        List<String> omitted = new ArrayList<>();
        List<String> paths = new ArrayList<>();
        if (expected != null && !expected.isEmpty()) {
            for (var artifact : expected) paths.add(artifact.path());
        } else if (confirmed != null) {
            paths.addAll(confirmed);
        }
        if (paths.isEmpty()) return new Result(entries, missing, changed, omitted);
        Path root = projectRoot.toAbsolutePath().normalize();

        // 1. 先全量校验每个前置产物是否真实存在且内容与登记 hash 一致，区分「真实丢失/篡改」与「超预算省略」。
        record Verified(String original, SkillStepArtifact measured) { }
        List<Verified> verified = new ArrayList<>();
        for (int i = 0; i < paths.size(); i++) {
            String original = paths.get(i);
            var measured = SkillStepProgressReport.measure(root, original);
            if (measured == null) { missing.add(original); continue; }
            if (expected != null && i < expected.size()) {
                var registered = expected.get(i);
                if (!registered.sha256().equals(measured.sha256()) || registered.sizeBytes() != measured.sizeBytes()) {
                    changed.add(original);
                    continue;
                }
            }
            verified.add(new Verified(original, measured));
        }
        if (!missing.isEmpty() || !changed.isEmpty()) {
            return new Result(entries, missing, changed, omitted);
        }

        // 2. 从最近步骤向前优先复制，超出数量或总大小预算的较早产物记入 omitted，绝不伪造 missing 造成 409 死锁。
        long total = 0;
        List<Entry> reversedEntries = new ArrayList<>();
        for (int i = verified.size() - 1; i >= 0; i--) {
            Verified item = verified.get(i);
            String original = item.original();
            if (reversedEntries.size() >= MAX_FILES || total + item.measured().sizeBytes() > MAX_TOTAL) {
                omitted.add(original);
                continue;
            }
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
                reversedEntries.add(new Entry(original, copy));
                total += item.measured().sizeBytes();
            } catch (IOException | RuntimeException failure) {
                missing.add(original);
            }
        }
        for (int i = reversedEntries.size() - 1; i >= 0; i--) entries.add(reversedEntries.get(i));
        java.util.Collections.reverse(omitted);
        return new Result(entries, missing, changed, omitted);
    }
}
