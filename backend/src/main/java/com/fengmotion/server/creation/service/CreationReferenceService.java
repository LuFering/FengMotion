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

    private final SemanticIndex semanticIndex;

    String resolveCandidates(Path projectRoot, String intent) {
        String query = searchQuery(projectRoot,intent);
        installTool(projectRoot);
        if (query == null || query.isBlank()) return "";

        List<String> kinds = List.of("technique", "capability", "skill");
        RetrievalResult result;
        try {
            result = semanticIndex.search(query, kinds, 6);
        } catch (RuntimeException failed) {
            log.warn("语义检索异常，本轮不提供候选：{}", failed.getMessage());
            result = RetrievalResult.empty(RetrievalResult.Status.SERVICE_FAILED, query, kinds);
        }

        writeRetrievalLog(projectRoot, result);
        log.info("创作检索：status={} query={} 命中 {} 条 {}", result.status(),
                abbreviate(query, 60), result.hits().size(),
                result.hits().stream().map(hit -> hit.kind() + ":" + hit.id()).toList());

        switch (result.status()) {
            case SERVICE_FAILED -> {
                return toolInstructions()+"""
                        （本轮语义检索不可用：向量服务调用失败。**这不等于「库里没有相关内容」**。
                        你可以自行设计画面，但不要声称查过库、也不要编造库里没有的技法名；
                        如需确认某条技法是否存在，直接去技法库目录查。）
                        """;
            }
            case INDEX_NOT_READY -> {
                return toolInstructions()+"""
                        （本轮语义检索不可用：索引尚未建立。**这不等于「库里没有相关内容」**。
                        可以自行设计画面，但不要声称查过库、也不要编造库里没有的技法名。）
                        """;
            }
            case SUCCESS_NO_MATCH -> {
                return toolInstructions()+"""
                        （本轮已检索技法库与能力库，确实没有相近条目。可以自行设计，
                        但不要凭空引用库里不存在的技法名。）
                        """;
            }
            case DEGRADED_LITERAL_NO_MATCH -> {
                return toolInstructions()+"""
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
        for (var hit : result.hits()) {
            candidates.append("- [").append(hit.kind()).append("] ").append(hit.id())
                    .append(degraded ? "（字面匹配 " : "（相似度 ")
                    .append(String.format("%.2f", hit.score())).append("）：")
                    .append(abbreviate(hit.text(), 160)).append('\n');
        }
        return toolInstructions()+candidates;
    }

    static String searchQuery(Path root,String intent) {
        String current=intent==null?"":intent;
        int skills=current.indexOf("\n\n## 可用技能");if(skills>=0)current=current.substring(0,skills);
        int integrations=current.indexOf("\n\n## 技能接入");if(integrations>=0)current=current.substring(0,integrations);
        String prompt="";try{if(Files.isRegularFile(root.resolve("prompt.original.md")))prompt=Files.readString(root.resolve("prompt.original.md"));}catch(IOException ignored){}
        String query=current.isBlank()?prompt:current;
        // Short follow-up corrections still need the subject and visual context of the original brief.
        if(!current.isBlank()&&current.length()<80&&!prompt.isBlank()&&!current.equals(prompt))query=prompt+"\n"+current;
        return query.length()>4000?query.substring(0,4000):query;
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

                ## 辅助能力检索（不替换主工作流）
                绑定的技能负责主制作流程；组件、动画手法、视觉风格、声音与分析技能仍可按需要检索组合。
                不必为了用库而硬套内容，也不能因为已选工作流而忽略辅助库。检索结果只是候选，先读完整说明和源码再决定。
                本轮工具已放在工作副本，可通过命令工具调用（后端地址自动注入）：
                - 搜索：node .fengmotion/tools/library.mjs search --query "所需的具体画面、动作或风格"
                - 读原文：node .fengmotion/tools/library.mjs read --kind capability --id "命中ID"
                - 读相关源码：同一命令加 --path "返回清单中的相对文件"；nextOffset 非空时加 --offset 继续读。
                - 写入新文件：read加 --out "src/新文件.tsx"，只允许完整文本且不覆盖已有文件；依赖和许可证一并核对。
                - 记录采用：node .fengmotion/tools/library.mjs use --kind capability --id "命中ID" --file "src/实际使用文件.tsx" --reason "用在哪个画面、做了哪些适配"
                kind也支持skill与technique。主流程选定不代表所有辅助技能都兼容：原生Canvas不能直接引用React组件时可以借鉴已读手法，明确写适配方式，不能声称直接使用原组件。
                检索/读取事实由工具写入retrieval-agent-log.md；采用记录写reference-usage.md，属于AI声明加文件存在核验，效果仍需审片。
                没采用则在decisions.md写具体原因。库不可用/缺文件与无匹配不同；不得虚构使用，也不得把“候选已提供”当作“已采用”。

                """;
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
