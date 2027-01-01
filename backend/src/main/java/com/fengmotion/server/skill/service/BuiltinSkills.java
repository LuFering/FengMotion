package com.fengmotion.server.skill.service;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.stereotype.Component;

import lombok.extern.slf4j.Slf4j;

/**
 * 随应用分发的内置工作流技能：目前仅保留「内置通用工作流」（{@code workflow v0.1.2} / {@code fm-prompt-first}）。
 *
 * <p>原文在 jar 的 {@code builtin-skills/<目录>/} 下（源码 {@code src/main/builtin-skills/}，不做 Maven 过滤），
 * 每个含 {@code SKILL.md} 的一级目录是一个技能。启动时整份读进内存，
 * 之后列清单、复制进工作副本都不再碰 classpath —— 打包态与开发态行为一致。</p>
 *
 * <p>内置技能与用户导入的技能走同一套清单 / 启用开关 / 只读副本机制，只是来源不同：
 * 技能 id 用固定的伪包 id {@link #PACKAGE_ID}（形状与导入包的 uuid 相同，前端与校验无需区分），
 * 永远不会与导入包的随机 uuid 冲突；用户导入同名技能时两者并存，靠 {@code builtin} 标记区分。</p>
 */
@Slf4j
@Component
public class BuiltinSkills {

    /** 内置技能的伪包 id（uuid 形状；第 13 位 4、第 17 位 8，与随机 uuid v4 同构但取值固定）。 */
    public static final String PACKAGE_ID = "00000000-0000-4000-8000-00000000b17e";
    /** 未选用外部或垂类技能时默认启用的内置 Prompt-first 导演工作流目录名。 */
    public static final String DEFAULT_WORKFLOW_DIR = "fm-prompt-first";
    /** 清单里的来源。 */
    public static final String SOURCE = "fengmotion/builtin";
    static final String ROOT = "builtin-skills/";
    private static final long MAX_FILE_BYTES = 512 * 1024;

    /**
     * 一个内置技能。
     *
     * @param dir         目录名（如 fm-prompt-first）
     * @param name        frontmatter 的 name
     * @param description frontmatter 的 description
     * @param files       目录内文件（相对目录的路径 → 内容）
     */
    public record Entry(String dir, String name, String description, Map<String, byte[]> files) {
        public Entry {
            files = Map.copyOf(files);
        }

        /** SKILL.md 的包内路径。 */
        public String skillPath() {
            return dir + "/SKILL.md";
        }
    }

    private final List<Entry> entries;

    public BuiltinSkills() {
        this(scanClasspath());
    }

    BuiltinSkills(List<Entry> entries) {
        this.entries = List.copyOf(entries);
    }

    /** 没有内置技能（单测 / 旧装配）。 */
    public static BuiltinSkills none() {
        return new BuiltinSkills(List.of());
    }

    /** 按目录名排序的内置技能。 */
    public List<Entry> entries() {
        return entries;
    }

    /** 按目录名找。 */
    public java.util.Optional<Entry> find(String dir) {
        return entries.stream().filter(e -> e.dir().equals(dir)).findFirst();
    }

    /**
     * 把一个内置技能的全部文件写到 dest 目录（只读）。
     *
     * @param dir  目录名
     * @param dest 目标目录（调用方已校验在工作副本的技能目录内）
     * @return 写出的文件数；没有这个技能时为 -1
     */
    public int copyTo(String dir, Path dest) throws IOException {
        Entry entry = find(dir).orElse(null);
        if (entry == null) return -1;
        Files.createDirectories(dest);
        int n = 0;
        for (var file : new TreeMap<>(entry.files()).entrySet()) {
            Path out = dest.resolve(file.getKey()).normalize();
            if (!out.startsWith(dest)) continue;
            if (Files.isSymbolicLink(out)) throw new IOException("内置技能目标路径不能是符号链接：" + out.getFileName());
            Files.createDirectories(out.getParent());
            byte[] content = file.getValue();
            /* 直接工作模式下同一内置技能会被连续多轮沿用：首轮设了只读，后续内容未变直接复用，变化时先恢复可写再覆写。 */
            if (Files.isRegularFile(out, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
                if (java.util.Arrays.equals(Files.readAllBytes(out), content)) {
                    n++;
                    continue;
                }
                if (!out.toFile().setWritable(true)) {
                    Files.deleteIfExists(out);
                }
            }
            Files.write(out, content);
            out.toFile().setReadOnly();
            n++;
        }
        return n;
    }

    /* ── 读取 ─────────────────────────────────────────────────────── */

    private static List<Entry> scanClasspath() {
        Map<String, Map<String, byte[]>> byDir = new TreeMap<>();
        try {
            Resource[] resources = new PathMatchingResourcePatternResolver(BuiltinSkills.class.getClassLoader())
                    .getResources("classpath*:" + ROOT + "**");
            for (Resource resource : resources) {
                String url = resource.getURL().toString();
                int at = url.lastIndexOf("/" + ROOT);
                if (at < 0 || url.endsWith("/") || !resource.isReadable()) continue;
                String rel = java.net.URLDecoder.decode(url.substring(at + ROOT.length() + 1), StandardCharsets.UTF_8);
                int slash = rel.indexOf('/');
                if (slash <= 0 || rel.contains("..") || rel.contains("\\")) continue;
                long size = resource.contentLength();
                if (size > MAX_FILE_BYTES) continue;
                try (InputStream in = resource.getInputStream()) {
                    byDir.computeIfAbsent(rel.substring(0, slash), k -> new LinkedHashMap<>())
                            .put(rel.substring(slash + 1), in.readAllBytes());
                }
            }
        } catch (IOException | RuntimeException failure) {
            log.warn("读取内置技能失败，本次运行没有内置技能：{}", failure.getMessage());
            return List.of();
        }
        List<Entry> out = new ArrayList<>();
        for (var dir : byDir.entrySet()) {
            byte[] skill = dir.getValue().get("SKILL.md");
            if (skill == null || !dir.getKey().matches("[a-z0-9-]{1,48}")) continue;
            Map<String, String> meta = frontmatter(new String(skill, StandardCharsets.UTF_8));
            out.add(new Entry(dir.getKey(), meta.getOrDefault("name", dir.getKey()),
                    meta.getOrDefault("description", ""), dir.getValue()));
        }
        log.info("内置技能：{} 个 {}", out.size(), out.stream().map(Entry::dir).toList());
        return out;
    }

    /** 只认单行的 {@code key: value}（内置技能的 frontmatter 由我们自己写，不需要完整 YAML）。 */
    static Map<String, String> frontmatter(String text) {
        Map<String, String> out = new LinkedHashMap<>();
        String[] lines = text.replace("\r", "").split("\n");
        if (lines.length == 0 || !lines[0].strip().equals("---")) return out;
        for (int i = 1; i < lines.length; i++) {
            String line = lines[i];
            if (line.strip().equals("---")) break;
            int colon = line.indexOf(':');
            if (colon <= 0) continue;
            out.put(line.substring(0, colon).strip(), line.substring(colon + 1).strip());
        }
        return out;
    }
}
