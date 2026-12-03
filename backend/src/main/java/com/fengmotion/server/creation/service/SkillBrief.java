package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import org.springframework.http.HttpStatus;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.skill.service.SkillCatalog;

import lombok.extern.slf4j.Slf4j;

/**
 * 本轮用哪个技能、怎么让 Agent 看到它（契约 skills.md）。
 *
 * <p><strong>像 Claude Code 的技能发现</strong>：Agent 每轮都看到「可用技能清单」（名称、一句话描述、
 * SKILL.md 路径），需求匹配时由它自己决定读取并照做。技能原文整目录只读复制进工作副本的
 * {@code .fengmotion/skills/<slug>/}，references/、template/、scripts/ 都在 —— 不再经过「映射」改写。</p>
 *
 * <p><strong>四种选择</strong>（{@link Mode}）：
 * <ul>
 *   <li>指定（forced）：用户在输入框选了某个技能，本轮必须按它做；</li>
 *   <li>沿用（kept）：项目此前选用过某技能，本轮用户没改选择 —— 回答提问、修改都照它的流程走；</li>
 *   <li>自动（auto）：列出全部启用的技能，Agent 自己判断用不用、用哪个；选中后写 {@code skill-used.txt} 回报；</li>
 *   <li>不用（none）：本轮不列技能。</li>
 * </ul>
 * 项目的选择存在 {@code .fengmotion/skill-choice.json}（以点开头的目录：不进源码指纹、不写回、不进版本）。</p>
 */
@Slf4j
public final class SkillBrief {

    /** 项目选用记录（相对项目根）。 */
    static final Path CHOICE = Path.of(".fengmotion", "skill-choice.json");
    /** Agent 在自动模式下回报所选技能的文件（相对工作副本根）。根目录 .txt 不属于源码条目，不写回。 */
    static final String USED_FILE = "skill-used.txt";
    /** 清单里最多列几个技能：再多就挤占指令，Agent 也挑不过来。 */
    static final int MAX_LISTED = 20;
    private static final ObjectMapper JSON = new ObjectMapper();

    private SkillBrief() { }

    /** 本轮的技能模式。 */
    public enum Mode { FORCED, KEPT, AUTO, NONE }

    /**
     * 本轮的技能安排。
     *
     * @param mode     模式
     * @param chosen   指定 / 沿用的技能；自动、不用时为 null
     * @param listed   列给 Agent 的技能（自动模式为全部启用的；指定 / 沿用只有那一个；不用为空）
     */
    public record Plan(Mode mode, SkillCatalog.AvailableSkill chosen, List<SkillCatalog.AvailableSkill> listed,
                       SkillRecommender.Recommendation recommendation,
                       ProjectWorkflowBindingService.Binding workflowBinding, boolean bindingDefault) {
        public Plan {
            listed = listed == null ? List.of() : List.copyOf(listed);
        }

        public Plan(Mode mode, SkillCatalog.AvailableSkill chosen, List<SkillCatalog.AvailableSkill> listed) {
            this(mode, chosen, listed, null);
        }

        public Plan(Mode mode, SkillCatalog.AvailableSkill chosen, List<SkillCatalog.AvailableSkill> listed,
                    SkillRecommender.Recommendation recommendation) {
            this(mode, chosen, listed, recommendation, null, false);
        }

        Plan withBinding(ProjectWorkflowBindingService.Binding binding, boolean useDefault) {
            return new Plan(mode, chosen, listed, recommendation, binding, useDefault);
        }

        static Plan none() {
            return new Plan(Mode.NONE, null, List.of());
        }

        /** 自动模式下带上后端推荐（推荐的技能必须在清单里）。 */
        Plan withRecommendation(SkillRecommender.Recommendation rec) {
            if (mode != Mode.AUTO || rec == null || !listed.contains(rec.skill())) return this;
            return new Plan(mode, chosen, listed, rec, workflowBinding, bindingDefault);
        }
    }

    /**
     * 本轮实际按哪个技能做（回给前端：「本轮按『xxx』技能制作」）。
     *
     * @param id   技能 id
     * @param name 技能名
     * @param mode forced / kept / auto
     * @param builtin     是否内置技能
     * @param recommended 自动模式下后端推荐的技能名（没有推荐为 null）；与 name 相同表示「按推荐自动匹配」
     * @param reason      推荐原因（没有推荐为 null）
     */
    public record Used(String id, String name, String mode, boolean builtin, String recommended, String reason) {
        public Used(String id, String name, String mode) {
            this(id, name, mode, false, null, null);
        }
    }

    /**
     * 按需求与附件给自动模式补上推荐（见 {@link SkillRecommender}）。非自动模式原样返回。
     *
     * @param plan      已 install 的安排
     * @param text      本轮指令（含此前方向沟通）
     * @param resources 本轮资源
     */
    public static Plan recommend(Plan plan, String text, ResourceContextBuilder.ResourceContext resources) {
        if (plan == null || plan.mode() != Mode.AUTO) return plan;
        return SkillRecommender.recommend(text, SkillRecommender.signals(resources), plan.listed())
                .map(plan::withRecommendation).orElse(plan);
    }

    /**
     * 定本轮的技能安排。
     *
     * <p>用户这一轮明确选了「不用」或某个技能，以这轮为准；没选（null / auto）时，
     * 项目工作流的绑定技能优先，其次沿用旧选择，都没有才是自动。绑定技能不可用时明确拒绝，
     * 不把短句续做悄悄交给内置工作流；显式本轮选择只影响这一轮。</p>
     *
     * @param requested   请求里的 skill 字段
     * @param projectRoot 项目根（读沿用记录）
     * @param catalog     技能清单；为 null 时（单测 / 旧装配）一律不用技能
     */
    public static Plan plan(String requested, Path projectRoot, SkillCatalog catalog) {
        var binding = ProjectWorkflowBindingService.readStored(projectRoot).orElse(null);
        if (binding != null && requested == null) {
            var skill = ProjectWorkflowBindingService.requireCatalogSkill(binding, catalog);
            return new Plan(Mode.KEPT, skill, List.of(skill)).withBinding(binding, true);
        }
        if (CreateRequest.SKILL_NONE.equals(requested)) return Plan.none().withBinding(binding, false);
        if (catalog == null) {
            if (binding != null) throw ProjectWorkflowBindingService.unavailable("技能清单不可用，无法执行本轮指定的技能安排");
            return Plan.none();
        }
        List<SkillCatalog.AvailableSkill> enabled;
        try {
            enabled = catalog.enabled();
        } catch (RuntimeException failure) {
            if (binding != null) throw ProjectWorkflowBindingService.unavailable("技能清单暂时不可用，请重试本轮技能选择");
            log.warn("读取技能清单失败，本轮不列技能：{}", failure.getMessage());
            return Plan.none();
        }
        if (requested != null && !CreateRequest.SKILL_AUTO.equals(requested)) {
            var forced = enabled.stream().filter(s -> s.id().equals(requested)).findFirst();
            if (forced.isPresent()) return new Plan(Mode.FORCED, forced.get(), List.of(forced.get())).withBinding(binding, false);
            if (binding != null) throw new ApiException(HttpStatus.CONFLICT, "skill_unavailable", "本轮指定的技能已停用或不存在，请重新选择");
            log.info("指定的技能 {} 已停用或不存在，本轮按自动处理", requested);
        }
        /* 只有「不带字段」才沿用：用户在输入框显式选了「自动」，就是要重新按需求匹配（第九轮 F1）。 */
        if (requested == null) {
            Choice previous = readChoice(projectRoot).orElse(null);
            if (previous != null && CreateRequest.SKILL_NONE.equals(previous.skillId())) return Plan.none();
            if (previous != null) {
                var kept = enabled.stream().filter(s -> s.id().equals(previous.skillId())).findFirst();
                if (kept.isPresent()) return new Plan(Mode.KEPT, kept.get(), List.of(kept.get()));
            }
        }
        if (enabled.isEmpty()) return Plan.none().withBinding(binding, false);
        return new Plan(Mode.AUTO, null, enabled.size() > MAX_LISTED ? enabled.subList(0, MAX_LISTED) : enabled)
                .withBinding(binding, false);
    }

    /**
     * 把清单里的技能原文复制进工作副本。复制失败的技能从清单里去掉（Agent 看得到却读不到，比看不到更糟）。
     *
     * @return 实际可读的技能
     */
    public static Plan install(Plan plan, Path workspace, SkillCatalog catalog) {
        return install(plan, workspace, catalog, false);
    }

    /**
     * 把清单里的技能原文复制进工作目录。{@code directWorkspace=true} 时工作在真实项目根目录，
     * 绝不覆写项目根目录原有的 {@code skill-guide.md}（仅隔离副本模式才临时替换）。
     */
    public static Plan install(Plan plan, Path workspace, SkillCatalog catalog, boolean directWorkspace) {
        if (!directWorkspace && plan.workflowBinding() != null) replaceLegacyGuide(workspace, plan);
        if (plan.listed().isEmpty() || catalog == null) return plan;
        boolean mandatory = plan.chosen() != null;
        List<SkillCatalog.AvailableSkill> ok = new ArrayList<>();
        for (var skill : plan.listed()) {
            try {
                boolean copied = catalog.copyInto(workspace, skill).isPresent();
                if (copied && mandatory) {
                    Path copiedEntry = workspace.resolve(entry(skill)).normalize();
                    copied = copiedEntry.startsWith(workspace.resolve(SkillCatalog.PROJECT_DIR).normalize())
                            && Files.isRegularFile(copiedEntry, LinkOption.NOFOLLOW_LINKS) && Files.isReadable(copiedEntry);
                }
                if (copied) ok.add(skill);
                else if (mandatory) throw ProjectWorkflowBindingService.unavailable("本轮选定的来源技能原文不可读，请重新导入或更换技能");
                else log.warn("技能 {} 的原文已不在磁盘上，本轮不列出", skill.name());
            } catch (IOException | RuntimeException failure) {
                if (mandatory) throw ProjectWorkflowBindingService.unavailable("本轮选定的来源技能未能完整复制到工作副本，请修复技能包后重试");
                log.warn("技能 {} 复制进工作副本失败，本轮不列出：{}", skill.name(), failure.getMessage());
            }
        }
        if (ok.isEmpty()) return Plan.none().withBinding(plan.workflowBinding(), false);
        SkillCatalog.AvailableSkill chosen = plan.chosen() != null && ok.contains(plan.chosen()) ? plan.chosen() : null;
        if (plan.chosen() != null && chosen == null) return new Plan(Mode.AUTO, null, ok).withBinding(plan.workflowBinding(), false);
        return new Plan(plan.mode(), chosen, ok, plan.recommendation(), plan.workflowBinding(), plan.bindingDefault());
    }

    /** 只替换临时工作副本中的旧映射指引，原项目的指引、源码、视频与历史全部保留。 */
    private static void replaceLegacyGuide(Path workspace, Plan plan) {
        Path guide = workspace.resolve("skill-guide.md");
        if (Files.isSymbolicLink(guide)) throw ProjectWorkflowBindingService.unavailable("工作副本的技能指引路径不安全，已停止本轮制作");
        String selection = plan.mode() == Mode.NONE ? "本轮明确不用技能。"
                : plan.chosen() == null ? "本轮明确自动选择技能，以本轮可用技能清单为准。"
                : "本轮使用「" + cell(plan.chosen().name()) + "」，先完整读取 `" + entry(plan.chosen()) + "`，按来源原文继续。";
        try {
            Files.writeString(guide, "# 当前工作流技能指引\n\n" + selection
                    + "\n\n项目已有默认工作流绑定；旧预设、旧视频类型与 `.fengmotion/skill-sources/` 只保留历史，不能覆盖本轮技能安排。"
                    + "用户原话与后续纠正仍为创作需求的事实来源。\n", StandardCharsets.UTF_8);
        } catch (IOException failure) {
            throw ProjectWorkflowBindingService.unavailable("工作副本的技能指引未能更新，请重试本轮制作");
        }
    }

    /** 技能目录（相对工作副本根，正斜杠）。 */
    static String dir(SkillCatalog.AvailableSkill skill) {
        return SkillCatalog.PROJECT_DIR.resolve(skill.slug()).toString().replace('\\', '/');
    }

    /**
     * SKILL.md 在工作副本里的相对路径 —— 必须与 {@link SkillCatalog#copyInto} 的返回语义一致。
     *
     * <p>导入技能：副本根 {@code .fengmotion/skills/<slug>} 是<a>整包副本</a>，入口为
     * {@code 副本根.resolve(skill.skillPath())}（保留包内子目录，如 skillPath 是 {@code skills/x/SKILL.md}）。</p>
     *
     * <p>内置技能：沿用旧的扁平语义，副本根就是技能目录本身，入口为
     * {@code 副本根.resolve(SKILL.md 文件名)}（内置技能的 skillPath 恒为 {@code <dir>/SKILL.md}）。</p>
     */
    static String entry(SkillCatalog.AvailableSkill skill) {
        if (skill.builtin()) return dir(skill) + "/" + Path.of(skill.skillPath()).getFileName();
        return dir(skill) + "/" + Path.of(skill.skillPath()).toString().replace('\\', '/');
    }

    /**
     * 拼进本轮指令的技能段落。没有技能时为空串。
     *
     * <p>只给清单与「怎么用」，适配约定（提问卡、样帧、模板移植、脚本降级）在 AGENTS.md
     * 「按技能做时的约定」一节，不在这里抄第二份。</p>
     */
    public static String instructionBlock(Plan plan) {
        if (plan == null || plan.listed().isEmpty()) return "";
        StringBuilder out = new StringBuilder("\n\n## 可用技能（FengMotion 内置与用户导入的成熟工作流，原文只读）\n\n");
        if (plan.workflowBinding() != null) {
            out.append(plan.bindingDefault() ? "**本轮严格沿用项目绑定的来源技能。**" : "**本轮显式技能选择只覆盖这一轮，项目默认绑定保持原样。**")
                    .append("下面的技能安排优先于旧 preset、skill-guide.md 与旧工作流的方法；不要被旧映射指引带回旧流程。\n\n");
        }
        switch (plan.mode()) {
            case FORCED -> out.append("用户这一轮**指定**按下面这个技能做：先完整读它的 SKILL.md，再按它的指引读同目录的其他文件，")
                    .append("严格照它的流程推进（本轮做到它要求停下等用户的地方为止）。\n\n");
            case KEPT -> out.append("这个项目此前已选用下面这个技能，本轮**沿用**：先读它的 SKILL.md 和你上一轮按它写下的项目文件")
                    .append("（如需求确认、决定记录），从流程里该到的那一步继续，不要从头再问一遍已经确认过的事。")
                    .append("只有用户这轮明确要求换做法时，才可以不按它做（并在回复里说一句）。\n\n");
            case AUTO -> out.append("下面是可用的技能（标「内置」的是 FengMotion 为本环境写的工作流）。先判断这次的需求是否匹配其中某一个（看名称和描述）：\n")
                    .append("- **匹配** → 读它的 SKILL.md，按它的流程做；并在项目目录写 `").append(USED_FILE)
                    .append("`，内容只有一行：技能目录名（下表「入口」里 `.fengmotion/skills/` 后面那一段）。")
                    /* 第九轮 N-FE-A：提问轮 Agent 常常只问不动工程、也就不写回报文件，首轮就看不到「本轮按哪个技能」 */
                    .append("**一判断匹配就先写这个文件，再做别的**——这一轮只提问、出样帧、不改工程也要写。\n")
                    .append("- **都不匹配** → 不用技能，按 AGENTS.md 的常规方式做，不要写 `").append(USED_FILE).append("`。\n\n");
            default -> { }
        }
        if (plan.mode() == Mode.AUTO && plan.recommendation() != null) {
            var rec = plan.recommendation();
            out.append("**本轮推荐使用「").append(cell(rec.skill().name())).append("」**（").append(cell(rec.reason()))
                    .append("）：入口 `").append(entry(rec.skill())).append("`。照它的流程做，并在 `").append(USED_FILE)
                    .append("` 写 `").append(rec.skill().slug()).append("`。")
                    .append("你可以改用别的技能或不用技能，但必须在 `decisions.md` 写一行理由（为什么推荐的不合适）。\n\n");
        }
        out.append("| 技能 | 一句话描述 | 入口 |\n|---|---|---|\n");
        for (var skill : plan.listed()) {
            out.append("| ").append(cell(skill.name())).append(skill.builtin() ? "（内置）" : "")
                    .append(" | ").append(cell(skill.description()))
                    .append(" | `").append(entry(skill)).append("` |\n");
        }
        out.append("\n以上是本轮主流程选择，不是辅助能力白名单。组件、动画、风格与分析技能仍可通过 `.fengmotion/tools/library.mjs` 检索、读取和组合；")
                .append("借鉴辅助技能不改变主流程绑定，不必为每个辅助技能重新创建项目工作流。\n")
                .append("技能原文在 `.fengmotion/skills/` 下，只读，导入包保留原有目录结构和共享依赖。原生 HTML/Canvas/GSAP 技能按 AGENTS.md 的原生影片分支保留页面、模板与工具，")
                .append("制作源码放 `src/native/`，运行页面放 `public/native/`；其他组件按现有工程结构放进 `src/`。")
                .append("技能写的「工具目录」就是它自己的目录，「输出目录 / 工作区」就是本项目根目录（不要另建 `宣传片/` 这类子目录，")
                .append("它要求写的需求确认、调研笔记等 .md 直接写在项目根目录，下一轮还能读到）。")
                .append("技能的假设与本项目不一致时，按 AGENTS.md「按技能做时的约定」翻译。\n");
        return out.toString();
    }

    /** 表格单元格：去掉换行与竖线。 */
    private static String cell(String text) {
        if (text == null || text.isBlank()) return "—";
        String s = text.replace('|', '／').replaceAll("\\s+", " ").strip();
        return s.length() > 240 ? s.substring(0, 240) + "…" : s;
    }

    /**
     * 本轮实际用的技能，并把选择记到项目里（下一轮沿用）。
     *
     * <p>指定 / 沿用：就是那个技能。自动：读 Agent 写的 {@code skill-used.txt}，只认清单里的目录名；
     * 没写或写错都算「没用技能」。不用：记一笔 none，免得下一轮又沿用旧技能。</p>
     *
     * @param plan        本轮安排（已 install）
     * @param requested   请求里的 skill 字段（区分「用户选了不用」与「清单为空」）
     * @param workspace   工作副本
     * @param projectRoot 项目根
     * @return 实际用的技能；没用时为空
     */
    public static Optional<Used> settle(Plan plan, String requested, Path workspace, Path projectRoot) {
        var rec = plan.recommendation();
        String recName = rec == null ? null : rec.skill().name();
        String recReason = rec == null ? null : rec.reason();
        Used used = switch (plan.mode()) {
            case FORCED -> new Used(plan.chosen().id(), plan.chosen().name(), "forced", plan.chosen().builtin(), null, null);
            case KEPT -> new Used(plan.chosen().id(), plan.chosen().name(), "kept", plan.chosen().builtin(), null, null);
            case AUTO -> readUsed(workspace).flatMap(slug -> plan.listed().stream()
                    .filter(s -> s.slug().equals(slug)).findFirst())
                    .map(s -> new Used(s.id(), s.name(), "auto", s.builtin(), recName, recReason)).orElse(null);
            case NONE -> null;
        };
        if (used == null && rec != null) {
            log.info("自动模式推荐了技能「{}」但 Agent 没有选用（{}）", recName, recReason);
        }
        // 有独立工作流绑定时，单轮 override 和 Agent 回报都不能改变项目默认或旧沿用记录。
        if (plan.workflowBinding() != null) return Optional.ofNullable(used);
        if (used != null) writeChoice(projectRoot, used.id(), used.name());
        else if (CreateRequest.SKILL_NONE.equals(requested)) writeChoice(projectRoot, CreateRequest.SKILL_NONE, null);
        /* 显式「自动」而 Agent 没选技能：清掉旧的沿用记录，下一轮不会又悄悄回到旧技能。 */
        else if (CreateRequest.SKILL_AUTO.equals(requested)) clearChoice(projectRoot);
        return Optional.ofNullable(used);
    }

    /**
     * 项目当前沿用的技能（给输入框显示「沿用：xxx」，契约 skills.md §3.1）。
     *
     * <p>与 {@link #plan} 不带字段时的判定一致：记的技能已停用 / 删除时按自动处理，返回空；
     * 记的是「不用」时返回 none。</p>
     *
     * @param projectRoot 项目根
     * @param catalog     技能清单；为 null 时为空
     * @return 沿用的选择
     */
    public static Optional<Kept> kept(Path projectRoot, SkillCatalog catalog) {
        if (catalog == null) return Optional.empty();
        Choice previous = readChoice(projectRoot).orElse(null);
        if (previous == null) return Optional.empty();
        if (CreateRequest.SKILL_NONE.equals(previous.skillId())) return Optional.of(new Kept(CreateRequest.SKILL_NONE, null));
        try {
            return catalog.enabled().stream().filter(s -> s.id().equals(previous.skillId())).findFirst()
                    .map(s -> new Kept(s.id(), s.name()));
        } catch (RuntimeException failure) {
            return Optional.empty();
        }
    }

    /**
     * 项目当前沿用的选择。
     *
     * @param skillId 技能 id，或 {@code none}
     * @param name    技能名（none 时为 null）
     */
    public record Kept(String skillId, String name) { }

    static void clearChoice(Path projectRoot) {
        try {
            if (projectRoot == null || Files.isSymbolicLink(projectRoot.resolve(".fengmotion"))) return;
            Files.deleteIfExists(projectRoot.resolve(CHOICE));
        } catch (IOException | RuntimeException failure) {
            log.warn("未能清除技能沿用记录：{}", failure.getMessage());
        }
    }

    private static Optional<String> readUsed(Path workspace) {
        Path file = workspace.resolve(USED_FILE);
        try {
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > 1024) return Optional.empty();
            String first = Files.readString(file, StandardCharsets.UTF_8).strip().split("\\R", 2)[0].strip();
            /* 容忍 Agent 写成完整路径或带反引号：只取最后一段。 */
            first = first.replace("`", "").replace('\\', '/');
            if (first.endsWith("/SKILL.md")) first = first.substring(0, first.length() - "/SKILL.md".length());
            String slug = first.contains("/") ? first.substring(first.lastIndexOf('/') + 1) : first;
            return slug.matches("[a-z0-9-]{1,60}") ? Optional.of(slug) : Optional.empty();
        } catch (IOException failure) {
            return Optional.empty();
        }
    }

    /** 项目里记下的选择。 */
    record Choice(String skillId, String name) { }

    static Optional<Choice> readChoice(Path projectRoot) {
        if (projectRoot == null) return Optional.empty();
        Path file = projectRoot.resolve(CHOICE);
        try {
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > 16 * 1024) return Optional.empty();
            JsonNode node = JSON.readTree(Files.readString(file));
            String id = node.path("skillId").asText(null);
            if (id == null || (!CreateRequest.SKILL_NONE.equals(id) && !SkillCatalog.validId(id))) return Optional.empty();
            return Optional.of(new Choice(id, node.path("name").asText(null)));
        } catch (IOException | RuntimeException failure) {
            return Optional.empty();
        }
    }

    static void writeChoice(Path projectRoot, String skillId, String name) {
        try {
            Path file = projectRoot.resolve(CHOICE);
            if (Files.isSymbolicLink(projectRoot.resolve(".fengmotion"))) return;
            Files.createDirectories(file.getParent());
            ObjectNode node = JSON.createObjectNode().put("skillId", skillId);
            if (name != null) node.put("name", name);
            node.put("updatedAt", java.time.Instant.now().toString());
            Path temp = file.resolveSibling("skill-choice.json.tmp");
            Files.writeString(temp, node.toString());
            Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException | RuntimeException failure) {
            log.warn("技能选择未能记进项目（下一轮不会沿用）：{}", failure.getMessage());
        }
    }
}
