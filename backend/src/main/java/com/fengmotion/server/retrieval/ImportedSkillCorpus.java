package com.fengmotion.server.retrieval;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

import org.springframework.stereotype.Component;

import com.fengmotion.server.skill.service.SkillCatalog;

import lombok.extern.slf4j.Slf4j;

/**
 * 把「已启用」的技能原文拆成索引段落（kind = skill）。
 *
 * <p><strong>为什么要有这一层</strong>：技能库（SKILL.md + 参考文档 + 组件代码说明）
 * 是主工作流真正能复用的东西。之前这些内容一条都没有进索引 —— agent 问「有没有现成的文字动效组件」，
 * 检索结果里只有特效和旧能力库，技能库里明明写着的做法搜不到。</p>
 *
 * <p><strong>只做文本，不执行</strong>：脚本、模型一律不跑；二进制（字体、图片、视频、
 * 压缩包）不进索引 —— 它们既不可检索，也会把索引撑爆。判断不只看扩展名：
 * 含 NUL 字节、或大段不是合法 UTF-8 的文件一律跳过，绝不把乱码当正文写进去。</p>
 *
 * <p><strong>不按主工作流过滤</strong>：导入技能的用途可能超出当前三类片工作流，
 * 但检索层不该替用户决定「这个技能没用」。是否进来只由 {@link SkillCatalog} 的启用状态决定。</p>
 *
 * <p><strong>分块与 id</strong>：一个技能的文本文件合成若干段，chunk 是段号，
 * id 用 {@link SkillCatalog.AvailableSkill#id()}，与技能清单和 source 接口完全一致。
 * 每段首行都写出技能名（首段再加一句话描述）与相对文件路径，保证「技能名」本身就能被搜到。</p>
 */
@Slf4j
@Component
public class ImportedSkillCorpus {

    /** 技能原文索引的来源标记。 */
    public static final String KIND_SKILL = "skill";

    /** 单文件读取上限：超过只读前这么多字节做索引（原文仍可通过 source 接口完整读取）。 */
    static final long MAX_FILE_BYTES = 512L * 1024;
    /** 单段正文上限（字符）。 */
    static final int MAX_CHUNK_CHARS = 4000;
    /** 单个技能入索引的段数上限。 */
    static final int MAX_CHUNKS_PER_SKILL = 40;
    /** 单个技能入索引的字符总量上限。 */
    static final int MAX_CHARS_PER_SKILL = 60_000;
    /** 全部技能入索引的字符总量上限（提升至 1.2M 并按技能数均分保底，防止前几个大包挤光后面技能）。 */
    public static final int MAX_CHARS_TOTAL = 1_200_000;
    /** 单个技能最少保底字符配额（确保每个启用技能的 SKILL.md 与核心说明都能入索引）。 */
    static final int MIN_CHARS_PER_SKILL = 8_000;
    /** 单个技能扫描的文件数上限。 */
    static final int MAX_FILES_PER_SKILL = 600;

    /** 不属于技能原文的目录：版本库元数据与可再生依赖。 */
    private static final Set<String> SKIP_DIRS = Set.of(".git", "node_modules", "dist", "build", ".cache");
    /** 明确是二进制的扩展名（快速跳过；内容判断仍会兜底）。 */
    private static final Set<String> BINARY_EXTENSIONS = Set.of(
            "png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "svgz",
            "mp4", "mov", "webm", "avi", "mkv", "mp3", "wav", "ogg", "flac", "m4a",
            "ttf", "otf", "woff", "woff2", "eot",
            "zip", "gz", "tgz", "rar", "7z", "pdf", "jar", "wasm", "psd", "ai",
            "class", "so", "dylib", "dll", "exe", "bin");

    private final SkillCatalog catalog;

    /** 包根解析器；单测可省略（此时未登记技能的包目录视为不可读）。 */
    private final SkillPackageLocator locator;

    /**
     * 没有包根解析器（单测 / 旧装配）。
     *
     * @param catalog 技能清单
     */
    public ImportedSkillCorpus(SkillCatalog catalog) {
        this(catalog, packageId -> Optional.empty());
    }

    /**
     * @param catalog 技能清单
     * @param locator 包根解析器
     */
    @org.springframework.beans.factory.annotation.Autowired
    public ImportedSkillCorpus(SkillCatalog catalog, SkillPackageLocator locator) {
        this.catalog = catalog;
        this.locator = locator == null ? packageId -> Optional.empty() : locator;
    }

    /**
     * 一个技能的索引结果。
     *
     * @param docs      文档段
     * @param files     实际入索引的文件数
     * @param skipped   跳过（二进制 / 空 / 不可读）的文件数
     * @param truncated 是否因预算被截断
     */
    public record Result(List<SemanticIndex.Doc> docs, int files, int skipped, boolean truncated) {
    }

    /**
     * 全部启用技能的分段索引文档。
     *
     * @return 文档；单个技能失败只跳过该技能
     */
    public List<SemanticIndex.Doc> collect() {
        List<SkillCatalog.AvailableSkill> enabled = catalog.enabled().stream()
                .filter(s -> !s.builtin())
                .toList();
        List<SemanticIndex.Doc> out = new ArrayList<>();
        int budget = MAX_CHARS_TOTAL;
        int skills = 0;
        for (int i = 0; i < enabled.size(); i++) {
            SkillCatalog.AvailableSkill skill = enabled.get(i);
            if (budget <= 0) {
                log.info("技能索引用满全局预算，其余技能本轮不入索引");
                break;
            }
            int remaining = enabled.size() - i;
            // 按剩余技能均分预算，小技能用不完的额度自动滚动给后续技能，保证每个技能至少拿到保底配额
            int perSkillBudget = Math.min(budget, Math.max(MIN_CHARS_PER_SKILL, Math.min(MAX_CHARS_PER_SKILL, budget / remaining)));
            try {
                Result result = indexSkill(skill, perSkillBudget);
                out.addAll(result.docs());
                budget -= result.docs().stream().mapToInt(d -> d.text().length()).sum();
                skills++;
                if (result.truncated()) {
                    log.info("技能 {}（{}）命中索引预算，只索引了 {} 段", skill.name(), skill.id(), result.docs().size());
                }
            } catch (RuntimeException | IOException failed) {
                log.warn("技能 {} 索引失败，已跳过：{}", skill.id(), failed.getMessage());
            }
        }
        log.info("技能索引：{} 个启用技能，{} 段", skills, out.size());
        return out;
    }

    /**
     * 单个技能的索引。
     *
     * @param skill  技能
     * @param budget 字符预算
     * @return 结果
     * @throws IOException 包目录不可读
     */
    public Result indexSkill(SkillCatalog.AvailableSkill skill, int budget) throws IOException {
        Path root = packageDir(skill).orElse(null);
        if (root == null) {
            /* 内置技能没有磁盘包：不伪造路径，也不静默当作「已索引」。 */
            return new Result(List.of(), 0, 0, true);
        }
        List<Path> files = textFiles(root);
        Path skillEntry=root.resolve(skill.skillPath()).normalize();
        Path skillDir=skillEntry.getParent();
        files.sort(java.util.Comparator.<Path>comparingInt(file->file.equals(skillEntry)?0:
                file.startsWith(skillDir)&&file.getFileName().toString().endsWith(".md")?1:
                file.getFileName().toString().endsWith(".md")?2:3).thenComparing(Path::toString));
        int take = Math.min(MAX_FILES_PER_SKILL, files.size());
        int limit = Math.min(MAX_CHARS_PER_SKILL, budget);
        int chars = 0;
        int skipped = 0;
        boolean truncated = files.size() > take;
        List<SemanticIndex.Doc> docs = new ArrayList<>();
        int chunk = 0;
        for (Path file : files.subList(0, take)) {
            if (chars >= limit || chunk >= MAX_CHUNKS_PER_SKILL) {
                truncated = true;
                break;
            }
            String text;
            try {
                text = readText(file, MAX_FILE_BYTES);
            } catch (IOException unreadable) {
                skipped++;
                continue;
            }
            if (text == null || text.isBlank()) {
                skipped++;
                continue;
            }
            String rel = root.relativize(file).toString().replace('\\', '/');
            for (String piece : split(text, MAX_CHUNK_CHARS)) {
                if (chunk >= MAX_CHUNKS_PER_SKILL || chars >= limit) {
                    truncated = true;
                    break;
                }
                StringBuilder body = new StringBuilder();
                if (chunk == 0) body.append(header(skill));
                body.append("文件：").append(rel).append('\n').append(piece);
                docs.add(new SemanticIndex.Doc(KIND_SKILL, skill.id(), chunk, body.toString()));
                chars += body.length();
                chunk++;
            }
        }
        return new Result(List.copyOf(docs), Math.max(0, take - skipped), skipped, truncated);
    }

    /**
     * 技能所属包的完整目录（内置技能不在磁盘上）。
     *
     * <p>SkillCatalog 对外只有 {@link SkillCatalog.AvailableSkill#packageId()}；
     * 包根由 {@link SkillPackageLocator} 解析。校验只有这里一份：存在、是目录、不是符号链接。</p>
     *
     * @param skill 技能
     * @return 包根目录
     */
    public Optional<Path> packageDir(SkillCatalog.AvailableSkill skill) {
        if (skill == null || skill.builtin() || skill.packageId() == null) return Optional.empty();
        return locator.rootOf(skill.packageId());
    }

    /**
     * 包根解析：包 id → 落盘目录。
     */
    public interface SkillPackageLocator {
        /**
         * @param packageId 包 id
         * @return 已校验存在、非符号链接的包根目录
         */
        Optional<Path> rootOf(String packageId);
    }

    /**
     * 递归列出可做索引的文本文件（跳过二进制扩展名、符号链接与版本库目录）。
     *
     * @param root 包根
     * @return 文件列表（绝对路径，按路径排序）
     * @throws IOException 读目录失败
     */
    static List<Path> textFiles(Path root) throws IOException {
        List<Path> out = new ArrayList<>();
        try (Stream<Path> walk = Files.walk(root)) {
            for (Path file : (Iterable<Path>) walk.sorted()::iterator) {
                Path rel = root.relativize(file);
                if (rel.toString().isEmpty()) continue;
                boolean skip = false;
                for (Path part : rel) {
                    if (SKIP_DIRS.contains(part.toString())) { skip = true; break; }
                }
                if (skip) continue;
                if (Files.isSymbolicLink(file)) continue;
                if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) continue;
                if (BINARY_EXTENSIONS.contains(extension(file))) continue;
                out.add(file);
            }
        }
        return out;
    }

    /**
     * 读取一个文本文件的前若干字节。
     *
     * @param file  文件
     * @param limit 最多读取的字节
     * @return 文本；是二进制或非 UTF-8 时返回 null
     * @throws IOException 读取失败
     */
    static String readText(Path file, long limit) throws IOException {
        long size = Files.size(file);
        byte[] bytes;
        if (size > limit) {
            try (var in = Files.newInputStream(file)) {
                bytes = in.readNBytes((int) limit);
            }
        } else {
            bytes = Files.readAllBytes(file);
        }
        if (isBinary(bytes)) return null;
        String text = new String(bytes, StandardCharsets.UTF_8);
        /* 替换字符大量出现，说明不是 UTF-8：宁可跳过，也不把乱码当正文。 */
        long bad = text.chars().filter(c -> c == '\uFFFD').count();
        if (bad > 0 && bad * 10 > text.length()) return null;
        return text.replace("\r\n", "\n");
    }

    /**
     * 内容是否像二进制。
     *
     * @param bytes 头部字节
     * @return 二进制返回 true
     */
    static boolean isBinary(byte[] bytes) {
        int n = Math.min(bytes.length, 8000);
        for (int i = 0; i < n; i++) {
            if (bytes[i] == 0) return true;
        }
        return false;
    }

    private static String header(SkillCatalog.AvailableSkill skill) {
        StringBuilder sb = new StringBuilder("技能：").append(skill.name());
        if (skill.description() != null && !skill.description().isBlank()) {
            sb.append("\n描述：").append(skill.description());
        }
        sb.append("\n来源：").append(skill.source()).append('\n');
        return sb.toString();
    }

    private static List<String> split(String text, int size) {
        List<String> parts = new ArrayList<>();
        String body = text.strip();
        if (body.isEmpty()) return parts;
        for (int i = 0; i < body.length(); i += size) {
            parts.add(body.substring(i, Math.min(body.length(), i + size)));
        }
        return parts;
    }

    private static String extension(Path file) {
        String name = file.getFileName().toString();
        int dot = name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }
}
