package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

import lombok.extern.slf4j.Slf4j;

/**
 * 项目根目录的 Markdown 笔记跨轮保留。
 *
 * <p><strong>为什么需要</strong>：Agent 在临时工作副本里干活，副本关闭时只有源码条目（src/、public/、根目录
 * ts/json）写回项目。它写下的 {@code decisions.md}、技能要求的 {@code 需求确认.md}、{@code 调研笔记.md}
 * 都随副本删掉了 —— 下一轮「读需求确认继续做」读到的是空，技能流程在第二轮就断了。</p>
 *
 * <p><strong>做法</strong>：开工前把项目根目录的 .md 带进副本并记下内容哈希；结束后把新建或改过的写回项目根。
 * 笔记不进源码指纹、不进版本快照（它们是创作过程的记录，不是成片的一部分）。</p>
 *
 * <p><strong>不写回</strong>：用户原文与纠正（只由后端写）、项目指引、后端生成的资源清单与检索日志 ——
 * 这些文件 Agent 只读。文件名只认根目录下普通的 .md，单个不超过 1MB，一轮最多写回 40 个。
 * 开工后项目里同名笔记被别处改过（内容已不等于带进副本时的样子）就不覆盖，记日志。</p>
 */
@Slf4j
public final class ProjectNotes {

    /** Agent 只读、不写回的文件。 */
    static final Set<String> PROTECTED = Set.of("prompt.original.md", "corrections.md", "AGENTS.md", "CLAUDE.md",
            "skill-guide.md", "resources-in-use.md", "environment-in-use.md", "retrieval-log.md");
    static final long MAX_BYTES = 1_048_576;
    static final int MAX_FILES = 40;
    /** 根目录普通文件名：不以点开头、不含路径分隔符、以 .md 结尾（允许中文）。 */
    private static final Pattern NAME = Pattern.compile("[^./\\\\][^/\\\\]{0,118}\\.md");

    private ProjectNotes() { }

    /** 带进副本时的快照：文件名 → 内容哈希（项目里原本没有的为 null）。 */
    public record Baseline(Map<String, String> hashes) {
        public Baseline {
            hashes = Map.copyOf(hashes);
        }
    }

    /**
     * 把项目根目录的 .md 笔记复制进副本（副本里已有同名文件的不覆盖：那是开副本时已经拷好的上下文）。
     *
     * @return 项目里各笔记此刻的内容哈希
     */
    public static Baseline copyIn(Path root, Path workspace) {
        Map<String, String> hashes = new LinkedHashMap<>();
        try (var files = Files.list(root)) {
            for (Path file : files.sorted().toList()) {
                String name = file.getFileName().toString();
                if (!NAME.matcher(name).matches() || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) continue;
                if (Files.size(file) > MAX_BYTES) continue;
                byte[] bytes = Files.readAllBytes(file);
                hashes.put(name, sha256(bytes));
                Path target = workspace.resolve(name);
                if (!Files.exists(target, LinkOption.NOFOLLOW_LINKS)) Files.write(target, bytes);
            }
        } catch (IOException failure) {
            log.warn("项目笔记未能带进工作副本（本轮可能读不到上一轮的笔记）：{}", failure.getMessage());
        }
        return new Baseline(hashes);
    }

    /**
     * 把副本里新建或改过的笔记写回项目根。
     *
     * @return 写回的文件数
     */
    public static int writeBack(Path workspace, Path root, Baseline baseline) {
        int written = 0;
        try (var files = Files.list(workspace)) {
            for (Path file : files.sorted().toList()) {
                if (written >= MAX_FILES) break;
                String name = file.getFileName().toString();
                if (PROTECTED.contains(name) || !NAME.matcher(name).matches()) continue;
                if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > MAX_BYTES) continue;
                byte[] bytes = Files.readAllBytes(file);
                String hash = sha256(bytes);
                String before = baseline.hashes().get(name);
                if (hash.equals(before)) continue;
                Path target = root.resolve(name).normalize();
                if (!target.getParent().equals(root.normalize()) || Files.isSymbolicLink(target)) continue;
                String current = Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS) ? sha256(Files.readAllBytes(target)) : null;
                if (!java.util.Objects.equals(current, before)) {
                    log.info("笔记 {} 在本轮期间被别处改过，不覆盖", name);
                    continue;
                }
                Path temp = root.resolve("." + name + ".tmp");
                Files.write(temp, bytes);
                Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
                written++;
            }
        } catch (IOException failure) {
            log.warn("项目笔记写回失败（下一轮可能读不到本轮的笔记）：{}", failure.getMessage());
        }
        if (written > 0) log.info("写回项目笔记 {} 个", written);
        return written;
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** 测试用：按 UTF-8 文本取哈希。 */
    static String sha256(String text) {
        return sha256(text.getBytes(StandardCharsets.UTF_8));
    }
}
