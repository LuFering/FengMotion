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
import java.util.UUID;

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
    private org.springframework.context.ApplicationEventPublisher events;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    public void setEvents(org.springframework.context.ApplicationEventPublisher events) { this.events=events; }

    /** 技能 id 的形状：包 id（uuid）+ 点 + 12 位十六进制。 */
    private static final java.util.regex.Pattern ID = java.util.regex.Pattern.compile("[0-9a-f-]{36}\\.[0-9a-f]{12}");
    /** 项目副本里技能原文的位置（相对工作副本根）。以点开头：不进源码指纹、不写回、不被渲染复制。 */
    public static final Path PROJECT_DIR = Path.of(".fengmotion", "skills");
    /**
     * 单个文件上限。技能包里有真实的大字体 / 大素材（授权字体、贴图），10MB 足以覆盖，
     * 又能挡住误打包进来的视频。超限明确失败，不静默裁掉。
     */
    static final long MAX_COPY_FILE_BYTES = 10L * 1024 * 1024;
    /** 单个导入技能整包复制进副本的总量上限；与「导入即落满 128MiB」的上限对齐。 */
    static final long MAX_COPY_TOTAL_BYTES = 128L * 1024 * 1024;
    /** 单个导入技能整包的文件数上限；与导入上限对齐。 */
    static final int MAX_COPY_FILES = 5000;
    /** 复制前就剔掉的目录：版本库元数据与可再生的依赖安装目录，不属于技能原文，也不该进副本。 */
    private static final Set<String> SKIP_DIRS = Set.of(".git", "node_modules");
    /** 复制过程中先写到同级的临时目录，成功了才原子改名到最终 slug 目录。 */
    private static final String PARTIAL_PREFIX = ".partial-";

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
        if(events!=null)events.publishEvent(new com.fengmotion.server.skill.domain.SkillCatalogChanged(skill.packageId()));
        return new AvailableSkill(skill.id(), skill.packageId(), skill.source(), skill.commitSha(), skill.name(),
                skill.description(), skill.skillPath(), skill.slug(), enabled, skill.fileCount(), skill.builtin());
    }

    /**
     * 把技能原文（只读）复制到目标根目录的 {@code .fengmotion/skills/<slug>/}。
     *
     * <p><strong>导入技能：整包完整复制。</strong>返回 .fengmotion/skills/&lt;slug&gt; 这个完整包副本根，
     * 技能入口是 {@code 副本根.resolve(skill.skillPath())}。包里除了 SKILL.md，还有字体、素材，
     * 以及 SKILL.md 用 {@code ../shared/...} 引用的同级目录 —— 少一个就不是「原文」，所以整包照搬，
     * 不再按「技能子目录」裁剪，也不再跳过 2MB 以上的文件。超出上限（单文件 10MB / 整包 128MB / 5000 个文件）
     * 明确失败并清理，绝不静默裁掉媒体或内容。符号链接、特殊文件、越界路径一律拒绝。</p>
     *
     * <p><strong>原子性</strong>：先写进同级的 {@code .partial-<slug>-<uuid>}，成功后整体改名到 slug 目录；
     * 中途任何失败（超限、IO）都删掉临时目录，副本里不留半成品，也不碰已存在的同名目录。</p>
     *
     * <p><strong>内置技能：维持扁平旧语义</strong>，只把技能目录的内容直接写到 slug 目录下
     * （原文在内存里，没有兄弟目录，也不存在原始包）。</p>
     *
     * @param target 工作副本根
     * @param skill  技能
     * @return 复制后的副本根（相对 target，导入技能即整包根）；包已不在磁盘上或复制失败时为空
     */
    public Optional<Path> copyInto(Path target, AvailableSkill skill) throws IOException {
        target=target.toAbsolutePath().normalize();
        Path skillsRoot = target.resolve(PROJECT_DIR).toAbsolutePath().normalize();
        if(Files.isSymbolicLink(target.resolve(".fengmotion"))||Files.isSymbolicLink(skillsRoot))throw new ApiException(HttpStatus.BAD_REQUEST,"skill_path_unsafe","技能副本目录不安全");
        if (skill.builtin()) {
            /* 内置技能原文在内存里（启动时从 jar 读出），直接写进副本。扁平旧语义。 */
            Path relative = PROJECT_DIR.resolve(skill.slug());
            Path dest = target.resolve(relative).normalize();
            if (!dest.startsWith(skillsRoot)) return Optional.empty();
            String dir = Path.of(skill.skillPath()).getParent() == null ? "" : Path.of(skill.skillPath()).getParent().toString();
            return builtins.copyTo(dir, dest) > 0 ? Optional.of(relative) : Optional.empty();
        }
        SkillPackage pkg = repository.findById(skill.packageId()).orElse(null);
        if (pkg == null) return Optional.empty();
        Path pkgRoot = Path.of(pkg.rootDir()).toAbsolutePath().normalize();
        if (!pkgRoot.startsWith(root) || !Files.isDirectory(pkgRoot, LinkOption.NOFOLLOW_LINKS)) return Optional.empty();
        Path sourcePart=root;
        for(Path part:root.relativize(pkgRoot)){sourcePart=sourcePart.resolve(part);if(Files.isSymbolicLink(sourcePart))throw new ApiException(HttpStatus.BAD_REQUEST,"skill_symlink_unsafe","技能包路径包含符号链接");}
        if(!pkgRoot.toRealPath().startsWith(root.toRealPath()))throw new ApiException(HttpStatus.BAD_REQUEST,"skill_path_unsafe","技能包路径越界");
        // 入口必须在包内（skillPath 来自清点报告，仍再校验一次；拒绝绝对路径 / 越界 / 符号链接）。
        Path entry = pkgRoot.resolve(skill.skillPath()).normalize();
        if (!entry.startsWith(pkgRoot) || Path.of(skill.skillPath()).isAbsolute() || Files.isSymbolicLink(entry)
                || !Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS)) return Optional.empty();

        Path slugDir = skillsRoot.resolve(skill.slug()).normalize();
        if (!slugDir.startsWith(skillsRoot)) return Optional.empty();
        Files.createDirectories(skillsRoot);
        // 直接工作模式下技能包按版本戳幂等复用，内容未变时跳过整包删拷（对标 T3 Code 零冗余拷贝）
        String stamp = packageStamp(pkg, skill, pkgRoot);
        Path targetEntry = slugDir.resolve(skill.skillPath()).normalize();
        if (isStampFresh(skillsRoot, skill.slug(), stamp)
                && Files.isDirectory(slugDir, LinkOption.NOFOLLOW_LINKS)
                && targetEntry.startsWith(slugDir)
                && Files.isRegularFile(targetEntry, LinkOption.NOFOLLOW_LINKS)
                && Files.isReadable(targetEntry)) {
            return Optional.of(PROJECT_DIR.resolve(skill.slug()));
        }
        copyWholePackage(pkgRoot, slugDir);
        writeStampQuietly(skillsRoot, skill.slug(), stamp);
        return Optional.of(PROJECT_DIR.resolve(skill.slug()));
    }

    private static final String STAMPS_DIR = ".stamps";

    /** 对源包做轻量元数据摘要（文件数、总字节、最新 mtime，0 文件读取/拷贝），任一文件增删改或出现符号链接即自动失效重拷。 */
    private static String packageStamp(SkillPackage pkg, AvailableSkill skill, Path pkgRoot) {
        long count = 0L;
        long totalBytes = 0L;
        long maxMtime = 0L;
        try (var walk = Files.walk(pkgRoot)) {
            for (Path file : (Iterable<Path>) walk::iterator) {
                Path rel = pkgRoot.relativize(file);
                if (rel.toString().isEmpty()) continue;
                boolean skipDir = false;
                for (Path part : rel) if (SKIP_DIRS.contains(part.toString())) { skipDir = true; break; }
                if (skipDir) continue;
                if (Files.isSymbolicLink(file)) return "dirty-symlink-" + System.nanoTime();
                count++;
                if (Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) {
                    totalBytes += Files.size(file);
                }
                long mt = Files.getLastModifiedTime(file, LinkOption.NOFOLLOW_LINKS).toMillis();
                if (mt > maxMtime) maxMtime = mt;
            }
        } catch (IOException ignored) {
            return "dirty-io-" + System.nanoTime();
        }
        return pkg.id() + "|" + pkg.commitSha() + "|" + skill.skillPath() + "|" + count + "|" + totalBytes + "|" + maxMtime;
    }

    private static boolean isStampFresh(Path skillsRoot, String slug, String expected) {
        Path stampFile = skillsRoot.resolve(STAMPS_DIR).resolve(slug + ".stamp");
        if (!Files.isRegularFile(stampFile, LinkOption.NOFOLLOW_LINKS)) return false;
        try {
            return expected.equals(Files.readString(stampFile, StandardCharsets.UTF_8));
        } catch (IOException ignored) {
            return false;
        }
    }

    private static void writeStampQuietly(Path skillsRoot, String slug, String value) {
        try {
            Path dir = skillsRoot.resolve(STAMPS_DIR);
            Files.createDirectories(dir);
            Files.writeString(dir.resolve(slug + ".stamp"), value, StandardCharsets.UTF_8);
        } catch (IOException ignored) {
            // 版本戳写失败不影响本次技能可读性，下次退回正常复制
        }
    }

    /* ── 内部 ─────────────────────────────────────────────────────── */

    /**
     * 整包复制到「临时目录 → 原子改名」。任一步失败都删掉临时目录，副本不留半成品。
     */
    private void copyWholePackage(Path pkgRoot, Path slugDir) throws IOException {
        Path staging = slugDir.resolveSibling(PARTIAL_PREFIX + slugDir.getFileName() + "-" + UUID.randomUUID());
        // 收集到的每个待写条目：(源绝对路径, 相对包根路径, 大小)。
        List<Path[]> plan = new ArrayList<>();
        long[] total = {0};
        int[] count = {0};
        try {
            Files.createDirectories(staging);
            try (var walk = Files.walk(pkgRoot)) {
                for (Path file : (Iterable<Path>) walk.sorted()::iterator) {
                    Path rel = pkgRoot.relativize(file);
                    if (rel.toString().isEmpty()) continue;
                    Path norm = rel.normalize();
                    if (norm.isAbsolute() || norm.getNameCount() == 0 || norm.startsWith("..")
                            || !norm.equals(rel)) {
                        throw new ApiException(HttpStatus.BAD_REQUEST, "skill_path_unsafe",
                                "技能包含越界路径：" + rel.toString().replace('\\', '/'));
                    }
                    boolean skipDir = false;
                    for (Path part : norm) if (SKIP_DIRS.contains(part.toString())) { skipDir = true; break; }
                    if (skipDir) continue;
                    if (Files.isSymbolicLink(file)) {
                        throw new ApiException(HttpStatus.BAD_REQUEST, "skill_symlink_unsafe",
                                "技能包含符号链接，已拒绝复制：" + rel.toString().replace('\\', '/'));
                    }
                    if (Files.isDirectory(file, LinkOption.NOFOLLOW_LINKS)) {
                        Files.createDirectories(staging.resolve(norm.toString()));
                        continue;
                    }
                    if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) {
                        throw new ApiException(HttpStatus.BAD_REQUEST, "skill_file_unsafe",
                                "技能包含特殊文件，已拒绝复制：" + rel.toString().replace('\\', '/'));
                    }
                    long size = Files.size(file);
                    String shown = rel.toString().replace('\\', '/');
                    if (size > MAX_COPY_FILE_BYTES) {
                        throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "skill_file_too_large",
                                "技能文件超过 10MB，无法完整复制进项目：" + shown);
                    }
                    count[0]++;
                    total[0] += size;
                    if (count[0] > MAX_COPY_FILES) {
                        throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "skill_too_many_files",
                                "技能文件数超过 " + MAX_COPY_FILES + "，无法完整复制进项目");
                    }
                    if (total[0] > MAX_COPY_TOTAL_BYTES) {
                        throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "skill_package_too_large",
                                "技能整包超过 128MB，无法完整复制进项目");
                    }
                    plan.add(new Path[] {file, staging.resolve(norm.toString()), rel});
                }
            }
            for (Path[] item : plan) {
                Path out = item[1].normalize();
                if (!out.startsWith(staging)) throw new IOException("复制的目标路径越界");
                Files.createDirectories(out.getParent());
                Files.copy(item[0], out, StandardCopyOption.REPLACE_EXISTING);
                out.toFile().setReadOnly();
            }
            // 已存在同名目录：先挪开旧副本，成功后再删，避免留下混合内容。
            Path backup = null;
            if (Files.exists(slugDir, LinkOption.NOFOLLOW_LINKS)) {
                backup = slugDir.resolveSibling(PARTIAL_PREFIX + "old-" + UUID.randomUUID());
                Files.move(slugDir, backup, StandardCopyOption.ATOMIC_MOVE);
            }
            try {
                Files.move(staging, slugDir, StandardCopyOption.ATOMIC_MOVE);
            } catch (IOException moveFailure) {
                if (backup != null) Files.move(backup, slugDir, StandardCopyOption.ATOMIC_MOVE);
                throw moveFailure;
            }
            if (backup != null) deleteTree(backup);
        } catch (IOException | RuntimeException failure) {
            deleteTree(staging);
            throw failure;
        }
    }

    private static void deleteTree(Path dir) {
        if (dir == null || !Files.exists(dir, LinkOption.NOFOLLOW_LINKS)) return;
        try (var walk = Files.walk(dir)) {
            walk.sorted(java.util.Comparator.reverseOrder()).forEach(p -> {
                try {
                    p.toFile().setWritable(true);
                    Files.deleteIfExists(p);
                } catch (IOException ignored) {
                    // 尽力清理；残留的临时目录不会进入 .fengmotion/skills/<slug>。
                }
            });
        } catch (IOException ignored) {
            // 同上。
        }
    }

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
