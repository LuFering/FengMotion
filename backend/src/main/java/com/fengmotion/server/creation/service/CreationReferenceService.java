package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Instant;
import java.util.List;

import org.springframework.stereotype.Service;

import com.fengmotion.server.retrieval.RetrievalResult;
import com.fengmotion.server.retrieval.SemanticIndex;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

@Slf4j
@Service
@RequiredArgsConstructor
public class CreationReferenceService {
    static final String RETRIEVAL_LOG = "retrieval-log.md";

    static final List<String> DEFAULT_KINDS = List.of("capability", "skill", "technique");
    /** 用户本轮选了「不用技能」：外围检索不召回技能，免得模型又按检索到的技能流程去做。 */
    static final List<String> NO_SKILL_KINDS = List.of("capability", "technique");
    static final int DEFAULT_LIMIT = 9;
    /** 叙事/电影/MV 意图特征：通用流未要求数据/卡片/宣传片时，过滤 SaaS 宣传片卡片（shotcraft:*）噪声。 */
    private static final java.util.regex.Pattern NARRATIVE_OR_MV_QUERY = java.util.regex.Pattern.compile(
            "(?i)(?:\\bmv\\b|电影感|叙事|故事|音乐视频|副歌|歌词|歌曲|短片|动画|光影|氛围|雨夜|人物|情感|镜头语言)");
    private static final java.util.regex.Pattern PROMO_OR_DATA_QUERY = java.util.regex.Pattern.compile(
            "(?i)(?<!不像\\s?)(?<!不要\\s?)(?<!别做成\\s?)(?<!不是\\s?)(?<!非\\s?)(?:宣传片|产品介绍|saas|数据可视化|图表|看板|仪表板|柱状图|折线图|logo|品牌开场|卡片|ui\\s*演示|ppt)");
    private static final String STEP_RUN_PREFIX = "## 来源技能步骤运行";
    private static final String DIRECTION_CONTEXT_PREFIX = "## " + DirectionContext.HEADING;

    private final SemanticIndex semanticIndex;
    private static final java.util.regex.Pattern EXCLUDED_STYLE = java.util.regex.Pattern.compile(
            "(?m)^本轮排除风格[：:] *\\[((?:technique|capability):[\\w.:/-]{1,160})\\] *$");

    String resolveCandidates(Path projectRoot, String intent) {
        return resolveCandidates(projectRoot, intent, false);
    }

    String resolveCandidates(Path projectRoot, String intent, boolean skillsOff) {
        String query = searchQuery(projectRoot,intent);
        installTool(projectRoot);
        if (query == null || query.isBlank()) return "";

        List<String> kinds = skillsOff ? NO_SKILL_KINDS : DEFAULT_KINDS;
        java.util.function.Supplier<String> toolInstructions = () -> skillsOff ? noSkillToolInstructions() : toolInstructions();
        RetrievalResult result;
        try {
            result = semanticIndex.search(query, kinds, DEFAULT_LIMIT);
        } catch (RuntimeException failed) {
            log.warn("语义检索异常，本轮不提供候选：{}", failed.getMessage());
            result = RetrievalResult.empty(RetrievalResult.Status.SERVICE_FAILED, query, kinds);
        }
        if (isNativePageProject(projectRoot) && !result.hits().isEmpty()) {
            result = filterHits(result, hit -> !("technique".equals(hit.kind()) && hit.id() != null && hit.id().startsWith("kit-v2-")));
        }
        if (skillsOff && isNarrativeWithoutPromo(query) && !result.hits().isEmpty()) {
            result = filterHits(result, hit -> !("capability".equals(hit.kind()) && hit.id() != null && hit.id().startsWith("shotcraft:")));
        }

        var excluded = EXCLUDED_STYLE.matcher(intent == null ? "" : intent).results()
                .map(match -> match.group(1)).collect(java.util.stream.Collectors.toSet());
        if (!excluded.isEmpty()) {
            result = filterHits(result, hit -> !excluded.contains(hit.kind() + ":" + hit.id()));
        }
        writeRetrievalLog(projectRoot, result);
        log.info("创作检索：status={} query={} 命中 {} 条 {}", result.status(),
                abbreviate(query, 60), result.hits().size(),
                result.hits().stream().map(hit -> hit.kind() + ":" + hit.id()).toList());

        switch (result.status()) {
            case SERVICE_FAILED -> {
                return toolInstructions.get()+"""
                        （本轮语义检索不可用：向量服务调用失败。**这不等于「库里没有相关内容」**。
                        你可以自行设计画面，但不要声称查过库、也不要编造库里没有的技法名；
                        如需确认某条技法是否存在，直接去技法库目录查。）
                        """;
            }
            case INDEX_NOT_READY -> {
                return toolInstructions.get()+"""
                        （本轮语义检索不可用：索引尚未建立。**这不等于「库里没有相关内容」**。
                        可以自行设计画面，但不要声称查过库、也不要编造库里没有的技法名。）
                        """;
            }
            case SUCCESS_NO_MATCH -> {
                return toolInstructions.get()+"""
                        （本轮已检索技法库与能力库，确实没有相近条目。可以自行设计，
                        但不要凭空引用库里不存在的技法名。）
                        """;
            }
            case DEGRADED_LITERAL_NO_MATCH -> {
                return toolInstructions.get()+"""
                        （本轮语义检索不可用，改用索引原文做字面匹配，也没有结果。
                        **这不等于「库里没有相关内容」** —— 字面匹配不懂同义词，
                        「眩晕感」搜不到「多莉变焦」属于正常。可以自行设计画面，
                        但不要声称查过库、也不要编造库里没有的技法名。）
                        """;
            }
            case DEGRADED_LITERAL_WITH_HITS -> {
            }
            default -> {
            }
        }

        boolean degraded = result.status() == RetrievalResult.Status.DEGRADED_LITERAL_WITH_HITS;
        StringBuilder candidates = new StringBuilder();
        if (degraded) {
            candidates.append("""
                    下面是从技法库与能力库召回的字面匹配条目（**本轮语义检索不可用，
                    这些只是原文里出现了相近的词，不代表语义相关**）：
                    请自行判断是否真的贴合本轮需求，宁可不采用也不要硬套；
                    不要编造库里没有的技法。
                    完整检索记录见项目目录的 %s。
                    """.formatted(RETRIEVAL_LOG));
        } else {
            candidates.append("""
                    下面是从技法库与能力库按这一轮需求召回的相关条目（不是用户指定，是可选参考）：
                    用得上就照着做或借鉴，用不上就别硬套；不要编造库里没有的技法。
                    完整检索记录见项目目录的 %s。
                    """.formatted(RETRIEVAL_LOG));
        }
        candidates.append("相似度仅反映检索相关性。未指定画风时不能将最高分风格当作用户要求，用户指定的方向与排除项优先。\n");
        for (var hit : result.hits()) {
            candidates.append("- [").append(hit.kind()).append("] ").append(hit.id())
                    .append(degraded ? "（字面匹配 " : "（相似度 ")
                    .append(String.format("%.2f", hit.score())).append("）：")
                    .append(abbreviate(hit.text(), 160)).append('\n');
        }
        return toolInstructions.get()+candidates;
    }

    static String searchQuery(Path root,String intent) {
        String current=intent==null?"":intent;
        for (String marker : List.of("\n\n## 可用技能", "\n\n## 技能接入", "\n\n必须满足的具体项", "\n\n本轮仅修改工作稿",
                "\n你当前直接在项目根目录工作", "\n本轮在独立工作稿副本中执行")) {
            int cut = current.indexOf(marker);
            if (cut >= 0) current = current.substring(0, cut);
        }
        String prompt="";try{if(Files.isRegularFile(root.resolve("prompt.original.md")))prompt=Files.readString(root.resolve("prompt.original.md"));}catch(IOException ignored){}
        // 续接提问轮外层可能包着「## 本会话此前的方向沟通」，先剥出「## 用户本轮的回答」正文再继续脱壳
        if (current.stripLeading().startsWith(DIRECTION_CONTEXT_PREFIX)) {
            current = extractDirectionCurrentAnswer(current);
        }
        // 多步来源技能步骤包装了大量系统指引，直接拿去检索会严重污染向量查询（召回无关卡片）；
        // 剥离步骤模板外壳，只提取用户真实创意需求与本步用户要求。
        if (current.stripLeading().startsWith(STEP_RUN_PREFIX)) {
            String stepUser = extractLabeledSection(current, "用户这一步的要求：");
            String originalBrief = extractLabeledSection(current, "本流程最初的用户要求：");
            String baseBrief = !prompt.isBlank() ? prompt.strip() : originalBrief;
            if (!baseBrief.isBlank() && !stepUser.isBlank() && !baseBrief.equals(stepUser)) {
                current = baseBrief + "\n" + stepUser;
            } else if (!baseBrief.isBlank()) {
                current = baseBrief;
            } else {
                current = stepUser;
            }
        }
        if (EXCLUDED_STYLE.matcher(current).find()) current = EXCLUDED_STYLE.matcher(current).replaceAll("").strip();
        if (EXCLUDED_STYLE.matcher(prompt).find()) prompt = EXCLUDED_STYLE.matcher(prompt).replaceAll("").strip();
        String query=current.isBlank()?prompt:current;
        // Short follow-up corrections still need the subject and visual context of the original brief.
        if(!current.isBlank()&&current.length()<80&&!prompt.isBlank()&&!current.equals(prompt))query=prompt+"\n"+current;
        return query.length()>4000?query.substring(0,4000):query;
    }

    private static String extractDirectionCurrentAnswer(String text) {
        String marker = "## 用户本轮的回答\n\n";
        int idx = text.indexOf(marker);
        if (idx < 0) return "";
        String tail = text.substring(idx + marker.length());
        for (String suffix : List.of("\n\n用户已经回答了方向", "\n\n把本轮回答和最初需求")) {
            int cut = tail.indexOf(suffix);
            if (cut >= 0) tail = tail.substring(0, cut);
        }
        return tail.strip();
    }

    private static String extractLabeledSection(String text, String label) {
        int start = text.indexOf(label);
        if (start < 0) return "";
        int contentStart = start + label.length();
        int end = text.indexOf("\n\n", contentStart);
        String raw = end >= 0 ? text.substring(contentStart, end) : text.substring(contentStart);
        // 防止单换行紧跟下一字段标签时串行
        for (String marker : List.of("\n本流程最初的用户要求：", "\n项目中已有的用户上传素材", "\n前几步", "\n后面的步骤", "\n来源：")) {
            int cut = raw.indexOf(marker);
            if (cut >= 0) raw = raw.substring(0, cut);
        }
        return raw.strip();
    }

    static boolean isNativePageProject(Path root) {
        return com.fengmotion.server.project.service.ProjectDirectoryService.isNativeSkillProject(root);
    }

    static boolean isNarrativeWithoutPromo(String query) {
        return query != null && NARRATIVE_OR_MV_QUERY.matcher(query).find() && !PROMO_OR_DATA_QUERY.matcher(query).find();
    }

    private static RetrievalResult filterHits(RetrievalResult result, java.util.function.Predicate<SemanticIndex.Hit> keep) {
        List<SemanticIndex.Hit> compatible = result.hits().stream().filter(keep).toList();
        if (compatible.size() == result.hits().size()) return result;
        RetrievalResult.Status status = compatible.isEmpty()
                ? (result.status() == RetrievalResult.Status.DEGRADED_LITERAL_WITH_HITS
                        ? RetrievalResult.Status.DEGRADED_LITERAL_NO_MATCH
                        : RetrievalResult.Status.SUCCESS_NO_MATCH)
                : result.status();
        return new RetrievalResult(status, result.query(), result.kinds(), compatible);
    }
    /** 只安装 `.fengmotion/tools/library.mjs`，不做检索：外部技能流程跳过召回时，技能说明里仍可按需调用该工具。 */
    void ensureTool(Path root) {
        installTool(root);
    }

    private void installTool(Path root) {
        try {
            Path dir=root.resolve(".fengmotion/tools");
            if(Files.isSymbolicLink(root.resolve(".fengmotion"))||Files.isSymbolicLink(dir))throw new IOException("unsafe path");
            Files.createDirectories(dir);Path tool=dir.resolve("library.mjs");if(Files.isSymbolicLink(tool))throw new IOException("unsafe tool");
            try(var input=getClass().getResourceAsStream("/creation-tools/library.mjs")) {
                if(input==null)throw new IOException("missing tool");Files.copy(input,tool,java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            }
        }catch(IOException failure){throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.INTERNAL_SERVER_ERROR,"retrieval_tool_unavailable","本轮素材检索工具未能准备，未开始制作");}
    }
    static String toolInstructions() {
        return """

                ## 可选辅助能力库（按需使用，不替代主工作流）
                主制作流程与画风选择一律以本轮选定技能（`SKILL.md`）和用户要求为准。
                当你确实需要参考视觉风格配方（`capability`）、动效规范（`skill`）或镜头技法（`technique`）时，可按需使用工作目录里的检索工具；如果当前轮次只需分析素材、确认需求或选定技能本身已给出明确画法与范例，无需为查库而查库，也不要在单张样图上低效空转：
                - 按关键词搜索：`node .fengmotion/tools/library.mjs search --kinds capability,skill --query "中英文视觉、光影或动效关键词"`
                - 读取条目与实现文件：`node .fengmotion/tools/library.mjs read --kind capability --id "命中ID"`（可用 `--path "清单中的相对文件"` 精读源码，支持 `--offset` 分页）
                - 写入新文件：`read` 加 `--out "src/新文件.tsx"`（只允许完整文本且不覆盖已有文件）
                - 实际采用时记录：`node .fengmotion/tools/library.mjs use --kind capability --id "命中ID" --file "实际使用文件" --reason "借鉴点与适配说明"`
                `kind` 支持 `capability`、`skill` 与 `technique`。如实际采用请如实记录，未采用无需强行补登，不得虚构使用。

                """;
    }

    /** 本轮不用技能时的工具说明：只搜风格配方与镜头技法，不读技能流程。按原文替换，改 {@link #toolInstructions()} 措辞时同步这里（有测试兜底）。 */
    static String noSkillToolInstructions() {
        return toolInstructions()
                .replace("主制作流程与画风选择一律以本轮选定技能（`SKILL.md`）和用户要求为准。",
                        "主制作流程以 AGENTS.md 与用户要求为准。")
                .replace("、动效规范（`skill`）", "")
                .replace("--kinds capability,skill", "--kinds capability,technique")
                .replace("`kind` 支持 `capability`、`skill` 与 `technique`。",
                        "用户本轮选了「不用技能」：只检索 `capability` 与 `technique`，不要读取或套用 `skill` 的制作流程。");
    }

    private void writeRetrievalLog(Path projectRoot, RetrievalResult result) {
        StringBuilder content = new StringBuilder();
        content.append("\n## ").append(Instant.now()).append('\n')
                .append("- 状态：`").append(result.status()).append("`（")
                .append(switch (result.status()) {
                    case SUCCESS_WITH_HITS -> "检索成功，有候选";
                    case SUCCESS_NO_MATCH -> "检索成功，无相近条目";
                    case DEGRADED_LITERAL_WITH_HITS -> "语义检索不可用，改为索引原文字面匹配，有候选";
                    case DEGRADED_LITERAL_NO_MATCH -> "语义检索不可用，字面匹配也没有结果";
                    case INDEX_NOT_READY -> "索引未就绪，本轮没有真正比对过内容";
                    case SERVICE_FAILED -> "向量服务调用失败，且无可做字面匹配的原文";
                })
                .append("）\n")
                .append("- 查询：").append(oneLine(result.query())).append('\n')
                .append("- 范围：").append(result.kinds() == null || result.kinds().isEmpty()
                        ? "全部" : String.join("、", result.kinds())).append('\n');
        if (result.hits().isEmpty()) {
            content.append("- 命中：无\n");
        } else {
            content.append("- 命中：\n");
            boolean literal = result.status() == RetrievalResult.Status.DEGRADED_LITERAL_WITH_HITS;
            for (var hit : result.hits()) {
                content.append("  - `").append(hit.kind()).append(':').append(hit.id()).append("` 段")
                        .append(hit.chunk()).append(literal ? " 字面匹配 " : " 相似度 ")
                        .append(String.format("%.3f", hit.score()))
                        .append("：").append(oneLine(abbreviate(hit.text(), 200))).append('\n');
            }
        }
        try {
            Path logFile = projectRoot.resolve(RETRIEVAL_LOG);
            boolean fresh = !Files.isRegularFile(logFile);
            Files.writeString(logFile,
                    (fresh ? "# 检索记录\n\n由后端在每次创作前自动追加：本文件只记录系统检索事实。\n"
                            + "agent 是否采用、为何不用，见 decisions.md。\n" : "")
                            + content,
                    StandardOpenOption.CREATE, StandardOpenOption.APPEND);
        } catch (IOException failed) {
            log.warn("写入检索记录失败（不影响创作）：{}", failed.getMessage());
        }
    }

    private String readPrompt(Path projectRoot) {
        try {
            Path file = projectRoot.resolve("prompt.original.md");
            return Files.isRegularFile(file) ? Files.readString(file) : "";
        } catch (IOException unreadable) {
            return "";
        }
    }

    private static String oneLine(String text) {
        return text == null ? "" : text.replaceAll("\\s+", " ").trim();
    }

    private static String abbreviate(String text, int max) {
        if (text == null) return "";
        String flat = text.replace('\n', ' ').strip();
        return flat.length() <= max ? flat : flat.substring(0, max) + "…";
    }
}
