package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.project.service.ProjectSourceFingerprint;
import com.fengmotion.server.skill.domain.SkillInventory;
import com.fengmotion.server.skill.domain.SkillPackage;
import com.fengmotion.server.skill.service.SkillCatalog;
import com.fengmotion.server.skill.store.SkillPackageRepository;

/** 第九轮 L2：技能清单导入即可用、本轮选用（自动 / 指定 / 沿用 / 不用）、原文只读副本、笔记跨轮保留。 */
class SkillBriefTest {

    @TempDir Path temp;
    Path packages;
    Path project;
    Path workspace;
    MemoryRepository repository;
    SkillCatalog catalog;
    SkillPackage pkg;

    @BeforeEach
    void setUp() throws Exception {
        packages = Files.createDirectories(temp.resolve("skill-packages"));
        project = Files.createDirectories(temp.resolve("project"));
        workspace = Files.createDirectories(temp.resolve("workspace"));
        Path root = Files.createDirectories(packages.resolve("liyupi__promo").resolve("abc").resolve("_all"));
        Files.writeString(root.resolve("SKILL.md"), "---\nname: promo-video-maker\ndescription: 为产品制作宣传片\n---\n读 AGENTS.md\n");
        Files.writeString(root.resolve("AGENTS.md"), "# 工作流\n第一步永远是需求问询\n");
        Files.createDirectories(root.resolve("references"));
        Files.writeString(root.resolve("references").resolve("需求问询.md"), "# 需求问询\n每题第一项是推荐项\n");
        Files.createDirectories(root.resolve("docs"));
        Files.write(root.resolve("docs").resolve("showcase.gif"), new byte[3 * 1024 * 1024]);
        var files = new ArrayList<SkillInventory.FileEntry>();
        for (String p : List.of("SKILL.md", "AGENTS.md", "references/需求问询.md", "docs/showcase.gif")) {
            files.add(new SkillInventory.FileEntry(p, 1, "x", "doc", null));
        }
        var report = new SkillInventory(1, List.of(new SkillInventory.Skill("SKILL.md", "", "promo-video-maker",
                "为产品制作宣传片", Map.of(), null)), files, List.of(), List.of(), null, null, List.of(), null);
        pkg = new SkillPackage(UUID.randomUUID().toString(), "liyupi", "promo", null, "abc", "", root.toString(),
                files.size(), 0, report, Instant.now());
        repository = new MemoryRepository();
        repository.save(pkg);
        catalog = new SkillCatalog(repository, new ObjectMapper(), packages.toString());
    }

    @Test
    @DisplayName("导入即可用：每个 SKILL.md 直接出现在清单里，名称/描述取 frontmatter，默认启用")
    void importedSkillIsListedWithoutMapping() {
        var skills = catalog.list();
        assertEquals(1, skills.size());
        var skill = skills.get(0);
        assertEquals("promo-video-maker", skill.name());
        assertEquals("为产品制作宣传片", skill.description());
        assertEquals("promo-video-maker", skill.slug());
        assertTrue(skill.enabled());
        assertTrue(SkillCatalog.validId(skill.id()));
    }

    @Test
    @DisplayName("默认不用技能；显式选「自动」时清单进指令并要求匹配时写 skill-used.txt")
    void autoPlanListsSkillsInInstruction() {
        assertEquals(SkillBrief.Mode.NONE, SkillBrief.plan(null, project, catalog).mode(), "新项目未选技能时默认不用技能");
        var plan = SkillBrief.plan("auto", project, catalog);
        assertEquals(SkillBrief.Mode.AUTO, plan.mode());
        String block = SkillBrief.instructionBlock(plan);
        assertTrue(block.contains("promo-video-maker"));
        assertTrue(block.contains("为产品制作宣传片"));
        assertTrue(block.contains(".fengmotion/skills/promo-video-maker/SKILL.md"));
        assertTrue(block.contains(SkillBrief.USED_FILE));
        /* 第九轮 N-FE-A：提问轮也要回报，否则首轮看不到「本轮按哪个技能」 */
        assertTrue(block.contains("这一轮只提问、出样帧、不改工程也要写"));
        assertFalse(block.contains("制作源码放 `src/native/`，运行页面放 `public/native/`"), "不应以硬路径规范与原生技能自带目录冲突");
    }

    @Test
    @DisplayName("指定：本轮强制按该技能做；记为 forced 并写进项目供下一轮沿用")
    void forcedSkillIsMandatoryAndRemembered() {
        String id = catalog.list().get(0).id();
        var plan = SkillBrief.install(SkillBrief.plan(id, project, catalog), workspace, catalog);
        assertEquals(SkillBrief.Mode.FORCED, plan.mode());
        assertTrue(SkillBrief.instructionBlock(plan).contains("**指定**"));
        var used = SkillBrief.settle(plan, id, workspace, project).orElseThrow();
        assertEquals("forced", used.mode());
        assertEquals(SkillBrief.Mode.KEPT, SkillBrief.plan(null, project, catalog).mode());
    }

    @Test
    @DisplayName("自动选中后沿用：Agent 写了 skill-used.txt，下一轮没改选择时按 kept 继续")
    void autoChoiceIsKeptNextRound() throws Exception {
        var plan = SkillBrief.install(SkillBrief.plan("auto", project, catalog), workspace, catalog);
        Files.writeString(workspace.resolve(SkillBrief.USED_FILE), "promo-video-maker\n");
        var used = SkillBrief.settle(plan, "auto", workspace, project).orElseThrow();
        assertEquals("auto", used.mode());
        var next = SkillBrief.plan(null, project, catalog);
        assertEquals(SkillBrief.Mode.KEPT, next.mode());
        assertTrue(SkillBrief.instructionBlock(next).contains("**沿用**"));
    }

    @Test
    @DisplayName("自动但 Agent 没选技能：不记沿用，结论里也没有技能，下轮回到默认不用技能")
    void autoWithoutChoiceUsesNothing() {
        var plan = SkillBrief.install(SkillBrief.plan("auto", project, catalog), workspace, catalog);
        assertTrue(SkillBrief.settle(plan, "auto", workspace, project).isEmpty());
        assertEquals(SkillBrief.Mode.NONE, SkillBrief.plan(null, project, catalog).mode());
    }

    @Test
    @DisplayName("第九轮 F1：显式选「自动」重新匹配、不沿用；Agent 没选技能时清掉沿用记录并回到默认不用")
    void explicitAutoDoesNotKeepPreviousSkill() {
        String id = catalog.list().get(0).id();
        SkillBrief.writeChoice(project, id, "promo-video-maker");
        assertEquals(SkillBrief.Mode.KEPT, SkillBrief.plan(null, project, catalog).mode(), "不带字段照旧沿用");
        var plan = SkillBrief.install(SkillBrief.plan("auto", project, catalog), workspace, catalog);
        assertEquals(SkillBrief.Mode.AUTO, plan.mode());
        assertTrue(SkillBrief.settle(plan, "auto", workspace, project).isEmpty());
        assertTrue(SkillBrief.kept(project, catalog).isEmpty(), "沿用记录已清");
        assertEquals(SkillBrief.Mode.NONE, SkillBrief.plan(null, project, catalog).mode());
    }

    @Test
    @DisplayName("第九轮 F1：沿用查询——记的技能、记的「不用」、停用后按没有沿用")
    void keptReportsTheProjectChoice() {
        assertTrue(SkillBrief.kept(project, catalog).isEmpty());
        String id = catalog.list().get(0).id();
        SkillBrief.writeChoice(project, id, "promo-video-maker");
        var kept = SkillBrief.kept(project, catalog).orElseThrow();
        assertEquals(id, kept.skillId());
        assertEquals(catalog.list().get(0).name(), kept.name());
        catalog.setEnabled(id, false);
        assertTrue(SkillBrief.kept(project, catalog).isEmpty(), "停用后与 plan 一致：按自动处理");
        catalog.setEnabled(id, true);
        SkillBrief.writeChoice(project, "none", null);
        assertEquals("none", SkillBrief.kept(project, catalog).orElseThrow().skillId());
        assertTrue(SkillBrief.kept(project, null).isEmpty());
    }

    @Test
    @DisplayName("不用：本轮不列技能；记下 none，下一轮不沿用旧技能；显式选「自动」又能列出")
    void noneOverridesKeptChoice() {
        String id = catalog.list().get(0).id();
        SkillBrief.writeChoice(project, id, "promo-video-maker");
        var plan = SkillBrief.plan("none", project, catalog);
        assertEquals(SkillBrief.Mode.NONE, plan.mode());
        assertEquals("", SkillBrief.instructionBlock(plan));
        SkillBrief.settle(plan, "none", workspace, project);
        assertEquals(SkillBrief.Mode.NONE, SkillBrief.plan(null, project, catalog).mode());
        assertEquals(SkillBrief.Mode.AUTO, SkillBrief.plan("auto", project, catalog).mode());
    }

    @Test
    @DisplayName("停用的技能不进清单；指定一个已停用的技能退回自动（但清单为空时为不用）")
    void disabledSkillIsHidden() {
        String id = catalog.list().get(0).id();
        catalog.setEnabled(id, false);
        assertFalse(catalog.list().get(0).enabled());
        assertTrue(catalog.enabled().isEmpty());
        assertEquals(SkillBrief.Mode.NONE, SkillBrief.plan(id, project, catalog).mode());
        catalog.setEnabled(id, true);
        assertEquals(SkillBrief.Mode.FORCED, SkillBrief.plan(id, project, catalog).mode());
    }

    @Test
    @DisplayName("保真：导入技能整包完整复制进副本（含 references/ 与 3MB 演示图，不再跳过）；不进源码指纹")
    void installCopiesOriginalFilesReadOnly() throws Exception {
        Files.createDirectories(workspace.resolve("src"));
        Files.writeString(workspace.resolve("src").resolve("Film.tsx"), "export const Film = () => null;\n");
        String before = ProjectSourceFingerprint.compute(workspace);
        var plan = SkillBrief.install(SkillBrief.plan("auto", project, catalog), workspace, catalog);
        // 冻结语义：导入技能的副本根是整包副本，入口 = 副本根.resolve(skillPath)。
        Path dir = workspace.resolve(".fengmotion/skills/promo-video-maker");
        assertEquals(1, plan.listed().size());
        assertEquals(".fengmotion/skills/promo-video-maker/SKILL.md", SkillBrief.entry(plan.listed().get(0)));
        assertTrue(Files.readString(dir.resolve("references/需求问询.md")).contains("推荐项"));
        assertTrue(Files.isRegularFile(dir.resolve("AGENTS.md")));
        assertFalse(Files.isWritable(dir.resolve("SKILL.md")));
        assertEquals(3 * 1024 * 1024, Files.size(dir.resolve("docs/showcase.gif")), "大文件不再被裁掉");
        assertFalse(Files.exists(dir.resolve("_skipped.txt")), "不再静默跳过并记录");
        assertEquals(before, ProjectSourceFingerprint.compute(workspace));
    }

    @Test
    @DisplayName("原文已不在磁盘上：本轮不列出该技能，而不是列出一个读不到的路径")
    void missingFilesAreNotListed() throws Exception {
        var plan = SkillBrief.plan("auto", project, catalog);
        repository.packages.clear();
        assertEquals(SkillBrief.Mode.NONE, SkillBrief.install(plan, workspace, catalog).mode());
    }

    @Test
    @DisplayName("笔记跨轮：副本里新写的需求确认.md 写回项目根；用户原文不被覆盖；本轮期间被别处改过的不覆盖")
    void notesSurviveTheWorkspace() throws Exception {
        Files.writeString(project.resolve("prompt.original.md"), "给我的耳机做个宣传视频");
        Files.writeString(project.resolve("decisions.md"), "# 决定\n");
        var baseline = ProjectNotes.copyIn(project, workspace);
        assertTrue(Files.isRegularFile(workspace.resolve("decisions.md")));
        Files.writeString(workspace.resolve("需求确认.md"), "竖屏 15 秒");
        Files.writeString(workspace.resolve("prompt.original.md"), "被改写的原文");
        Files.writeString(workspace.resolve("decisions.md"), "# 决定\n选了 A\n");
        Files.writeString(project.resolve("decisions.md"), "# 决定\n用户在别处改了\n");
        assertEquals(1, ProjectNotes.writeBack(workspace, project, baseline));
        assertEquals("竖屏 15 秒", Files.readString(project.resolve("需求确认.md")));
        assertEquals("给我的耳机做个宣传视频", Files.readString(project.resolve("prompt.original.md")));
        assertTrue(Files.readString(project.resolve("decisions.md")).contains("别处改了"));
    }

    @Test
    @DisplayName("样帧读取只认任务 id 与样帧 id 白名单，拒绝路径穿越")
    void sketchReadRejectsTraversal() throws Exception {
        Path store = Files.createDirectories(project.resolve(".fengmotion/sketches/req-1"));
        Files.write(store.resolve("a.png"), new byte[] {(byte) 137, 80, 78, 71, 13, 10, 26, 10});
        assertTrue(SketchCollector.read(project, "req-1", "a").isPresent());
        assertTrue(SketchCollector.read(project, "../req-1", "a").isEmpty());
        assertTrue(SketchCollector.read(project, "req-1", "../../x").isEmpty());
        assertTrue(SketchCollector.read(project, "req-1", "A").isEmpty());
    }

    @Test
    @DisplayName("原生技能本轮新生成的 styles/*.png 自动收集为可点选样张，旧轮次遗留图不重复收集")
    void collectsFreshNativeSkillStylePngsAndIgnoresStaleOnes() throws Exception {
        var output = new java.io.ByteArrayOutputStream();
        var image = new java.awt.image.BufferedImage(2, 2, java.awt.image.BufferedImage.TYPE_INT_RGB);
        assertTrue(javax.imageio.ImageIO.write(image, "png", output));
        byte[] png = output.toByteArray();
        Path stylesDir = Files.createDirectories(workspace.resolve("styles"));
        Path stale = stylesDir.resolve("old.png");
        Files.write(stale, png);
        long now = System.currentTimeMillis();
        Files.setLastModifiedTime(stale, java.nio.file.attribute.FileTime.fromMillis(now - 60_000));

        long turnStart = now;
        Path diorama = stylesDir.resolve("diorama.png");
        Path pixel = stylesDir.resolve("pixel.png");
        Path compare = stylesDir.resolve("compare.png");
        Files.write(diorama, png);
        Files.write(pixel, png);
        Files.write(compare, png);
        Files.setLastModifiedTime(diorama, java.nio.file.attribute.FileTime.fromMillis(turnStart + 1_000));
        Files.setLastModifiedTime(pixel, java.nio.file.attribute.FileTime.fromMillis(turnStart + 2_000));
        Files.setLastModifiedTime(compare, java.nio.file.attribute.FileTime.fromMillis(turnStart + 3_000));

        var sketches = SketchCollector.collect(workspace, project, "req-mv-2", turnStart);
        assertEquals(2, sketches.size());
        assertEquals("diorama", sketches.get(0).id());
        assertEquals("纸艺立体书", sketches.get(0).label());
        assertEquals("pixel", sketches.get(1).id());
        assertEquals("像素游戏风", sketches.get(1).label());
        assertTrue(SketchCollector.read(project, "req-mv-2", "diorama").isPresent());
        assertTrue(SketchCollector.read(project, "req-mv-2", "compare").isEmpty(), "已有独立单张风格图时过滤 compare.png 拼图");
        assertTrue(SketchCollector.read(project, "req-mv-2", "old").isEmpty());
    }

    @Test
    @DisplayName("默认内置工作流：未选技能时自动启用 fm-prompt-first，不写 skill-choice.json，可被显式选择或停用覆盖")
    void defaultBuiltinWorkflowBehavior() throws Exception {
        var builtinCatalog = new SkillCatalog(repository, new ObjectMapper(), packages.toString(),
                new com.fengmotion.server.skill.service.BuiltinSkills());
        Path defaultProject = Files.createDirectories(temp.resolve("default-project"));
        Path defaultWorkspace = Files.createDirectories(temp.resolve("default-workspace"));

        var plan = SkillBrief.install(SkillBrief.plan(null, defaultProject, builtinCatalog), defaultWorkspace, builtinCatalog);
        assertEquals(SkillBrief.Mode.DEFAULT, plan.mode());
        assertNotNull(plan.chosen());
        assertEquals(com.fengmotion.server.skill.service.BuiltinSkills.DEFAULT_WORKFLOW_DIR, plan.chosen().slug());
        assertTrue(plan.chosen().builtin());
        assertTrue(SkillBrief.instructionBlock(plan).contains("内置通用工作流"));
        assertTrue(SkillBrief.instructionBlock(plan).contains("workflow v0.1.2"));
        assertTrue(SkillBrief.instructionBlock(plan).contains("用户明确要求优先于流程建议"));
        assertTrue(Files.isRegularFile(defaultWorkspace.resolve(".fengmotion/skills/fm-prompt-first/SKILL.md")));

        var used = SkillBrief.settle(plan, null, defaultWorkspace, defaultProject).orElseThrow();
        assertEquals("default", used.mode());
        assertTrue(used.builtin());
        assertFalse(Files.exists(defaultProject.resolve(SkillBrief.CHOICE)), "默认工作流不应写入 skill-choice.json");
        assertTrue(SkillBrief.kept(defaultProject, builtinCatalog).isEmpty(), "kept() 不应把默认工作流误报为手动锁定");

        /* 显式指定其他技能覆盖默认 */
        String promoId = builtinCatalog.list().stream().filter(s -> !s.builtin()).findFirst().orElseThrow().id();
        var forced = SkillBrief.plan(promoId, defaultProject, builtinCatalog);
        assertEquals(SkillBrief.Mode.FORCED, forced.mode());
        assertEquals(promoId, forced.chosen().id());

        /* 显式选 none 覆盖默认 */
        var nonePlan = SkillBrief.plan("none", defaultProject, builtinCatalog);
        assertEquals(SkillBrief.Mode.NONE, nonePlan.mode());
        SkillBrief.settle(nonePlan, "none", defaultWorkspace, defaultProject);
        assertEquals(SkillBrief.Mode.NONE, SkillBrief.plan(null, defaultProject, builtinCatalog).mode());

        /* 清除 none 并停用默认技能后，回退为 NONE */
        SkillBrief.clearChoice(defaultProject);
        builtinCatalog.setEnabled(plan.chosen().id(), false);
        assertEquals(SkillBrief.Mode.NONE, SkillBrief.plan(null, defaultProject, builtinCatalog).mode());
    }

    /** 内存版登记表：列表接口与 SQLite 实现一致，不带报告。 */
    static final class MemoryRepository implements SkillPackageRepository {
        final List<SkillPackage> packages = new ArrayList<>();
        @Override public void save(SkillPackage p) { packages.add(p); }
        @Override public Optional<SkillPackage> findById(String id) {
            return packages.stream().filter(p -> p.id().equals(id)).findFirst();
        }
        @Override public Optional<SkillPackage> findByIdentity(String owner, String repo, String commitSha, String subPath) {
            return Optional.empty();
        }
        @Override public List<SkillPackage> findAll() {
            return packages.stream().map(p -> new SkillPackage(p.id(), p.owner(), p.repo(), p.requestedRef(), p.commitSha(),
                    p.subPath(), p.rootDir(), p.fileCount(), p.totalBytes(), null, p.importedAt())).toList();
        }
        @Override public boolean delete(String id) { return packages.removeIf(p -> p.id().equals(id)); }
    }
}
