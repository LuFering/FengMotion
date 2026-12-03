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
    static final int DEFAULT_LIMIT = 9;
    private static final String STEP_RUN_PREFIX = "## 来源技能步骤运行";
    private static final String DIRECTION_CONTEXT_PREFIX = "## " + DirectionContext.HEADING;

    private final SemanticIndex semanticIndex;

    String resolveCandidates(Path projectRoot, String intent) {
        String query = searchQuery(projectRoot,intent);
        installTool(projectRoot);
        if (query == null || query.isBlank()) return "";

        List<String> kinds = DEFAULT_KINDS;
        RetrievalResult result;
        try {
            result = semanticIndex.search(query, kinds, DEFAULT_LIMIT);
        } catch (RuntimeException failed) {
            log.warn("语义检索异常，本轮不提供候选：{}", failed.getMessage());
            result = RetrievalResult.empty(RetrievalResult.Status.SERVICE_FAILED, query, kinds);
        }
        if (isNativePageProject(projectRoot) && !result.hits().isEmpty()) {
            List<SemanticIndex.Hit> compatible = result.hits().stream()
                    .filter(hit -> !("technique".equals(hit.kind()) && hit.id() != null && hit.id().startsWith("kit-v2-")))
                    .toList();
            if (compatible.size() != result.hits().size()) {
                RetrievalResult.Status status = compatible.isEmpty()
                        ? (result.status() == RetrievalResult.Status.DEGRADED_LITERAL_WITH_HITS
                                ? RetrievalResult.Status.DEGRADED_LITERAL_NO_MATCH
                                : RetrievalResult.Status.SUCCESS_NO_MATCH)
                        : result.status();
                result = new RetrievalResult(status, result.query(), result.kinds(), compatible);
            }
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
        if (root == null) return false;
        if (Files.isRegularFile(root.resolve("mv/index.html"))) return true;
        Path integrationsDir = root.resolve(".fengmotion/integrations");
        if (!Files.isDirectory(integrationsDir)) return false;
        try (var stream = Files.list(integrationsDir)) {
            return stream.filter(p -> p.getFileName().toString().endsWith(".json") && Files.isRegularFile(p))
                    .anyMatch(p -> {
                        try {
                            String raw = Files.readString(p);
                            return raw.contains("\"native-page\"");
                        } catch (IOException ignored) {
                            return false;
                        }
                    });
        } catch (IOException ignored) {
            return false;
        }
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

                ## 辅助能力检索（视觉风格、动效与组件库，不替换主工作流）
                绑定的技能负责主制作流程；平台能力库（370+ 套成熟视觉风格配方 `capability`、动效与设计规范 `skill`、镜头技法 `technique`）必须真正检索并用进画面。
                **硬要求（先读源码再动笔，禁止事后补登）**：
                1. **双语查库 + 精读 `demo/` 实现源码**：能力库大量高质感视觉配方（`lemo:*`、`scene:*`、`shotcraft:*`）以英文编写，调用 `search` 时请同时带中英文视觉关键词（如 `"cinematic night rain neon silhouette 深夜都市 雨夜 电影感"`）；命中后**不能只读 `STYLE.md` 文字简介**，须查看返回的 `files` 清单并用 `--path` 精读 `demo/` 下的实际渲染源码/shader/滤镜实现（光影算法、色彩比例、纹理噪点、景深与镜头语法），**严禁先写完画面再事后补跑 `read` + `use`（工具会核对读取时间与文件修改时间并拦截补登）**。
                2. **代码绘制不等于简陋 2D 积木人**：在纯代码绘制前提下，优先发挥 WebGL / Three.js / Canvas Shader / 体积光与雨滴反光 / 高精细分层 SVG 构图等成熟代码工艺，不要轻易放弃库里的 WebGL/Shader 退回几十行 `fillRect`；**构图上优先用电影感中近景、特写、前景景深遮挡与大光比剪影（如雨滴玻璃前的手与手机冷光、伞沿下的侧脸轮廓、湿地面倒影中的脚步），避开纯代码最容易显简陋的「远景全景双人站桩」**；画人物必须具备真实头颈肩倾角、飘动发丝、大衣折角与手臂自然弯曲，严禁矩形大衣块 + 直线火柴腿 + 正圆头。
                3. **视觉底线与打磨预算**：方向样图/探索帧每张最多做 2–3 轮聚焦打磨，严禁低效空转几十轮；审图自检必须守住底线——不得出现双脚悬空的保龄球/柱状剪影、火柴棍腿、等宽火柴盒楼群、纯色圆贴片月亮或看不出意图的凌乱一笔画；若某方向 2 轮内无法达到电影海报级构图与光影层次，立刻换用能力库里更成熟的视觉配方，绝不凑数交差。
                本轮工具已放在工作副本，可通过命令工具调用（后端地址自动注入）：
                - 按视觉风格/动效搜索：node .fengmotion/tools/library.mjs search --kinds capability,skill --query "中英文题材、画风、光影或动效关键词"
                - 读原文（先看配方与文件清单）：node .fengmotion/tools/library.mjs read --kind capability --id "命中ID"
                - 读相关源码/规范：同一命令加 --path "返回清单中的相对文件"；nextOffset 非空时加 --offset 继续读。
                - 写入新文件：read加 --out "src/新文件.tsx"，只允许完整文本且不覆盖已有文件；依赖和许可证一并核对。
                - 记录采用：node .fengmotion/tools/library.mjs use --kind capability --id "命中ID" --file "实际使用文件（如 sketches/01/direction.html 或 mv/index.html）" --reason "借鉴了哪些色彩/材质/构图/动效手法、做了哪些适配"
                kind也支持skill与technique。检索/读取事实由工具写入retrieval-agent-log.md；采用记录写reference-usage.md，属于AI声明加文件存在核验，效果仍需审片。
                确无匹配或未采用须在decisions.md写具体检索词与未采用原因。不得虚构使用，也不得把“候选已提供”当作“已采用”。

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
