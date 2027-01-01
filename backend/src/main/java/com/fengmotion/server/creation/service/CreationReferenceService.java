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
    private static final String STEP_RUN_PREFIX = "## 来源技能步骤运行";
    private static final String DIRECTION_CONTEXT_PREFIX = "## " + DirectionContext.HEADING;

    private final SemanticIndex semanticIndex;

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
        writeRetrievalLog(projectRoot, result);
        log.info("创作检索：status={} query={} 命中 {} 条 {}", result.status(),
                abbreviate(query, 60), result.hits().size(),
                result.hits().stream().map(hit -> hit.kind() + ":" + hit.id()).toList());

        switch (result.status()) {
            case SERVICE_FAILED, INDEX_NOT_READY, SUCCESS_NO_MATCH, DEGRADED_LITERAL_NO_MATCH -> {
                return "";
            }
            case DEGRADED_LITERAL_WITH_HITS -> {
            }
            default -> {
            }
        }

        boolean degraded = result.status() == RetrievalResult.Status.DEGRADED_LITERAL_WITH_HITS;
        StringBuilder candidates = new StringBuilder();
        if (degraded) {
            candidates.append("可选参考（字面匹配，仅供参考，完整记录见 %s）：\n".formatted(RETRIEVAL_LOG));
        } else {
            candidates.append("可选参考（按本轮需求召回，完整记录见 %s）：\n".formatted(RETRIEVAL_LOG));
        }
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
        for (String marker : List.of("\n\n## 默认工作流", "\n\n## 可用技能", "\n\n## 技能接入", "\n\n本轮不渲染整片 MP4", "\n\n本轮仅修改工作稿",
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
        return "\n可按需用 `.fengmotion/tools/library.mjs` 查阅组件、动效和风格参考，不替代主工作流。\n";
    }

    static String noSkillToolInstructions() {
        return "\n本轮不用技能。可选参考：`.fengmotion/tools/library.mjs`（capability、technique）。\n";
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
