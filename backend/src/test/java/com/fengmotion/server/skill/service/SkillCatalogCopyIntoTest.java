package com.fengmotion.server.skill.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.skill.domain.SkillInventory;
import com.fengmotion.server.skill.domain.SkillPackage;
import com.fengmotion.server.skill.store.SkillPackageRepository;

/**
 * 导入技能复制进项目副本：整包完整复制（含大字体、子目录 SKILL.md、{@code ../shared} 引用的同级目录），
 * 超限明确失败并清理半成品，符号链接 / 越界路径拒绝，{@code .fengmotion} 不进源码指纹。
 */
class SkillCatalogCopyIntoTest {

    @TempDir Path temp;

    private static final String HEADER = """
            ---
            name: demo-skill
            description: 演示技能
            ---
            """;

    private Path root;
    private Path workspace;
    private SkillCatalog catalog;
    private final Memory repo = new Memory();

    /** 包目录放在 catalog root 之下（与生产一致：包都落在 skill-packages 根里）。 */
    private Path packageRoot(String name) throws IOException {
        if (root == null) root = Files.createDirectories(temp.resolve("packages"));
        return Files.createDirectories(root.resolve(name));
    }

    private void setUp(Path packageRoot, String skillPath) throws IOException {
        root = Files.createDirectories(temp.resolve("packages"));
        workspace = Files.createDirectories(temp.resolve("ws"));
        catalog = new SkillCatalog(repo, new ObjectMapper(), root.toString(), BuiltinSkills.none());
        // 用真实的清点器扫描包，保证 report 与磁盘一致（与生产导入链路一致）。
        var report = new SkillInventoryScanner().scan(packageRoot);
        int files = report.files().size();
        long bytes = report.files().stream().mapToLong(SkillInventory.FileEntry::size).sum();
        String id = "11111111-1111-4111-8111-111111111111";
        repo.save(new SkillPackage(id, "acme", "demo", null, "a".repeat(40), "", packageRoot.toString(),
                files, bytes, report, Instant.now()));
        catalog.list();
    }

    private void write(Path base, String relative, byte[] content) throws IOException {
        Path file = base.resolve(relative);
        Files.createDirectories(file.getParent());
        Files.write(file, content);
    }

    private void write(Path base, String relative, String content) throws IOException {
        write(base, relative, content.getBytes(StandardCharsets.UTF_8));
    }

    private SkillCatalog.AvailableSkill imported() {
        return catalog.list().stream().filter(s -> !s.builtin()).findFirst().orElseThrow();
    }

    private Path slugRoot() {
        return workspace.resolve(SkillCatalog.PROJECT_DIR).resolve(imported().slug());
    }

    private void assertNoPartials() throws IOException {
        Path skills = workspace.resolve(SkillCatalog.PROJECT_DIR);
        if (!Files.isDirectory(skills)) return;
        try (var list = Files.list(skills)) {
            assertTrue(list.noneMatch(p -> p.getFileName().toString().startsWith(".partial-")),
                    "失败后不能留下临时目录");
        }
    }

    @Test
    @DisplayName("整包完整复制：返回整包根，入口=根.resolve(skillPath)，大字体/子目录/../shared 都保留")
    void copiesWholePackageIncludingLargeFontAndSharedSiblings() throws Exception {
        Path pkg = packageRoot("pkg-full");
        String skillPath = "skills/demo/SKILL.md";
        write(pkg, skillPath, HEADER + "见 `../shared/tokens.css` 与 `fonts/Brand.ttf`。\n");
        // 3MB 字体：旧的 2MB 单文件上限会把它静默跳过，现在必须原样保留。
        byte[] font = new byte[3 * 1024 * 1024];
        for (int i = 0; i < font.length; i++) font[i] = (byte) (i * 31);
        write(pkg, "skills/demo/fonts/Brand.ttf", font);
        // 子目录里还有一份 SKILL.md：旧实现只拷「技能子目录」，其它技能目录会被丢。
        write(pkg, "skills/other/SKILL.md", HEADER + "另一个子技能\n");
        write(pkg, "shared/tokens.css", ":root{--brand:#f60}\n");
        write(pkg, "README.md", "# demo package\n");
        write(pkg, "node_modules/left-pad/index.js", "module.exports=1\n");
        write(pkg, ".git/HEAD", "ref: refs/heads/main\n");
        setUp(pkg, skillPath);

        Path relative = catalog.copyInto(workspace, imported()).orElseThrow();
        Path copyRoot = workspace.resolve(relative);
        Path slugRoot = slugRoot();

        assertEquals(SkillCatalog.PROJECT_DIR.resolve(imported().slug()), relative);
        assertEquals(slugRoot, copyRoot, "返回的副本根就是 .fengmotion/skills/<slug>");
        // 冻结语义：技能入口是 副本根.resolve(skill.skillPath())，与返回路径是同一个整包。
        assertTrue(Files.isRegularFile(copyRoot.resolve(imported().skillPath())));

        // 幂等复用验证：源包未变化时再次 copyInto 直接命中版本戳，不重写目录（保持原 inode / mtime）
        var entryFile = copyRoot.resolve(imported().skillPath());
        var firstMtime = Files.getLastModifiedTime(entryFile);
        Thread.sleep(20);
        Path second = catalog.copyInto(workspace, imported()).orElseThrow();
        assertEquals(relative, second);
        assertEquals(firstMtime, Files.getLastModifiedTime(entryFile), "未变更技能包应复用已有副本，避免每轮重复整包拷盘");
        assertTrue(Files.readString(copyRoot.resolve(imported().skillPath())).contains("../shared/tokens.css"));
        assertTrue(Files.isReadable(copyRoot.resolve("shared/tokens.css")), "../shared 同级目录可读");
        assertTrue(Files.isRegularFile(copyRoot.resolve("skills/other/SKILL.md")), "子目录技能也保留");
        assertTrue(Files.isRegularFile(copyRoot.resolve("README.md")), "包根文件保留");
        assertTrue(Files.size(copyRoot.resolve("skills/demo/fonts/Brand.ttf")) == font.length, "3MB 字体完整保留");
        assertEquals(font[font.length - 1], Files.readAllBytes(copyRoot.resolve("skills/demo/fonts/Brand.ttf"))[font.length - 1]);
        assertFalse(Files.exists(copyRoot.resolve("_skipped.txt")), "不再产出 _skipped（不静默裁剪）");
        assertFalse(Files.exists(copyRoot.resolve("node_modules")), "node_modules 不属于原文");
        assertFalse(Files.exists(copyRoot.resolve(".git")), ".git 不进副本");
        assertFalse(Files.exists(copyRoot.resolve("SKILL.md")), "导入技能不再拍平到 slug 根");
        assertNoPartials();
    }

    @Test
    @DisplayName("文件数/总量/单文件超限：明确失败（ApiException）并原子清理半成品")
    void overLimitFailsAndCleansPartialCopy() throws Exception {
        Path pkg = packageRoot("pkg-limit");
        String skillPath = "SKILL.md";
        write(pkg, skillPath, HEADER);
        // 单文件 10MB 上限 +1 字节。
        write(pkg, "assets/huge.bin", new byte[10 * 1024 * 1024 + 1]);
        setUp(pkg, skillPath);
        var failure = assertThrows(ApiException.class, () -> catalog.copyInto(workspace, imported()));
        assertTrue(failure.getMessage().contains("10MB"), failure.getMessage());
        assertFalse(Files.exists(slugRoot()), "超限后不留半成品 slug 目录");
        assertNoPartials();
        try (var list = Files.list(workspace.resolve(SkillCatalog.PROJECT_DIR))) {
            assertEquals(0, list.count(), "技能目录下不残留任何东西");
        }
    }

    @Test
    @DisplayName("复制失败不会破坏已存在的旧副本（先临时目录，成功才替换）")
    void failureLeavesPreviousCopyUntouched() throws Exception {
        Path pkg = packageRoot("pkg-replace");
        String skillPath = "SKILL.md";
        write(pkg, skillPath, HEADER + "v1\n");
        setUp(pkg, skillPath);
        catalog.copyInto(workspace, imported()).orElseThrow();
        Path entry = slugRoot().resolve("SKILL.md");
        String before = Files.readString(entry);

        write(pkg, "assets/too-big.bin", new byte[10 * 1024 * 1024 + 1]);
        assertThrows(ApiException.class, () -> catalog.copyInto(workspace, imported()));
        assertEquals(before, Files.readString(entry), "失败不影响已复制好的旧副本");
        assertNoPartials();
    }

    @Test
    @DisplayName("冻结语义：子目录里的 SKILL.md，入口=副本根.resolve(skillPath)，与返回路径同根")
    void subdirectorySkillEntryResolvesUnderWholePackageRoot() throws Exception {
        Path pkg = packageRoot("pkg-subdir");
        String skillPath = "workflows/chart/SKILL.md";
        write(pkg, skillPath, HEADER + "图表工作流\n");
        write(pkg, "shared/lib/util.ts", "export const x = 1\n");
        setUp(pkg, skillPath);
        var skill = imported();
        Path relative = catalog.copyInto(workspace, skill).orElseThrow();
        Path copyRoot = workspace.resolve(relative);
        Path entryViaContract = copyRoot.resolve(skill.skillPath());
        assertEquals(copyRoot, slugRoot());
        assertTrue(Files.isRegularFile(entryViaContract), "入口必须存在：" + entryViaContract);
        assertTrue(Files.readString(entryViaContract).contains("图表工作流"));
        assertTrue(Files.isReadable(copyRoot.resolve("shared/lib/util.ts")), "同级的 ../shared 在副本里可读");
        assertFalse(Files.exists(copyRoot.resolve("SKILL.md")), "不能把子目录 SKILL.md 拍平到根");
    }

    @Test
    @DisplayName("符号链接：包内软链接拒绝复制，不留半成品")
    void rejectsSymbolicLinks() throws Exception {
        Path pkg = packageRoot("pkg-symlink");
        String skillPath = "SKILL.md";
        write(pkg, skillPath, HEADER);
        Path outside = Files.writeString(temp.resolve("outside-secret.txt"), "secret");
        Path link = pkg.resolve("leak.txt");
        try {
            Files.createSymbolicLink(link, outside);
        } catch (UnsupportedOperationException | IOException skip) {
            return; // 文件系统不支持软链接：跳过该断言（不制造假通过）。
        }
        setUp(pkg, skillPath);
        var failure = assertThrows(ApiException.class, () -> catalog.copyInto(workspace, imported()));
        assertTrue(failure.getMessage().contains("符号链接"), failure.getMessage());
        assertFalse(Files.exists(slugRoot().resolve("leak.txt")), "软链接不能把包外文件带进副本");
        assertFalse(Files.exists(slugRoot()), "拒绝后不留半成品");
        assertNoPartials();
    }

    @Test
    @DisplayName("越界 skillPath：包外仓库不复制，返回空")
    void rejectsEscapingSkillPath() throws Exception {
        Path pkg = packageRoot("pkg-escape");
        String skillPath = "SKILL.md";
        write(pkg, skillPath, HEADER);
        setUp(pkg, skillPath);
        var base = imported();
        var escaping = new SkillCatalog.AvailableSkill(base.id(), base.packageId(), base.source(), base.commitSha(),
                base.name(), base.description(), "../../etc/passwd", base.slug(), true, 1, false);
        assertTrue(catalog.copyInto(workspace, escaping).isEmpty());
        assertFalse(Files.isDirectory(slugRoot()));
    }

    @Test
    @DisplayName(".fengmotion 不进源码指纹：复制前后指纹不变")
    void fengmotionCopyDoesNotEnterSourceFingerprint() throws Exception {
        Path pkg = packageRoot("pkg-fp");
        String skillPath = "SKILL.md";
        write(pkg, skillPath, HEADER);
        write(pkg, "shared/x.css", "body{}");
        setUp(pkg, skillPath);
        // 模拟一个已初始化的 Remotion 工作副本：有真实源码目录，指纹才有内容可比。
        write(workspace, "src/Film.tsx", "export const Film = () => null;\n");
        write(workspace, "public/index.html", "<html></html>");
        write(workspace, "package.json", "{}");
        write(workspace, ".fengmotion/skill-guide.md", "旧指引");
        String before = com.fengmotion.server.project.service.ProjectSourceFingerprint.compute(workspace);
        catalog.copyInto(workspace, imported()).orElseThrow();
        assertTrue(Files.isDirectory(slugRoot()), "副本确实写入了");
        String after = com.fengmotion.server.project.service.ProjectSourceFingerprint.compute(workspace);
        assertTrue(before.startsWith("files=") && !before.equals("files=0;sha256=empty"), "指纹有内容：" + before);
        assertEquals(before, after, ".fengmotion/skills 不能进入源码指纹");
    }

    @Test
    @DisplayName("内置技能维持扁平旧语义：返回 slug 目录，SKILL.md 直接在目录下")
    void builtinKeepsFlatSemantics() throws Exception {
        Path packages = Files.createDirectories(temp.resolve("builtin-packages"));
        Path ws = Files.createDirectories(temp.resolve("builtin-ws"));
        var builtins = new BuiltinSkills(List.of(new BuiltinSkills.Entry("fm-demo", "内置演示", "描述",
                Map.of("SKILL.md", "# 内置\n".getBytes(StandardCharsets.UTF_8),
                       "references/a.md", "# a\n".getBytes(StandardCharsets.UTF_8)))));
        var cat = new SkillCatalog(repo, new ObjectMapper(), packages.toString(), builtins);
        var skill = cat.list().stream().filter(SkillCatalog.AvailableSkill::builtin).findFirst().orElseThrow();
        Path relative = cat.copyInto(ws, skill).orElseThrow();
        assertEquals(SkillCatalog.PROJECT_DIR.resolve("fm-demo"), relative);
        assertTrue(Files.isRegularFile(ws.resolve(relative).resolve("SKILL.md")));
        assertTrue(Files.isRegularFile(ws.resolve(relative).resolve("references/a.md")));
    }

    @Test
    @DisplayName("构造函数兼容：旧的两参构造（无内置技能）照常可用")
    void legacyConstructorWithoutBuiltinsStaysCompatible() {
        new SkillCatalog(repo, new ObjectMapper(), root == null ? temp.resolve("p").toString() : root.toString());
    }

    static final class Memory implements SkillPackageRepository {
        final Map<String, SkillPackage> rows = new ConcurrentHashMap<>();
        public void save(SkillPackage pkg) { rows.put(pkg.id(), pkg); }
        public Optional<SkillPackage> findById(String id) { return Optional.ofNullable(rows.get(id)); }
        public Optional<SkillPackage> findByIdentity(String o, String r, String c, String s) { return Optional.empty(); }
        public List<SkillPackage> findAll() { return List.copyOf(rows.values()); }
        public boolean delete(String id) { return rows.remove(id) != null; }
    }
}
