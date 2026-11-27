package com.fengmotion.server.skill.service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.skill.domain.SkillInventory;
import com.fengmotion.server.skill.domain.SkillPackage;
import com.fengmotion.server.skill.store.SkillPackageRepository;

import lombok.extern.slf4j.Slf4j;

/**
 * 可用技能清单：已导入的 skill 包里，每个 SKILL.md 就是一个技能。
 *
 * <p><strong>导入即可用</strong>：不需要先跑「映射」。名称与一句话描述直接取 SKILL.md 的 frontmatter，
 * 创作 Agent 按需读原文全部文件 —— 映射是把原文改写成摘要，有损；这里只做清点，不改写。
 * 映射→视频类型仍保留给工作流编辑器用，主创作流程不依赖它。</p>
 *
 * <p><strong>启用 / 停用</strong>：默认启用；停用的技能不进 Agent 的技能清单，也不能被指定。
 * 状态只存一份「停用名单」（{@code catalog-state.json}，在 skill 包根目录下），
 * 删除包时名单里的残留 id 无害。</p>
 *
 * <p><strong>技能 id</strong>：包 id + SKILL.md 包内路径的哈希前缀。不直接用路径做 id，
 * 免得 URL 里出现斜杠、也不把用户仓库的目录结构当成接口的一部分。</p>
 */
@Slf4j
@Service
public class SkillCatalog {

    /** 技能 id 的形状：包 id（uuid）+ 点 + 12 位十六进制。 */
    private static final java.util.regex.Pattern ID = java.util.regex.Pattern.compile("[0-9a-f-]{36}\\.[0-9a-f]{12}");
    /** 项目副本里技能原文的位置（相对工作副本根）。以点开头：不进源码指纹、不写回、不被渲染复制。 */
    public static final Path PROJECT_DIR = Path.of(".fengmotion", "skills");
    /** 复制进项目副本时跳过的单个大文件（截图、演示 gif 等，与方法无关）。 */
    static final long MAX_COPY_FILE_BYTES = 2L * 1024 * 1024;
    /** 单个技能复制进副本的总量上限。 */
    static final long MAX_COPY_TOTAL_BYTES = 30L * 1024 * 1024;
    private static final Set<String> SKIP_DIRS = Set.of(".git", "node_modules", ".github");

    private final SkillPackageRepository repository;
    private final Path root;
    private final ObjectMapper json;
    /** 随应用分发的内置技能（第九轮 N-SK-FLOW）；单测 / 旧装配为空。 */
    private final BuiltinSkills builtins;

    /** 不带内置技能（单测 / 旧装配）。 */
    public SkillCatalog(SkillPackageRepository repository, ObjectMapper json, String root) {
        this(repository, json, root, BuiltinSkills.none());
    }

    @org.springframework.beans.factory.annotation.Autowired
    public SkillCatalog(SkillPackageRepository repository, ObjectMapper json,
                        @Value("${fengmotion.skill-packages.root:${fengmotion.data-dir}/skill-packages}") String root,
                        BuiltinSkills builtins) {
        this.repository = repository;
        this.json = json;
        this.root = Path.of(root).toAbsolutePath().normalize();
        this.builtins = builtins == null ? BuiltinSkills.none() : builtins;
    }

    /**
     * 一个可用技能。
     *
     * @param id          技能 id（见类注释）
     * @param packageId   所在 skill 包
     * @param source      来源 {@code owner/repo}
     * @param commitSha   固定的 commit
     * @param name        frontmatter 的 name；缺失时用目录名
     * @param description frontmatter 的 description；缺失时为空串
     * @param skillPath   SKILL.md 在包内的路径
     * @param slug        复制进项目时的目录名（小写字母、数字、短横线，全清单内唯一）
     * @param enabled     是否启用
     * @param fileCount   技能目录下的文件数
     * @param builtin     随应用分发的内置技能（不能删除，可以停用；与用户导入的同名技能并存）
     */
    public record AvailableSkill(String id, String packageId, String source, String commitSha, String name,
                                 String description, String skillPath, String slug, boolean enabled, int fileCount,
                                 boolean builtin) {
    }

    /** 全部技能（含停用）：内置技能在前（按目录名），再按导入时间、包内路径排序。 */
    public List<AvailableSkill> list() {
        Set<String> disabled = readDisabled();
        List<AvailableSkill> out = new ArrayList<>();
        Set<String> slugs = new HashSet<>();
        /* 内置技能先占 slug：目录名固定（fm-*），用户导入的同名技能 slug 自动加 -2，副本里互不覆盖。 */
        for (BuiltinSkills.Entry entry : builtins.entries()) {
            String id = BuiltinSkills.PACKAGE_ID + "." + hash(entry.skillPath());
            out.add(new AvailableSkill(id, BuiltinSkills.PACKAGE_ID, BuiltinSkills.SOURCE, "builtin", entry.name(),
                    oneLine(entry.description()), entry.skillPath(), uniqueSlug(entry.dir(), slugs),
                    !disabled.contains(id), entry.files().size(), true));
        }
        var packages = new ArrayList<>(repository.findAll());
        packages.sort(java.util.Comparator.comparing(SkillPackage::importedAt, java.util.Comparator.nullsLast(java.util.Comparator.naturalOrder())));
        for (SkillPackage pkg : packages) {
            /* 列表接口不带报告（report 为 null），这里要 SKILL.md 清单，按 id 取详情。 */
            SkillPackage full = pkg.report() != null ? pkg : repository.findById(pkg.id()).orElse(null);
            if (full == null || full.report() == null || full.report().skills() == null) continue;
            if (!Files.isDirectory(Path.of(full.rootDir()), LinkOption.NOFOLLOW_LINKS)) continue;
            for (SkillInventory.Skill skill : full.report().skills()) {
                String id = full.id() + "." + hash(skill.path());
                String dirName = skill.directory() == null || skill.directory().isBlank()
                        ? full.repo() : Path.of(skill.directory()).getFileName().toString();
                String name = skill.name() == null || skill.name().isBlank() ? dirName : skill.name().strip();
                String slug = uniqueSlug(slugOf(name, dirName), slugs);
                int files = (int) full.report().files().stream()
                        .filter(f -> inside(f.path(), skill.directory())).count();
                out.add(new AvailableSkill(id, full.id(), full.owner() + "/" + full.repo(), full.commitSha(), name,
                        skill.description() == null ? "" : oneLine(skill.description()), skill.path(), slug,
                        !disabled.contains(id), files, false));
            }
        }
        return List.copyOf(out);
    }

    /** 启用的技能。 */
    public List<AvailableSkill> enabled() {
        return list().stream().filter(AvailableSkill::enabled).toList();
    }

    /** 按 id 找技能（含停用）。 */
    public Optional<AvailableSkill> find(String id) {
        if (id == null || !ID.matcher(id).matches()) return Optional.empty();
        return list().stream().filter(s -> s.id().equals(id)).findFirst();
    }

    /** id 形状合法（不查是否存在）。 */
    public static boolean validId(String id) {
        return id != null && ID.matcher(id).matches();
    }

    /**
     * 启用或停用一个技能。
     *
     * @return 更新后的技能
     */
    public synchronized AvailableSkill setEnabled(String id, boolean enabled) {
        var skill = find(id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "没有这个技能"));
        Set<String> disabled = new TreeSet<>(readDisabled());
        if (enabled) disabled.remove(id); else disabled.add(id);
        writeDisabled(disabled);
        return new AvailableSkill(skill.id(), skill.packageId(), skill.source(), skill.commitSha(), skill.name(),
                skill.description(), skill.skillPath(), skill.slug(), enabled, skill.fileCount(), skill.builtin());
    }

    /**
     * 把技能原文（只读）复制到目标根目录的 {@code .fengmotion/skills/<slug>/}。
     *
     * <p>复制的是技能所在目录的全部文件：SKILL.md 常把方法拆在 references/、template/ 里，
     * 只给 SKILL.md 等于又回到「有损摘要」。只跳过 .git / node_modules、单个超过 2MB 的文件
     * （演示图、视频），以及总量超出上限后的剩余文件 —— 跳过的写进 {@code _skipped.txt}，
     * Agent 读到引用时知道是被省略了，而不是包里没有。</p>
     *
     * @param target 工作副本根
     * @param skill  技能
     * @return 复制后的技能目录（相对 target）；包已不在磁盘上时为空
     */
    public Optional<Path> copyInto(Path target, AvailableSkill skill) throws IOException {
        if (skill.builtin()) {
            /* 内置技能原文在内存里（启动时从 jar 读出），直接写进副本。 */
            Path relative = PROJECT_DIR.resolve(skill.slug());
            Path dest = target.resolve(relative).normalize();
            if (!dest.startsWith(target.resolve(PROJECT_DIR).normalize())) return Optional.empty();
            String dir = Path.of(skill.skillPath()).getParent() == null ? "" : Path.of(skill.skillPath()).getParent().toString();
            return builtins.copyTo(dir, dest) > 0 ? Optional.of(relative) : Optional.empty();
        }
        SkillPackage pkg = repository.findById(skill.packageId()).orElse(null);
        if (pkg == null) return Optional.empty();
        Path pkgRoot = Path.of(pkg.rootDir()).toAbsolutePath().normalize();
        if (!pkgRoot.startsWith(root) || !Files.isDirectory(pkgRoot, LinkOption.NOFOLLOW_LINKS)) return Optional.empty();
        String dir = Path.of(skill.skillPath()).getParent() == null ? "" : Path.of(skill.skillPath()).getParent().toString();
        Path source = dir.isEmpty() ? pkgRoot : pkgRoot.resolve(dir).normalize();
        if (!source.startsWith(pkgRoot) || !Files.isDirectory(source, LinkOption.NOFOLLOW_LINKS)) return Optional.empty();

        Path relative = PROJECT_DIR.resolve(skill.slug());
        Path dest = target.resolve(relative).normalize();
        if (!dest.startsWith(target.resolve(PROJECT_DIR).normalize())) return Optional.empty();
        Files.createDirectories(dest);
        List<String> skipped = new ArrayList<>();
        long[] total = {0};
        try (var walk = Files.walk(source)) {
            for (Path file : walk.sorted().toList()) {
                Path rel = source.relativize(file);
                if (rel.toString().isEmpty()) continue;
                boolean skipDir = false;
                for (Path part : rel) if (SKIP_DIRS.contains(part.toString())) { skipDir = true; break; }
                if (skipDir || Files.isSymbolicLink(file)) continue;
                Path out = dest.resolve(rel.toString()).normalize();
                if (!out.startsWith(dest)) continue;
                if (Files.isDirectory(file, LinkOption.NOFOLLOW_LINKS)) { Files.createDirectories(out); continue; }
                if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) continue;
                long size = Files.size(file);
                if (size > MAX_COPY_FILE_BYTES || total[0] + size > MAX_COPY_TOTAL_BYTES) {
                    skipped.add(rel.toString().replace('\\', '/') + "（" + (size / 1024) + " KB）");
                    continue;
                }
                Files.createDirectories(out.getParent());
                Files.copy(file, out, StandardCopyOption.REPLACE_EXISTING);
                out.toFile().setReadOnly();
                total[0] += size;
            }
        }
        if (!skipped.isEmpty()) {
            Files.writeString(dest.resolve("_skipped.txt"), "以下文件太大，未复制进项目（与方法说明无关的演示图片/视频居多）：\n"
                    + String.join("\n", skipped) + "\n", StandardCharsets.UTF_8);
        }
        return Optional.of(relative);
    }

    /* ── 内部 ─────────────────────────────────────────────────────── */

    private Path stateFile() {
        return root.resolve("catalog-state.json");
    }

    private Set<String> readDisabled() {
        Path file = stateFile();
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return Set.of();
        try {
            JsonNode node = json.readTree(Files.readString(file));
            Set<String> out = new LinkedHashSet<>();
            for (JsonNode id : node.path("disabled")) if (id.isTextual() && validId(id.asText())) out.add(id.asText());
            return out;
        } catch (IOException | RuntimeException failure) {
            /* 读不出来按「全部启用」处理：比把用户导入的技能全部藏起来更容易被发现和纠正。 */
            log.warn("技能启用状态读取失败，按全部启用处理：{}", failure.getMessage());
            return Set.of();
        }
    }

    private void writeDisabled(Set<String> disabled) {
        try {
            Files.createDirectories(root);
            ObjectNode node = json.createObjectNode();
            var list = node.putArray("disabled");
            disabled.forEach(list::add);
            Path temp = root.resolve("catalog-state.json.tmp");
            Files.writeString(temp, json.writerWithDefaultPrettyPrinter().writeValueAsString(node));
            Files.move(temp, stateFile(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "skill_state_failed", "技能启用状态未能保存：" + failure.getMessage());
        }
    }

    private static boolean inside(String path, String directory) {
        if (directory == null || directory.isBlank()) return true;
        return path.startsWith(directory + "/");
    }

    static String slugOf(String name, String fallback) {
        String s = slugify(name);
        if (s.isEmpty()) s = slugify(fallback);
        return s.isEmpty() ? "skill" : s;
    }

    private static String slugify(String text) {
        if (text == null) return "";
        String s = text.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]+", "-").replaceAll("^-+|-+$", "");
        return s.length() > 48 ? s.substring(0, 48).replaceAll("-+$", "") : s;
    }

    private static String uniqueSlug(String base, Set<String> used) {
        String slug = base;
        for (int n = 2; !used.add(slug); n++) slug = base + "-" + n;
        return slug;
    }

    private static String oneLine(String text) {
        String s = text.replaceAll("\\s+", " ").strip();
        return s.length() > 400 ? s.substring(0, 400) + "…" : s;
    }

    private static String hash(String path) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(path.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest).substring(0, 12);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
