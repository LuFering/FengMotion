package com.fengmotion.server.retrieval;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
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

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.support.StaticListableBeanFactory;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.skill.domain.SkillInventory;
import com.fengmotion.server.skill.domain.SkillPackage;
import com.fengmotion.server.skill.service.BuiltinSkills;
import com.fengmotion.server.skill.service.SkillCatalog;
import com.fengmotion.server.skill.service.SkillInventoryScanner;
import com.fengmotion.server.skill.store.SkillPackageRepository;

/**
 * 来源原文接口：陌生仓库 / 子目录技能 / {@code ../shared} / 无工作流辅助技能都能读到；
 * legacy 三种映射唯一；路径安全、二进制、分页诚实。
 *
 * <p>全部使用独立临时目录，不碰真实技能包、能力库与数据库。</p>
 */
class RetrievalSourceServiceTest {

    @TempDir Path temp;

    private Path packages;
    private Path capabilities;
    private final Memory repo = new Memory();
    private SkillCatalog catalog;
    private RetrievalSourceService service;

    @BeforeEach
    void setUp() throws IOException {
        packages = Files.createDirectories(temp.resolve("packages"));
        capabilities = Files.createDirectories(temp.resolve("capabilities"));
        catalog = new SkillCatalog(repo, new ObjectMapper(), packages.toString(), BuiltinSkills.none());
        ImportedSkillCorpus skills = new ImportedSkillCorpus(catalog, this::dirOf);
        service = new RetrievalSourceService(skills, catalog, new StaticListableBeanFactory().getBeanProvider(
                com.fengmotion.server.fx.service.FxTechniqueService.class));
        setCapabilitiesDir(service, capabilities);
    }

    /* ── skill ───────────────────────────────────────────────────── */

    @Test
    @DisplayName("陌生仓库里的子目录技能：清单完整、entryPath 是 SKILL.md 的包内路径、可读 ../shared")
    void readsSubdirectorySkillWithSharedSibling() throws IOException {
        Path pkg = Files.createDirectories(packages.resolve("weird-repo"));
        write(pkg, "README.md", "# 某个和 FengMotion 毫无关系的仓库\n");
        write(pkg, "skills/storyboard/SKILL.md", """
                ---
                name: storyboard-helper
                description: 把分镜脚本拆成镜头表
                ---
                # 分镜助手
                读 shared/style-guide.md 里的风格约定，再按 1.2 秒切镜。
                """);
        write(pkg, "skills/storyboard/references/example.md", "示例：三镜头开场\n");
        write(pkg, "shared/style-guide.md", "统一使用 2.39:1 画幅\n");
        Path font = pkg.resolve("skills/storyboard/assets/font.ttf");
        Files.createDirectories(font.getParent());
        Files.write(font, new byte[] {0, 1, 2, 3, 0, 5});
        String id = save(pkg, "acme", "weird-repo");

        RetrievalSourceService.SourceView list = service.read("skill", id, null, 0);
        assertEquals("skill", list.kind());
        assertEquals(id, list.id());
        assertEquals("skills/storyboard/SKILL.md", list.entryPath());
        assertEquals("a".repeat(40), list.sourceVersion());
        assertTrue(list.content().contains("分镜助手"));
        assertNull(list.nextOffset());
        assertTrue(list.files().stream().anyMatch(f -> f.path().equals("skills/storyboard/SKILL.md")));
        assertTrue(list.files().stream().anyMatch(f -> f.path().equals("shared/style-guide.md")));
        assertFalse(list.files().stream().anyMatch(f -> f.path().endsWith(".ttf")), "二进制不进清单");
        assertNotNull(list.truncated(), "跳过的二进制必须明确说明");
        assertTrue(list.truncated().contains("二进制"));

        RetrievalSourceService.SourceView entry = service.read("skill", id, "skills/storyboard/SKILL.md", 0);
        assertTrue(entry.content().contains("分镜助手"));
        assertEquals("skills/storyboard/SKILL.md", entry.path());
        assertNull(entry.nextOffset());

        RetrievalSourceService.SourceView shared = service.read("skill", id, "shared/style-guide.md", 0);
        assertTrue(shared.content().contains("2.39:1"), "技能包外的同级目录不能被当成越界");
    }

    @Test
    @DisplayName("与三类片工作流无关的辅助技能同样可读，不按工作流过滤")
    void readsSkillWithoutWorkflowRelation() throws IOException {
        Path pkg = Files.createDirectories(packages.resolve("ledger"));
        write(pkg, "SKILL.md", "---\nname: csv-ledger\ndescription: 对账\n---\n把账单按月汇总。\n");
        String id = save(pkg, "acme", "ledger");

        assertEquals(id, service.read("skill", id, null, 0).id());
        assertTrue(service.read("skill", id, "SKILL.md", 0).content().contains("按月汇总"));
    }

    @Test
    @DisplayName("停用的技能 409，未知技能 / 非法 id 404")
    void rejectsDisabledAndUnknownSkill() throws IOException {
        Path pkg = Files.createDirectories(packages.resolve("disabled"));
        write(pkg, "SKILL.md", "---\nname: hidden\ndescription: 隐藏\n---\n正文\n");
        String id = save(pkg, "acme", "disabled");
        catalog.setEnabled(id, false);

        ApiException disabled = assertThrows(ApiException.class, () -> service.read("skill", id, null, 0));
        assertEquals(409, disabled.getStatus().value());
        assertEquals("source_disabled", disabled.getCode());

        ApiException unknown = assertThrows(ApiException.class,
                () -> service.read("skill", "11111111-1111-4111-8111-222222222222.0123456789ab", null, 0));
        assertEquals(404, unknown.getStatus().value());

        ApiException malformed = assertThrows(ApiException.class,
                () -> service.read("skill", "../../etc/passwd", null, 0));
        assertEquals(404, malformed.getStatus().value());
    }

    @Test
    @DisplayName("路径安全：拒绝遍历、绝对路径、符号链接，只允许来源目录内的真实文件")
    void rejectsUnsafePaths() throws IOException {
        Path pkg = Files.createDirectories(packages.resolve("safe"));
        write(pkg, "SKILL.md", "---\nname: safe\n---\n正文\n");
        write(pkg, "docs/a.md", "A\n");
        String id = save(pkg, "acme", "safe");

        for (String bad : List.of("../safe/SKILL.md", "/etc/passwd", "docs/../../SKILL.md", ".",
                "docs\\..\\..\\SKILL.md")) {
            ApiException failed = assertThrows(ApiException.class, () -> service.read("skill", id, bad, 0), bad);
            assertTrue(failed.getStatus().value() == 400 || failed.getStatus().value() == 404, bad);
        }
        /* 反斜杠按分隔符处理：包内合法文件仍可读，不能把 Windows 风格相对路径一刀切拒绝。 */
        assertTrue(service.read("skill", id, "docs\\a.md", 0).content().contains("A"));
        ApiException missing = assertThrows(ApiException.class, () -> service.read("skill", id, "docs/none.md", 0));
        assertEquals(404, missing.getStatus().value());

        Path link = temp.resolve("outside-secret.md");
        Files.writeString(link, "机密");
        Files.createSymbolicLink(pkg.resolve("docs/leak.md"), link);
        ApiException linked = assertThrows(ApiException.class, () -> service.read("skill", id, "docs/leak.md", 0));
        assertEquals(400, linked.getStatus().value());
        assertEquals("source_path_unsafe", linked.getCode());
    }

    @Test
    @DisplayName("二进制文件明确 415，不返回假文本")
    void binaryIsNotText() throws IOException {
        Path pkg = Files.createDirectories(packages.resolve("bin"));
        write(pkg, "SKILL.md", "---\nname: bin\n---\n正文\n");
        Path raw = pkg.resolve("data/blob.dat");
        Files.createDirectories(raw.getParent());
        Files.write(raw, new byte[] {'a', 'b', 0, 'c', 1, 2, 3});
        String id = save(pkg, "acme", "bin");

        ApiException failed = assertThrows(ApiException.class, () -> service.read("skill", id, "data/blob.dat", 0));
        assertEquals(415, failed.getStatus().value());
        assertEquals("source_not_text", failed.getCode());
    }

    @Test
    @DisplayName("分页诚实：nextOffset 只在真有剩余时给出，续读拼回原文")
    void paginatesHonestly() throws IOException {
        Path pkg = Files.createDirectories(packages.resolve("long"));
        write(pkg, "SKILL.md", "---\nname: long\n---\n正文\n");
        StringBuilder body = new StringBuilder("HEAD");
        int total = RetrievalSourceService.MAX_CONTENT_CHARS * 2 + 137;
        while (body.length() < total) body.append('x');
        write(pkg, "big.md", body.toString());
        String id = save(pkg, "acme", "long");

        StringBuilder rebuilt = new StringBuilder();
        int offset = 0;
        int pages = 0;
        while (true) {
            RetrievalSourceService.SourceView page = service.read("skill", id, "big.md", offset);
            rebuilt.append(page.content());
            pages++;
            if (page.nextOffset() == null) break;
            assertEquals(offset + page.content().length(), page.nextOffset(),
                    "nextOffset 必须正好是上次最后一个字符之后");
            offset = page.nextOffset();
        }
        assertEquals(3, pages);
        assertEquals(body.toString(), rebuilt.toString());
        assertEquals(total, rebuilt.length());

        ApiException outOfRange = assertThrows(ApiException.class,
                () -> service.read("skill", id, "big.md", total + 10));
        assertEquals(400, outOfRange.getStatus().value());
    }

    /* ── capability（legacy 三种映射）────────────────────────────── */

    @Test
    @DisplayName("legacy lemo：:folder → STYLE.md 入口，清单含可 import 的兄弟文件")
    void mapsLegacyLemo() throws IOException {
        write(capabilities, "lemo-opuscar/styles/art-deco/STYLE.md", "# 装饰艺术\n左右对称的几何纹样。\n");
        write(capabilities, "lemo-opuscar/styles/art-deco/style.json", "{\"num\":\"v2\"}");
        write(capabilities, "lemo-opuscar/styles/art-deco/line.ts", "export const a = 1;\n");
        write(capabilities, "lemo-opuscar/styles/art-deco/poster.jpg", "jpg");

        RetrievalSourceService.SourceView view = service.read("capability", "lemo:art-deco", null, 0);
        assertEquals("lemo:art-deco", view.id());
        assertEquals("styles/art-deco/STYLE.md", view.entryPath());
        assertEquals("v2", view.sourceVersion());
        assertTrue(view.files().stream().anyMatch(f -> f.path().equals("styles/art-deco/line.ts")),
                "同库文件必须在清单里，否则 import 读不到");
        assertFalse(view.files().stream().anyMatch(f -> f.path().endsWith(".jpg")));
        assertNotNull(view.truncated());

        RetrievalSourceService.SourceView body = service.read("capability", "lemo:art-deco", "styles/art-deco/STYLE.md", 0);
        assertTrue(body.content().contains("装饰艺术"));
    }

    @Test
    @DisplayName("lemo 风格清单聚焦当前风格 demo 与导演/动画工艺文档，且支持直接读取 guide-director / guide-technique")
    void focusesLemoManifestAndReadsRootCraftGuides() throws IOException {
        write(capabilities, "lemo-opuscar/DIRECTOR.md", "# Director Craft\n多平面视差运镜与介质内转场。\n");
        write(capabilities, "lemo-opuscar/TECHNIQUE.md", "# Technique Craft\n2.5D 关节骨骼与 0.2s 动作条自检。\n");
        write(capabilities, "lemo-opuscar/core/camera.js", "export const cam = () => {};\n");
        write(capabilities, "lemo-opuscar/styles/cel-anime-80s/STYLE.md", "# 80s Cel Anime\n雨夜赛璐璐。\n");
        write(capabilities, "lemo-opuscar/styles/cel-anime-80s/style.json", "{\"num\":\"27\"}");
        write(capabilities, "lemo-opuscar/styles/cel-anime-80s/demo/cel.js", "export function drawCel() {}\n");
        write(capabilities, "lemo-opuscar/styles/unrelated-style/STYLE.md", "# Other\n");
        write(capabilities, "lemo-opuscar/styles/unrelated-style/demo/other.js", "export const x = 1;\n");

        RetrievalSourceService.SourceView style = service.read("capability", "lemo:cel-anime-80s", null, 0);
        List<String> paths = style.files().stream().map(RetrievalSourceService.FileItem::path).toList();
        assertEquals("styles/cel-anime-80s/STYLE.md", paths.get(0));
        assertTrue(paths.contains("styles/cel-anime-80s/demo/cel.js"));
        assertTrue(paths.contains("DIRECTOR.md"));
        assertTrue(paths.contains("TECHNIQUE.md"));
        assertTrue(paths.contains("core/camera.js"));
        assertFalse(paths.contains("styles/unrelated-style/demo/other.js"), "清单不应被其他无关风格文件淹没");
        assertTrue(paths.indexOf("styles/cel-anime-80s/demo/cel.js") < paths.indexOf("DIRECTOR.md"));
        assertTrue(paths.indexOf("DIRECTOR.md") < paths.indexOf("core/camera.js"));

        RetrievalSourceService.SourceView director = service.read("capability", "lemo:guide-director", null, 0);
        assertEquals("DIRECTOR.md", director.entryPath());
        assertTrue(director.content().contains("多平面视差运镜"));
        assertFalse(director.files().stream().anyMatch(f -> f.path().startsWith("styles/")));

        RetrievalSourceService.SourceView technique = service.read("capability", "lemo:guide-technique", null, 0);
        assertEquals("TECHNIQUE.md", technique.entryPath());
        assertTrue(technique.content().contains("2.5D 关节骨骼"));
    }

    @Test
    @DisplayName("legacy shotcraft：:stem → 同名 md；scene：:component → 同名 tsx")
    void mapsLegacyShotcraftAndScene() throws IOException {
        write(capabilities, "video-shotcraft/references/shots/camera/dolly-zoom.md", "---\ntitle: 多莉变焦\n---\n");
        write(capabilities, "video-shotcraft/references/shots/README.md", "仓库说明\n");
        write(capabilities, "remotion-scenes/src/scenes/text/Typewriter.tsx", "export const Typewriter = () => null;\n");
        write(capabilities, "remotion-scenes/src/common/easing.ts", "export const ease = t => t;\n");
        write(capabilities, "remotion-scenes/src/scenes/index.tsx", "export * from './text/Typewriter';\n");

        assertEquals("references/shots/camera/dolly-zoom.md",
                service.read("capability", "shotcraft:dolly-zoom", null, 0).entryPath());
        assertEquals("src/scenes/text/Typewriter.tsx",
                service.read("capability", "scene:Typewriter", null, 0).entryPath());
        assertTrue(service.read("capability", "scene:Typewriter", "src/common/easing.ts", 0).content().contains("ease"));
        assertTrue(service.read("capability", "scene:Typewriter", "src/scenes/text/Typewriter.tsx", 0).content()
                .contains("Typewriter"));
    }

    @Test
    @DisplayName("legacy 映射冲突 409、未知 404、未知前缀 404")
    void rejectsAmbiguousAndUnknownCapability() throws IOException {
        write(capabilities, "video-shotcraft/references/shots/a/dup.md", "A\n");
        write(capabilities, "video-shotcraft/references/shots/b/dup.md", "B\n");

        ApiException conflict = assertThrows(ApiException.class,
                () -> service.read("capability", "shotcraft:dup", null, 0));
        assertEquals(409, conflict.getStatus().value());
        assertEquals("source_ambiguous", conflict.getCode());

        assertEquals(404, assertThrows(ApiException.class,
                () -> service.read("capability", "shotcraft:nope", null, 0)).getStatus().value());
        assertEquals(404, assertThrows(ApiException.class,
                () -> service.read("capability", "s3cret:thing", null, 0)).getStatus().value());
        assertEquals(400, assertThrows(ApiException.class,
                () -> service.read("capability", "scene:../etc/passwd", null, 0)).getStatus().value());
    }

    @Test
    @DisplayName("未配置能力库：明确 404，而不是空清单")
    void capabilityWithoutConfig() {
        setCapabilitiesDir(service, null);
        ApiException failed = assertThrows(ApiException.class,
                () -> service.read("capability", "lemo:art-deco", null, 0));
        assertEquals(404, failed.getStatus().value());
        assertEquals("source_not_configured", failed.getCode());
    }

    /* ── technique ───────────────────────────────────────────────── */

    @Test
    @DisplayName("未接入技法服务：404，不伪造 entry JSON")
    void techniqueNeedsService() {
        ApiException failed = assertThrows(ApiException.class,
                () -> service.read("technique", "fx-dolly-zoom", null, 0));
        assertEquals(404, failed.getStatus().value());
    }

    @Test
    @DisplayName("technique：完整说明作为 entry JSON；sourcePath 可确认时给源文件，不可确认时明确未提供")
    void techniqueEntryAndSourceFile() throws IOException {
        write(capabilities, "video-shotcraft/references/shots/camera/dolly.md", "原始卡\n");
        var fx = new com.fengmotion.server.fx.service.FxTechniqueService(null) {
            @Override
            public com.fengmotion.server.fx.domain.FxTechnique require(String id) {
                return technique(id, "video-shotcraft", "references/shots/camera/dolly.md");
            }
        };
        RetrievalSourceService withFx = withTechniques(fx);

        RetrievalSourceService.SourceView entry = withFx.read("technique", "lemo-fx", null, 0);
        assertEquals("technique", entry.kind());
        assertEquals("technique.json", entry.entryPath());
        assertTrue(entry.content().contains("多莉变焦"));
        assertTrue(entry.content().contains("dolly-zoom"), "完整说明不能只给 160 字摘要");
        assertTrue(entry.files().stream().anyMatch(f -> f.path().equals("dolly.md")));
        assertNull(entry.truncated());

        RetrievalSourceService.SourceView file = withFx.read("technique", "lemo-fx", "dolly.md", 0);
        assertEquals("dolly.md", file.path());
        assertTrue(file.content().contains("原始卡"));

        /* 源路径指到能力库之外：不盲读，明确「未提供源文件」。 */
        var stray = new com.fengmotion.server.fx.service.FxTechniqueService(null) {
            @Override
            public com.fengmotion.server.fx.domain.FxTechnique require(String id) {
                return technique(id, "nowhere", "../../etc/passwd");
            }
        };
        RetrievalSourceService.SourceView strayView = withTechniques(stray).read("technique", "lemo-fx", null, 0);
        assertTrue(strayView.files().isEmpty());
        assertNotNull(strayView.truncated());
        assertTrue(strayView.truncated().contains("未提供源文件"));
        assertEquals(404, assertThrows(ApiException.class,
                () -> withTechniques(stray).read("technique", "lemo-fx", "passwd", 0)).getStatus().value());
    }

    private RetrievalSourceService withTechniques(com.fengmotion.server.fx.service.FxTechniqueService fx) {
        var factory = new StaticListableBeanFactory();
        factory.addBean("fx", fx);
        RetrievalSourceService target = new RetrievalSourceService(new ImportedSkillCorpus(catalog), catalog,
                factory.getBeanProvider(com.fengmotion.server.fx.service.FxTechniqueService.class));
        setCapabilitiesDir(target, capabilities);
        return target;
    }

    private static com.fengmotion.server.fx.domain.FxTechnique technique(String id, String project, String path) {
        return new com.fengmotion.server.fx.domain.FxTechnique(
                id, "多莉变焦", "Dolly Zoom", List.of("眩晕镜头"), List.of("dolly-zoom"), "制造眩晕", null, "运镜",
                List.of("镜头推近"), List.of(), null, "推进", null, null, "参考", 3, List.of(), List.of(), "视频",
                "视频", List.of(), List.of("稳定主体"), List.of("前景必须稳定"), List.of(), List.of(),
                List.of(), "", "", "", List.of(), List.of(), false, "v1", Instant.now(), false,
                "shotcraft", project, "", "v1", "MIT", "", "", path, Instant.now(), null, "");
    }

    @Test
    @DisplayName("kind 非法 / offset 为负 / 缺 id：400")
    void validatesRequest() {
        assertEquals(400, assertThrows(ApiException.class,
                () -> service.read("palette", "x", null, 0)).getStatus().value());
        assertEquals(400, assertThrows(ApiException.class,
                () -> service.read("skill", "", null, 0)).getStatus().value());
        assertEquals(400, assertThrows(ApiException.class,
                () -> service.read("skill", "x", null, -1)).getStatus().value());
    }

    /* ── helpers ─────────────────────────────────────────────────── */

    private String save(Path packageRoot, String owner, String name) throws IOException {
        SkillInventory report = new SkillInventoryScanner().scan(packageRoot);
        int files = report.files().size();
        long bytes = report.files().stream().mapToLong(SkillInventory.FileEntry::size).sum();
        String id = uuidOf(repo.rows.size());
        repo.save(new SkillPackage(id, owner, name, null, "a".repeat(40), "", packageRoot.toString(),
                files, bytes, report, Instant.now()));
        return catalog.list().stream().filter(s -> s.packageId().equals(id)).findFirst().orElseThrow().id();
    }

    /** 确定性 uuid v4 形状的包 id（SkillCatalog 的 id 正则要求 uuid 前缀）。 */
    private static String uuidOf(int n) {
        return String.format("11111111-1111-4111-8111-%012d", n + 1);
    }

    private static void setCapabilitiesDir(RetrievalSourceService target, Path dir) {
        setDirField(RetrievalSourceService.class, target, "capabilitiesDir", dir);
    }

    /** 与生产一致的包根解析：包 id → 它自己的落盘目录。 */
    private Optional<Path> dirOf(String packageId) {
        SkillPackage pkg = repo.rows.get(packageId);
        return pkg == null ? Optional.empty() : Optional.of(Path.of(pkg.rootDir()));
    }

    private static void setDirField(Class<?> type, Object target, String fieldName, Path dir) {
        try {
            var field = type.getDeclaredField(fieldName);
            field.setAccessible(true);
            field.set(target, dir == null ? "" : dir.toString());
        } catch (ReflectiveOperationException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static void write(Path base, String relative, String content) throws IOException {
        Path file = base.resolve(relative);
        Files.createDirectories(file.getParent());
        Files.writeString(file, content, StandardCharsets.UTF_8);
    }

    @Test
    @DisplayName("技能原文索引：id 与清单一致、chunk 从 0 连续、包含名称与相对路径、二进制不入库")
    void corpusIndexesSkillText() throws IOException {
        Path pkg = Files.createDirectories(packages.resolve("workflowish"));
        write(pkg, "skills/open/SKILL.md", "---\nname: 开场卡\ndescription: 三秒钩子\n---\n先黑场再冲出标题。\n");
        write(pkg, "skills/open/references/notes.md", "备注：字幕不要超过两行。\n");
        Path blob = pkg.resolve("skills/open/cover.png");
        Files.createDirectories(blob.getParent());
        Files.write(blob, new byte[] {(byte) 0x89, 'P', 'N', 'G', 0, 0});
        String id = save(pkg, "acme", "workflowish");

        ImportedSkillCorpus corpus = new ImportedSkillCorpus(catalog, this::dirOf);
        List<SemanticIndex.Doc> docs = corpus.collect();

        assertFalse(docs.isEmpty());
        assertTrue(docs.stream().allMatch(d -> d.kind().equals("skill")));
        assertTrue(docs.stream().allMatch(d -> d.id().equals(id)));
        for (int i = 0; i < docs.size(); i++) assertEquals(i, docs.get(i).chunk());
        String all = docs.stream().map(SemanticIndex.Doc::text).reduce("", String::concat);
        assertTrue(all.contains("开场卡"));
        assertTrue(all.contains("三秒钩子"));
        assertTrue(all.contains("skills/open/references/notes.md"));
        assertFalse(all.contains("PNG"), "二进制不能进索引");
    }

    static final class Memory implements SkillPackageRepository {
        final Map<String, SkillPackage> rows = new ConcurrentHashMap<>();

        public void save(SkillPackage pkg) { rows.put(pkg.id(), pkg); }

        public Optional<SkillPackage> findById(String id) { return Optional.ofNullable(rows.get(id)); }

        public Optional<SkillPackage> findByIdentity(String o, String r, String c, String s) {
            return Optional.empty();
        }

        public List<SkillPackage> findAll() { return List.copyOf(rows.values()); }

        public boolean delete(String id) { return rows.remove(id) != null; }
    }
}
