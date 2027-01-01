package com.fengmotion.server.skill.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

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
import com.fengmotion.server.skill.domain.SkillInventory;
import com.fengmotion.server.skill.domain.SkillPackage;
import com.fengmotion.server.skill.store.SkillPackageRepository;

/** 第九轮 N-SK-FLOW：内置工作流技能随应用分发、默认启用、可停用、与导入的同名技能并存。 */
class BuiltinSkillsTest {

    @TempDir Path temp;

    @Test
    @DisplayName("classpath 里的内置技能都能读出：中文名、描述、SKILL.md 与许可原文")
    void scansClasspath() {
        var builtins = new BuiltinSkills();
        var dirs = builtins.entries().stream().map(BuiltinSkills.Entry::dir).toList();
        assertEquals(List.of("fm-prompt-first"), dirs);
        for (var entry : builtins.entries()) {
            assertTrue(entry.name().endsWith("工作流"), entry.name());
            assertTrue(entry.description().startsWith("FengMotion 内置"), entry.description());
            assertTrue(entry.files().containsKey("SKILL.md"));
            assertTrue(entry.files().keySet().stream().anyMatch(f -> f.startsWith("LICENSE-")), "保留原许可");
            String skill = new String(entry.files().get("SKILL.md"), java.nio.charset.StandardCharsets.UTF_8);
            assertTrue(skill.contains("能用什么、不能用什么"), "写明环境边界");
            assertTrue(skill.contains("自检"), "带出片前自检");
        }
        var promptFirst = builtins.find(BuiltinSkills.DEFAULT_WORKFLOW_DIR).orElseThrow();
        assertTrue(promptFirst.files().containsKey("templates/visual-encoding.ts"), "保留可复用 visual-encoding.ts");
        assertTrue(promptFirst.files().containsKey("LICENSE-fengmotion-prompt-first.txt"), "保留第一方许可");
    }

    @Test
    @DisplayName("清单：内置在前、标 builtin、默认启用、可停用；导入同名技能 slug 自动加后缀，互不覆盖")
    void catalogMergesBuiltinAndImported() throws Exception {
        Path packages = Files.createDirectories(temp.resolve("skill-packages"));
        Path root = Files.createDirectories(packages.resolve("x__y").resolve("abc").resolve("_all"));
        Files.writeString(root.resolve("SKILL.md"), "---\nname: fm-prompt-first\ndescription: 同名导入\n---\n");
        var report = new SkillInventory(1, List.of(new SkillInventory.Skill("SKILL.md", "", "fm-prompt-first", "同名导入", Map.of(), null)),
                List.of(new SkillInventory.FileEntry("SKILL.md", 1, "x", "doc", null)), List.of(), List.of(), null, null, List.of(), null);
        var pkg = new SkillPackage("22222222-2222-4222-8222-222222222222", "x", "y", null, "abc", "", root.toString(), 1, 0, report, Instant.now());
        var repo = new Memory();
        repo.save(pkg);
        var catalog = new SkillCatalog(repo, new ObjectMapper(), packages.toString(), new BuiltinSkills());

        var all = catalog.list();
        assertEquals(2, all.size());
        assertTrue(all.subList(0, 1).stream().allMatch(SkillCatalog.AvailableSkill::builtin));
        assertTrue(all.stream().allMatch(SkillCatalog.AvailableSkill::enabled));
        assertTrue(all.stream().allMatch(s -> SkillCatalog.validId(s.id())));
        var imported = all.get(1);
        assertFalse(imported.builtin());
        assertEquals("fm-prompt-first-2", imported.slug(), "导入的同名技能不占内置目录名");

        var builtin = all.stream().filter(s -> s.builtin() && s.slug().equals("fm-prompt-first")).findFirst().orElseThrow();
        Path workspace = Files.createDirectories(temp.resolve("ws"));
        var copied = catalog.copyInto(workspace, builtin).orElseThrow();
        Path skillMd = workspace.resolve(copied).resolve("SKILL.md");
        assertTrue(Files.readString(skillMd).contains("内置通用工作流"));
        assertFalse(Files.isWritable(skillMd));
        /* 直接工作模式第 2 轮重复沿用同一内置技能：目标文件已只读时幂等成功，不抛 AccessDeniedException */
        var copiedAgain = catalog.copyInto(workspace, builtin).orElseThrow();
        assertEquals(copied, copiedAgain);
        assertTrue(Files.readString(skillMd).contains("内置通用工作流"));
        /* 内置技能内容更新时也能安全覆盖已有只读文件 */
        var updated = new BuiltinSkills(List.of(new BuiltinSkills.Entry(
                "fm-prompt-first", "内置通用工作流", "更新版",
                Map.of("SKILL.md", "updated-v2".getBytes(java.nio.charset.StandardCharsets.UTF_8)))));
        assertEquals(1, updated.copyTo("fm-prompt-first", workspace.resolve(copied)));
        assertEquals("updated-v2", Files.readString(skillMd));
        assertFalse(Files.isWritable(skillMd));

        catalog.setEnabled(builtin.id(), false);
        assertFalse(catalog.find(builtin.id()).orElseThrow().enabled());
        assertEquals(1, catalog.enabled().size());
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
