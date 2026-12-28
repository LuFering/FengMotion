package com.fengmotion.server.project.service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.store.ProjectRepository;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * 项目环境上下文注入服务（0.2.2 第一阶段：只读静态快照注入）。
 *
 * <p>将用户显式授权的外部环境（产品界面源码、Blender 3D 场景、代码库或自定义参考目录）
 * 提取为只读快照，落盘到 {@code <projectRoot>/environment/<envId>/}（含 {@code ENV_MANIFEST.md}
 * 与精选 {@code files/}），元数据索引保存在 {@code .fengmotion/environments/index.json}。</p>
 *
 * <p>安全与隔离边界：</p>
 * <ul>
 *   <li>{@code environment/} 不进入 {@code ProjectSourceLayout} 源码指纹与 Remotion 打包拷贝；</li>
 *   <li>跳过所有符号链接，严格校验目标路径边界；</li>
 *   <li>对外 {@code displaySource} 与 {@code ENV_MANIFEST.md} 不暴露包含操作系统用户名的本机绝对路径；</li>
 *   <li>本机缺少可选外部 CLI（如 {@code blender}）时如实记录 {@code warnings} 与 {@code capabilities}，不伪造场景树。</li>
 * </ul>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class ProjectEnvironmentService {

    public static final String ENV_DIR = "environment";
    public static final String META_INDEX_REL = ".fengmotion/environments/index.json";
    public static final String BRIEF_FILE = "environment-in-use.md";

    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final Pattern ENV_ID_PATTERN = Pattern.compile("^[a-z0-9][a-z0-9_-]{0,47}$");
    private static final Pattern CSS_VAR_PATTERN = Pattern.compile("(--[a-zA-Z][a-zA-Z0-9_-]{1,48})\\s*:\\s*([^;}{\\n]{1,80})");

    private static final Set<String> VALID_KINDS = Set.of("auto", "product-ui", "blender", "codebase", "custom");
    private static final Set<String> IGNORED_DIRS = Set.of(
            "node_modules", ".git", "dist", "build", "target", ".cache", ".remotion",
            "coverage", "tests", "__tests__", "fx-original", "renders", ".fengmotion",
            "environment", "backups", "out", ".next", ".nuxt", ".venv", "__pycache__",
            "electron", "release", "releases", "workflow-v0.1.1"
    );
    private static final Set<String> TEXT_EXTENSIONS = Set.of(
            ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css", ".scss", ".less",
            ".html", ".svg", ".json", ".md", ".txt", ".py", ".yaml", ".yml", ".toml",
            ".xml", ".java", ".rs", ".go", ".glsl", ".wgsl", ".vue", ".svelte"
    );
    private static final List<String> UI_PRIORITY_KEYWORDS = List.of(
            "app", "layout", "sidebar", "topbar", "titlebar", "island", "dynamic",
            "home", "composer", "modelcapsule", "model-capsule", "workbench",
            "monitor", "stage", "livestage", "liveedit", "timeline", "rows",
            "bot", "workflow", "token", "brand", "theme", "index.css"
    );

    private static final int DEFAULT_MAX_FILES = 60;
    private static final int HARD_MAX_FILES = 120;
    private static final long MAX_SINGLE_FILE_BYTES = 128 * 1024L;
    private static final long MAX_TOTAL_BYTES = 1536 * 1024L;
    private static final int MAX_SCAN_ENTRIES = 12_000;
    private static final int MAX_DESIGN_TOKENS = 40;
    private static final int BLENDER_TIMEOUT_SECONDS = 25;

    private final ProjectRepository projects;

    /** 请求体：探测外部环境。 */
    public record ProbeRequest(String sourcePath, String kind) {}

    /** 请求体：注入新环境。 */
    public record InjectRequest(
            String sourcePath,
            String name,
            String kind,
            String note,
            List<String> includePaths,
            Integer maxFiles
    ) {}

    /** 探测响应（不包含完整本机绝对路径）。 */
    public record ProbeResult(
            boolean exists,
            boolean isDirectory,
            String displaySource,
            String suggestedName,
            String detectedKind,
            String effectiveKind,
            String summary,
            Map<String, Object> capabilities,
            List<String> warnings,
            int estimatedFiles
    ) {}

    /** 对外返回的已注入环境条目（sourcePath 脱敏，仅返回 displaySource）。 */
    public record EnvironmentView(
            String id,
            String name,
            String kind,
            String detectedKind,
            String displaySource,
            String note,
            List<String> includePaths,
            int maxFiles,
            int fileCount,
            long totalBytes,
            String manifestPath,
            String summary,
            List<String> designTokens,
            Map<String, Object> capabilities,
            List<String> warnings,
            String createdAt,
            String syncedAt
    ) {}

    /** 列表响应。 */
    public record ListResponse(List<EnvironmentView> items) {}

    /** 存储在 .fengmotion/environments/index.json 的内部记录（保留 sourcePath 供刷新同步）。 */
    public record StoredRecord(
            String id,
            String name,
            String kind,
            String detectedKind,
            String sourcePath,
            String displaySource,
            String note,
            List<String> includePaths,
            int maxFiles,
            int fileCount,
            long totalBytes,
            String manifestPath,
            String summary,
            List<String> designTokens,
            Map<String, Object> capabilities,
            List<String> warnings,
            String createdAt,
            String syncedAt
    ) {
        EnvironmentView toView() {
            return new EnvironmentView(
                    id, name, kind, detectedKind, displaySource, note,
                    includePaths == null ? List.of() : includePaths,
                    maxFiles, fileCount, totalBytes, manifestPath, summary,
                    designTokens == null ? List.of() : designTokens,
                    capabilities == null ? Map.of() : capabilities,
                    warnings == null ? List.of() : warnings,
                    createdAt, syncedAt
            );
        }
    }

    private record Candidate(Path file, String relPath, long size, int score) {}

    private record ExtractionOutput(
            int fileCount,
            long totalBytes,
            String summary,
            List<String> designTokens,
            Map<String, Object> capabilities,
            List<String> warnings
    ) {}

    public ListResponse list(String projectId) {
        Path root = projectRoot(projectId);
        List<StoredRecord> records = readIndex(root);
        return new ListResponse(records.stream().map(StoredRecord::toView).toList());
    }

    public ProbeResult probe(String sourcePathRaw, String requestedKindRaw) {
        Path source = validateSourcePath(sourcePathRaw);
        String requestedKind = normalizeKind(requestedKindRaw);
        boolean isDir = Files.isDirectory(source, LinkOption.NOFOLLOW_LINKS);
        String detected = detectKind(source, isDir);
        String effective = "auto".equals(requestedKind) ? detected : requestedKind;
        List<String> warnings = new ArrayList<>();
        Map<String, Object> capabilities = new LinkedHashMap<>();
        int estimated = 0;

        if ("blender".equals(effective)) {
            boolean hasBlender = findBlenderBinary() != null;
            capabilities.put("blenderCli", hasBlender);
            List<Path> blends = findBlendFiles(source, isDir);
            capabilities.put("blendFileCount", blends.size());
            if (!hasBlender) {
                warnings.add("未检测到本机 Blender CLI，仅会登记 .blend 文件清单与同目录辅助参考文件。");
            }
            if (blends.isEmpty()) {
                warnings.add("未在目标路径中发现 .blend 文件，请确认是否为 Blender 场景目录或文件。");
            }
            estimated = blends.size() + (isDir ? Math.min(20, scanCandidates(source, "blender", List.of(), DEFAULT_MAX_FILES).size()) : 0);
        } else {
            List<Candidate> cands = scanCandidates(source, effective, List.of(), DEFAULT_MAX_FILES);
            estimated = cands.size();
            capabilities.put("extractableFiles", estimated);
            if ("product-ui".equals(effective)) {
                capabilities.put("designTokenExtraction", true);
            }
            if (estimated == 0) {
                warnings.add("目标路径下未发现可提取的文本/源码/配置文件。");
            }
        }

        String summary = switch (effective) {
            case "product-ui" -> "识别为产品界面 / 前端项目，将精选设计 token、全局样式与核心界面组件源码。";
            case "blender" -> "识别为 Blender 3D 场景环境，支持提取场景结构、相机/灯光/材质参数与参考文档。";
            case "codebase" -> "识别为代码仓库，将提取 README、顶层配置与精选核心模块。";
            default -> "通用参考环境，将提取目录内的文本、配置与文档文件。";
        };

        return new ProbeResult(
                true, isDir, sanitizeDisplaySource(source), suggestName(source, effective),
                detected, effective, summary, capabilities, warnings, estimated
        );
    }

    public EnvironmentView inject(String projectId, InjectRequest request) {
        if (request == null || request.sourcePath() == null || request.sourcePath().isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "请填写要注入的外部环境路径");
        }
        Path root = projectRoot(projectId);
        Path source = validateSourcePath(request.sourcePath());
        if (source.equals(root.toAbsolutePath().normalize())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "不能把当前项目自身作为外部环境注入");
        }
        boolean isDir = Files.isDirectory(source, LinkOption.NOFOLLOW_LINKS);
        String requestedKind = normalizeKind(request.kind());
        String detected = detectKind(source, isDir);
        String effectiveKind = "auto".equals(requestedKind) ? detected : requestedKind;
        String displaySource = sanitizeDisplaySource(source);
        String name = sanitizeName(request.name(), suggestName(source, effectiveKind));
        String note = sanitizeNote(request.note());
        List<String> includePaths = sanitizeIncludePaths(request.includePaths());
        int maxFiles = normalizeMaxFiles(request.maxFiles());
        String envId = generateEnvId(effectiveKind, readIndex(root));
        String now = Instant.now().toString();

        Path envDir = safeEnvDir(root, envId);
        ExtractionOutput output = extractInto(envId, name, effectiveKind, displaySource, note, source, isDir,
                includePaths, maxFiles, now, envDir);

        StoredRecord record = new StoredRecord(
                envId, name, effectiveKind, detected, source.toString(), displaySource, note,
                includePaths, maxFiles, output.fileCount(), output.totalBytes(),
                ENV_DIR + "/" + envId + "/ENV_MANIFEST.md",
                output.summary(), output.designTokens(), output.capabilities(), output.warnings(),
                now, now
        );

        List<StoredRecord> records = new ArrayList<>(readIndex(root));
        records.add(record);
        writeIndex(root, records);
        return record.toView();
    }

    public EnvironmentView refresh(String projectId, String envId) {
        validateEnvId(envId);
        Path root = projectRoot(projectId);
        List<StoredRecord> records = new ArrayList<>(readIndex(root));
        int idx = -1;
        for (int i = 0; i < records.size(); i++) {
            if (records.get(i).id().equals(envId)) {
                idx = i;
                break;
            }
        }
        if (idx < 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "未找到指定的环境记录");
        }
        StoredRecord old = records.get(idx);
        Path source = validateSourcePath(old.sourcePath());
        boolean isDir = Files.isDirectory(source, LinkOption.NOFOLLOW_LINKS);
        String detected = detectKind(source, isDir);
        String now = Instant.now().toString();
        Path envDir = safeEnvDir(root, envId);
        ExtractionOutput output = extractInto(envId, old.name(), old.kind(), old.displaySource(), old.note(),
                source, isDir, old.includePaths(), old.maxFiles(), now, envDir);

        StoredRecord updated = new StoredRecord(
                old.id(), old.name(), old.kind(), detected, old.sourcePath(), old.displaySource(),
                old.note(), old.includePaths(), old.maxFiles(), output.fileCount(), output.totalBytes(),
                ENV_DIR + "/" + envId + "/ENV_MANIFEST.md",
                output.summary(), output.designTokens(), output.capabilities(), output.warnings(),
                old.createdAt(), now
        );
        records.set(idx, updated);
        writeIndex(root, records);
        return updated.toView();
    }

    public void remove(String projectId, String envId) {
        validateEnvId(envId);
        Path root = projectRoot(projectId);
        List<StoredRecord> records = new ArrayList<>(readIndex(root));
        boolean removed = records.removeIf(r -> r.id().equals(envId));
        if (!removed) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "未找到指定的环境记录");
        }
        writeIndex(root, records);
        Path envDir = safeEnvDir(root, envId);
        deleteRecursivelyQuietly(envDir);
    }

    /**
     * 供 Agent 创作流程读取已注入环境的只读上下文摘要（无环境时返回空字符串）。
     */
    public static String buildPromptBrief(Path projectRoot) {
        if (projectRoot == null) return "";
        List<StoredRecord> records = readIndex(projectRoot);
        if (records.isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        sb.append("# 已注入的外部环境上下文（只读）\n\n");
        sb.append("用户已显式授权下列外部环境作为本项目创作参考，请将其视为**只读蓝本**：\n");
        sb.append("- **禁止**从视频工程 `src/` 直接 `import` `environment/` 下的代码；\n");
        sb.append("- 请先阅读对应环境的 `ENV_MANIFEST.md`，理解真实界面布局、文案、设计 token、物体层级或模块结构，再用 Remotion 制作帧驱动的可操控演绎画面。\n\n");
        for (StoredRecord r : records) {
            sb.append("## ").append(r.name()).append("（").append(kindLabel(r.kind())).append("）\n");
            sb.append("- 导览清单：`").append(r.manifestPath()).append("`\n");
            sb.append("- 快照规模：").append(r.fileCount()).append(" 个文件（").append(formatBytes(r.totalBytes())).append("），来源：`")
                    .append(r.displaySource()).append("`\n");
            if (r.note() != null && !r.note().isBlank()) {
                sb.append("- 展示重点：").append(r.note().strip()).append("\n");
            }
            if (r.designTokens() != null && !r.designTokens().isEmpty()) {
                sb.append("- 关键设计 Token（前 ").append(Math.min(10, r.designTokens().size())).append(" 项）：")
                        .append(String.join("；", r.designTokens().subList(0, Math.min(10, r.designTokens().size()))))
                        .append("\n");
            }
            if (r.warnings() != null && !r.warnings().isEmpty()) {
                sb.append("- 环境提示：").append(String.join("；", r.warnings())).append("\n");
            }
            sb.append("\n");
        }
        return sb.toString().stripTrailing() + "\n";
    }

    /** 将环境摘要同步落盘到项目根目录 environment-in-use.md（无环境时删除旧文件）。 */
    public static String syncBriefFile(Path projectRoot) {
        String brief = buildPromptBrief(projectRoot);
        if (projectRoot == null) return brief;
        Path file = projectRoot.resolve(BRIEF_FILE);
        try {
            if (brief.isEmpty()) {
                Files.deleteIfExists(file);
            } else {
                Files.writeString(file, brief, StandardCharsets.UTF_8);
            }
        } catch (IOException ignored) {
            log.warn("写入环境上下文摘要失败：{}", file);
        }
        return brief;
    }

    private ExtractionOutput extractInto(
            String envId, String name, String kind, String displaySource, String note,
            Path source, boolean isDir, List<String> includePaths, int maxFiles, String syncedAt, Path envDir
    ) {
        Path staging = envDir.getParent().resolve(".tmp-" + envId + "-" + UUID.randomUUID().toString().substring(0, 8));
        Path filesDir = staging.resolve("files");
        List<String> warnings = new ArrayList<>();
        Map<String, Object> capabilities = new LinkedHashMap<>();
        List<String> designTokens = new ArrayList<>();
        List<String[]> manifestEntries = new ArrayList<>();
        long totalBytes = 0;
        int fileCount = 0;
        String blenderSummaryBlock = "";

        try {
            Files.createDirectories(filesDir);

            if ("blender".equals(kind)) {
                List<Path> blendFiles = findBlendFiles(source, isDir);
                String blenderBin = findBlenderBinary();
                capabilities.put("blenderCli", blenderBin != null);
                capabilities.put("blendFileCount", blendFiles.size());
                if (blenderBin != null && !blendFiles.isEmpty()) {
                    String json = runBlenderInspect(blenderBin, blendFiles.get(0));
                    if (json != null && !json.isBlank()) {
                        Path summaryFile = filesDir.resolve("blender-scene-summary.json");
                        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
                        Files.write(summaryFile, bytes);
                        manifestEntries.add(new String[]{ENV_DIR + "/" + envId + "/files/blender-scene-summary.json", String.valueOf(bytes.length), "Blender 场景结构提取结果"});
                        fileCount++;
                        totalBytes += bytes.length;
                        blenderSummaryBlock = "已通过本机 Blender CLI 只读提取主场景结构，详见 `files/blender-scene-summary.json`。\n";
                    } else {
                        warnings.add("Blender CLI 执行未返回有效场景摘要，仅保留 .blend 文件清单。");
                    }
                } else {
                    if (blenderBin == null) {
                        warnings.add("未检测到本机 Blender CLI，仅登记 .blend 文件清单与同目录辅助参考文件。");
                    }
                    if (blendFiles.isEmpty()) {
                        warnings.add("目标路径中未发现 .blend 文件。");
                    }
                }
                if (!blendFiles.isEmpty()) {
                    StringBuilder listSb = new StringBuilder();
                    listSb.append("发现 ").append(blendFiles.size()).append(" 个 `.blend` 场景文件：\n");
                    Path base = isDir ? source : source.getParent();
                    for (Path bf : blendFiles.subList(0, Math.min(20, blendFiles.size()))) {
                        long sz = 0;
                        try { sz = Files.size(bf); } catch (IOException ignored) { }
                        String rel = base != null ? toPosix(base.relativize(bf)) : bf.getFileName().toString();
                        listSb.append("- `").append(rel).append("`（").append(formatBytes(sz)).append("）\n");
                    }
                    blenderSummaryBlock = listSb + blenderSummaryBlock;
                }
            }

            List<Candidate> candidates = isDir
                    ? scanCandidates(source, kind, includePaths, maxFiles)
                    : (isTextCandidate(source) && Files.size(source) <= MAX_SINGLE_FILE_BYTES
                    ? List.of(new Candidate(source, source.getFileName().toString(), Files.size(source), 100))
                    : List.of());

            Set<String> seenTokens = new LinkedHashSet<>();
            for (Candidate c : candidates) {
                if (fileCount >= maxFiles) break;
                if (totalBytes + c.size() > MAX_TOTAL_BYTES) {
                    warnings.add("已达快照体积上限（1.5 MB），后续文件未继续复制。");
                    break;
                }
                Path dest = filesDir.resolve(c.relPath()).normalize();
                if (!dest.startsWith(filesDir)) continue;
                Files.createDirectories(dest.getParent());
                Files.copy(c.file(), dest, StandardCopyOption.REPLACE_EXISTING);
                manifestEntries.add(new String[]{ENV_DIR + "/" + envId + "/files/" + c.relPath(), String.valueOf(c.size()), classifyFileRole(c.relPath())});
                fileCount++;
                totalBytes += c.size();

                if ("product-ui".equals(kind) && seenTokens.size() < MAX_DESIGN_TOKENS && isStyleFile(c.relPath())) {
                    extractCssTokens(c.file(), seenTokens);
                }
            }
            designTokens.addAll(seenTokens);
            if ("product-ui".equals(kind)) {
                capabilities.put("designTokenExtraction", true);
                capabilities.put("tokenCount", designTokens.size());
            }

            String summary = buildSummary(kind, fileCount, totalBytes, designTokens.size(), capabilities);
            String manifest = renderManifest(
                    envId, name, kind, displaySource, note, syncedAt,
                    fileCount, totalBytes, summary, designTokens, warnings,
                    blenderSummaryBlock, manifestEntries
            );
            Files.writeString(staging.resolve("ENV_MANIFEST.md"), manifest, StandardCharsets.UTF_8);

            // 原子替换目标目录（若失败则清理暂存目录，不破坏旧快照）
            deleteRecursivelyQuietly(envDir);
            Files.createDirectories(envDir.getParent());
            Files.move(staging, envDir, StandardCopyOption.REPLACE_EXISTING);

            return new ExtractionOutput(fileCount, totalBytes, summary, designTokens, capabilities, warnings);
        } catch (IOException e) {
            deleteRecursivelyQuietly(staging);
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "environment_extract_failed",
                    "提取外部环境失败：" + e.getMessage());
        }
    }

    private String renderManifest(
            String envId, String name, String kind, String displaySource, String note, String syncedAt,
            int fileCount, long totalBytes, String summary, List<String> designTokens,
            List<String> warnings, String blenderSummaryBlock, List<String[]> entries
    ) {
        StringBuilder sb = new StringBuilder();
        sb.append("# 环境上下文清单：").append(name).append("\n\n");
        sb.append("- 环境 ID：`").append(envId).append("`\n");
        sb.append("- 环境类型：`").append(kind).append("`（").append(kindLabel(kind)).append("）\n");
        sb.append("- 来源展示：`").append(displaySource).append("`\n");
        sb.append("- 同步时间：`").append(syncedAt).append("`\n");
        sb.append("- 快照规模：").append(fileCount).append(" 个文件，共 ").append(formatBytes(totalBytes)).append("\n");
        sb.append("- 摘要：").append(summary).append("\n\n");

        if (note != null && !note.isBlank()) {
            sb.append("## 展示重点与使用意图\n\n").append(note.strip()).append("\n\n");
        }

        sb.append("## 沙箱使用约定\n\n");
        sb.append("- 本目录为**只读参考蓝本**，不会参与源码指纹计算或 Remotion 打包。\n");
        sb.append("- **禁止**从视频工程 `src/` 直接 `import` `environment/` 下的源码或资源。\n");
        sb.append("- 请依据这里的真实组件结构、文案、样式变量与场景层级，在 Remotion 中重新实现帧驱动的「可操控界面 / 场景演绎」画面。\n\n");

        if (!blenderSummaryBlock.isBlank()) {
            sb.append("## Blender 场景信息\n\n").append(blenderSummaryBlock).append("\n");
        }

        if (!designTokens.isEmpty()) {
            sb.append("## 设计系统 Token 摘要\n\n");
            for (String token : designTokens) {
                sb.append("- `").append(token).append("`\n");
            }
            sb.append("\n");
        }

        if (!warnings.isEmpty()) {
            sb.append("## 提示与限制\n\n");
            for (String w : warnings) {
                sb.append("- ").append(w).append("\n");
            }
            sb.append("\n");
        }

        sb.append("## 已提取文件索引\n\n");
        if (entries.isEmpty()) {
            sb.append("（无已复制的文本文件）\n");
        } else {
            sb.append("| 文件路径 | 大小 | 角色 |\n| --- | ---: | --- |\n");
            for (String[] e : entries) {
                sb.append("| `").append(e[0]).append("` | ").append(formatBytes(Long.parseLong(e[1])))
                        .append(" | ").append(e[2]).append(" |\n");
            }
        }
        return sb.toString();
    }

    private String buildSummary(String kind, int fileCount, long totalBytes, int tokenCount, Map<String, Object> capabilities) {
        return switch (kind) {
            case "product-ui" -> "已提取 " + fileCount + " 个核心界面与样式文件（" + formatBytes(totalBytes) + "），识别 " + tokenCount + " 个设计 Token。";
            case "blender" -> {
                Object count = capabilities.getOrDefault("blendFileCount", 0);
                boolean cli = Boolean.TRUE.equals(capabilities.get("blenderCli"));
                yield "已登记 " + count + " 个 .blend 场景与 " + fileCount + " 个参考文件（Blender CLI：" + (cli ? "可用" : "未检测到") + "）。";
            }
            case "codebase" -> "已提取 " + fileCount + " 个代码仓库文档、配置与核心源码文件（" + formatBytes(totalBytes) + "）。";
            default -> "已提取 " + fileCount + " 个参考文件（" + formatBytes(totalBytes) + "）。";
        };
    }

    private List<Candidate> scanCandidates(Path root, String kind, List<String> includePaths, int maxFiles) {
        if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) return List.of();
        List<Candidate> all = new ArrayList<>();
        int[] visited = {0};
        List<String> normalizedIncludes = includePaths.stream()
                .map(s -> s.replace('\\', '/').replaceAll("^/+", "").replaceAll("/+$", ""))
                .filter(s -> !s.isBlank())
                .toList();

        try {
            Files.walkFileTree(root, new SimpleFileVisitor<>() {
                @Override
                public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) {
                    if (visited[0] >= MAX_SCAN_ENTRIES) return FileVisitResult.TERMINATE;
                    if (attrs.isSymbolicLink()) return FileVisitResult.SKIP_SUBTREE;
                    if (!dir.equals(root)) {
                        String dirName = dir.getFileName().toString();
                        if (IGNORED_DIRS.contains(dirName) || dirName.startsWith(".")) {
                            return FileVisitResult.SKIP_SUBTREE;
                        }
                    }
                    return FileVisitResult.CONTINUE;
                }

                @Override
                public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) {
                    visited[0]++;
                    if (visited[0] >= MAX_SCAN_ENTRIES) return FileVisitResult.TERMINATE;
                    if (attrs.isSymbolicLink() || !attrs.isRegularFile()) return FileVisitResult.CONTINUE;
                    if (attrs.size() == 0 || attrs.size() > MAX_SINGLE_FILE_BYTES) return FileVisitResult.CONTINUE;
                    String rel = toPosix(root.relativize(file));
                    if (!isTextCandidate(file)) return FileVisitResult.CONTINUE;
                    if ("blender".equals(kind) && !normalizedIncludes.isEmpty() && !matchesInclude(rel, normalizedIncludes)) {
                        return FileVisitResult.CONTINUE;
                    }
                    int score = scoreCandidate(rel, kind, normalizedIncludes);
                    if (score > 0 || normalizedIncludes.isEmpty()) {
                        all.add(new Candidate(file, rel, attrs.size(), score));
                    }
                    return FileVisitResult.CONTINUE;
                }

                @Override
                public FileVisitResult visitFileFailed(Path file, IOException exc) {
                    return FileVisitResult.CONTINUE;
                }
            });
        } catch (IOException ignored) {
            log.warn("扫描外部环境目录出现异常：{}", root);
        }

        all.sort(Comparator.comparingInt(Candidate::score).reversed()
                .thenComparingInt(c -> c.relPath().length())
                .thenComparing(Candidate::relPath));
        return all.size() > maxFiles ? all.subList(0, maxFiles) : all;
    }

    private int scoreCandidate(String rel, String kind, List<String> includePaths) {
        String lower = rel.toLowerCase(Locale.ROOT);
        int score = 10;
        if (!includePaths.isEmpty() && matchesInclude(rel, includePaths)) {
            score += 500;
        }
        String fileName = rel.contains("/") ? rel.substring(rel.lastIndexOf('/') + 1) : rel;
        String fileLower = fileName.toLowerCase(Locale.ROOT);

        if (fileLower.equals("readme.md")) score += 120;
        if (fileLower.equals("package.json") && !lower.contains("node_modules")) score += 90;

        if ("product-ui".equals(kind)) {
            if (lower.startsWith("frontend/src/") || lower.startsWith("src/")) score += 45;
            if (lower.contains("styles/tokens.css") || lower.contains("styles/brand.css")
                    || lower.contains("styles/theme") || fileLower.equals("variables.css")
                    || fileLower.equals("index.css") || fileLower.startsWith("tailwind.config")) {
                score += 220;
            }
            for (String kw : UI_PRIORITY_KEYWORDS) {
                if (lower.contains(kw)) {
                    score += 35;
                }
            }
            if (lower.endsWith(".tsx") || lower.endsWith(".css")) score += 20;
            if (lower.contains("/docs/") || lower.endsWith(".md")) score -= 25;
            if (lower.contains("demo") || lower.contains("mock") || lower.contains("replica")) score -= 40;
            if (lower.contains("live-preview/harness/")) score += 30;
        } else if ("blender".equals(kind)) {
            if (lower.endsWith(".py")) score += 60;
            if (lower.endsWith(".md") || lower.endsWith(".txt") || lower.endsWith(".json")) score += 50;
        } else if ("codebase".equals(kind)) {
            if (lower.equals("pom.xml") || lower.equals("cargo.toml") || lower.equals("pyproject.toml") || lower.equals("go.mod")) {
                score += 80;
            }
            if (!rel.contains("/")) score += 40;
            if (lower.contains("/src/")) score += 30;
        }
        return score;
    }

    private static boolean matchesInclude(String rel, List<String> includePaths) {
        for (String inc : includePaths) {
            if (rel.equals(inc) || rel.startsWith(inc + "/") || rel.contains(inc)) return true;
        }
        return false;
    }

    private void extractCssTokens(Path cssFile, Set<String> out) {
        try {
            String content = Files.readString(cssFile, StandardCharsets.UTF_8);
            Matcher matcher = CSS_VAR_PATTERN.matcher(content);
            while (matcher.find() && out.size() < MAX_DESIGN_TOKENS) {
                String entry = matcher.group(1) + ": " + matcher.group(2).strip();
                out.add(entry);
            }
        } catch (IOException ignored) { }
    }

    private static boolean isStyleFile(String rel) {
        String lower = rel.toLowerCase(Locale.ROOT);
        return lower.endsWith(".css") || lower.endsWith(".scss");
    }

    private static boolean isTextCandidate(Path file) {
        String name = file.getFileName().toString().toLowerCase(Locale.ROOT);
        if (name.equals("dockerfile") || name.equals("makefile") || name.startsWith(".env")) return false;
        int dot = name.lastIndexOf('.');
        if (dot < 0) return false;
        return TEXT_EXTENSIONS.contains(name.substring(dot));
    }

    private static String classifyFileRole(String rel) {
        String lower = rel.toLowerCase(Locale.ROOT);
        if (lower.contains("token") || lower.contains("brand") || lower.contains("theme") || lower.endsWith("index.css")) {
            return "设计系统 / 主题变量";
        }
        if (lower.endsWith(".css") || lower.endsWith(".scss")) return "界面样式";
        if (lower.endsWith(".tsx") || lower.endsWith(".jsx") || lower.endsWith(".vue") || lower.endsWith(".svelte")) {
            return "界面组件";
        }
        if (lower.endsWith("package.json") || lower.endsWith("tsconfig.json") || lower.endsWith("pom.xml")) {
            return "工程配置";
        }
        if (lower.endsWith(".md") || lower.endsWith(".txt")) return "文档 / 说明";
        if (lower.endsWith(".py")) return "脚本 / 场景辅助";
        return "源码 / 配置";
    }

    private String detectKind(Path source, boolean isDir) {
        String nameLower = source.getFileName() == null ? "" : source.getFileName().toString().toLowerCase(Locale.ROOT);
        if (!isDir) {
            if (nameLower.endsWith(".blend")) return "blender";
            if (nameLower.endsWith(".css") || nameLower.endsWith(".tsx") || nameLower.endsWith(".jsx")) return "product-ui";
            return "custom";
        }
        if (!findBlendFiles(source, true).isEmpty()) return "blender";
        if (looksLikeProductUi(source) || looksLikeProductUi(source.resolve("frontend"))) return "product-ui";
        if (Files.isDirectory(source.resolve(".git"))
                || Files.isRegularFile(source.resolve("package.json"))
                || Files.isRegularFile(source.resolve("pom.xml"))
                || Files.isRegularFile(source.resolve("Cargo.toml"))
                || Files.isRegularFile(source.resolve("pyproject.toml"))
                || Files.isRegularFile(source.resolve("go.mod"))
                || Files.isRegularFile(source.resolve("README.md"))) {
            return "codebase";
        }
        return "custom";
    }

    private boolean looksLikeProductUi(Path dir) {
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return false;
        Path pkg = dir.resolve("package.json");
        if (Files.isRegularFile(pkg, LinkOption.NOFOLLOW_LINKS)) {
            try {
                String text = Files.readString(pkg, StandardCharsets.UTF_8).toLowerCase(Locale.ROOT);
                if (text.contains("\"react\"") || text.contains("\"vue\"") || text.contains("\"svelte\"")
                        || text.contains("\"next\"") || text.contains("\"vite\"") || text.contains("\"electron\"")) {
                    return true;
                }
            } catch (IOException ignored) { }
        }
        return Files.isDirectory(dir.resolve("src"), LinkOption.NOFOLLOW_LINKS)
                && (Files.isRegularFile(dir.resolve("index.html")) || Files.isRegularFile(dir.resolve("src/index.css")));
    }

    private List<Path> findBlendFiles(Path source, boolean isDir) {
        if (!isDir) {
            return source.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".blend")
                    ? List.of(source) : List.of();
        }
        List<Path> found = new ArrayList<>();
        try {
            Files.walkFileTree(source, Set.of(), 2, new SimpleFileVisitor<>() {
                @Override
                public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) {
                    if (attrs.isSymbolicLink()) return FileVisitResult.SKIP_SUBTREE;
                    if (!dir.equals(source) && IGNORED_DIRS.contains(dir.getFileName().toString())) {
                        return FileVisitResult.SKIP_SUBTREE;
                    }
                    return FileVisitResult.CONTINUE;
                }

                @Override
                public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) {
                    if (!attrs.isSymbolicLink() && attrs.isRegularFile()
                            && file.getFileName().toString().toLowerCase(Locale.ROOT).endsWith(".blend")) {
                        found.add(file);
                    }
                    return FileVisitResult.CONTINUE;
                }
            });
        } catch (IOException ignored) { }
        found.sort(Comparator.naturalOrder());
        return found;
    }

    private String findBlenderBinary() {
        String configured = System.getenv("FENGMOTION_BLENDER_BIN");
        if (configured != null && !configured.isBlank()) {
            Path p = Path.of(configured.strip());
            if (Files.isExecutable(p)) return p.toString();
        }
        String pathEnv = System.getenv("PATH");
        if (pathEnv == null || pathEnv.isBlank()) return null;
        String exeName = System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win") ? "blender.exe" : "blender";
        for (String dir : pathEnv.split(java.io.File.pathSeparator)) {
            if (dir.isBlank()) continue;
            Path candidate = Path.of(dir, exeName);
            if (Files.isExecutable(candidate)) return candidate.toString();
        }
        return null;
    }

    private String runBlenderInspect(String blenderBin, Path blendFile) {
        String py = """
                import bpy, json
                scene = bpy.context.scene
                data = {
                  "scene": scene.name,
                  "fps": scene.render.fps,
                  "resolution": [scene.render.resolution_x, scene.render.resolution_y],
                  "collections": [c.name for c in bpy.data.collections][:60],
                  "objects": [
                    {
                      "name": o.name,
                      "type": o.type,
                      "location": [round(float(v), 3) for v in o.location],
                      "materials": [m.name for m in o.data.materials if m] if hasattr(o.data, "materials") and o.data.materials else []
                    } for o in list(bpy.data.objects)[:120]
                  ],
                  "cameras": [o.name for o in bpy.data.objects if o.type == "CAMERA"][:20],
                  "lights": [o.name for o in bpy.data.objects if o.type == "LIGHT"][:30],
                }
                print("FM_BLENDER_JSON:" + json.dumps(data, ensure_ascii=False))
                """;
        try {
            ProcessBuilder pb = new ProcessBuilder(blenderBin, "--background", blendFile.toString(), "--python-expr", py);
            pb.redirectErrorStream(true);
            Process p = pb.start();
            boolean finished = p.waitFor(BLENDER_TIMEOUT_SECONDS, TimeUnit.SECONDS);
            if (!finished) {
                p.destroyForcibly();
                return null;
            }
            String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
            for (String line : out.split("\\R")) {
                int idx = line.indexOf("FM_BLENDER_JSON:");
                if (idx >= 0) {
                    return line.substring(idx + "FM_BLENDER_JSON:".length()).strip();
                }
            }
            return null;
        } catch (Exception e) {
            log.warn("Blender CLI 提取失败：{}", e.getMessage());
            return null;
        }
    }

    private Path projectRoot(String projectId) {
        Project project = projects.findById(projectId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
        Path root = Path.of(project.rootPath()).toAbsolutePath().normalize();
        if (!Files.isDirectory(root)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "项目目录不存在");
        }
        return root;
    }

    private Path validateSourcePath(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "请填写外部环境路径");
        }
        Path path;
        try {
            path = Path.of(raw.strip()).toAbsolutePath().normalize();
        } catch (Exception e) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "外部环境路径格式无效");
        }
        if (path.getParent() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "禁止直接注入系统根目录");
        }
        if (Files.isSymbolicLink(path)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "不支持直接注入符号链接路径");
        }
        if (!Files.exists(path, LinkOption.NOFOLLOW_LINKS)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "指定的外部环境路径不存在");
        }
        return path;
    }

    private static Path safeEnvDir(Path projectRoot, String envId) {
        validateEnvId(envId);
        Path base = projectRoot.resolve(ENV_DIR).toAbsolutePath().normalize();
        Path target = base.resolve(envId).normalize();
        if (!target.startsWith(base + java.io.File.separator)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "非法的环境目录 ID");
        }
        return target;
    }

    private static void validateEnvId(String envId) {
        if (envId == null || !ENV_ID_PATTERN.matcher(envId).matches()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "环境 ID 格式无效");
        }
    }

    private static String normalizeKind(String kind) {
        if (kind == null || kind.isBlank()) return "auto";
        String k = kind.strip().toLowerCase(Locale.ROOT);
        if (!VALID_KINDS.contains(k)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "不支持的环境类型：" + kind);
        }
        return k;
    }

    private static int normalizeMaxFiles(Integer maxFiles) {
        if (maxFiles == null) return DEFAULT_MAX_FILES;
        return Math.max(10, Math.min(HARD_MAX_FILES, maxFiles));
    }

    private static String sanitizeName(String raw, String fallback) {
        if (raw == null || raw.isBlank()) return fallback;
        String cleaned = raw.replaceAll("[\\p{Cntrl}]", " ").strip();
        return cleaned.length() > 60 ? cleaned.substring(0, 60) : cleaned;
    }

    private static String sanitizeNote(String raw) {
        if (raw == null || raw.isBlank()) return "";
        String cleaned = raw.strip();
        return cleaned.length() > 800 ? cleaned.substring(0, 800) : cleaned;
    }

    private static List<String> sanitizeIncludePaths(List<String> raw) {
        if (raw == null || raw.isEmpty()) return List.of();
        List<String> out = new ArrayList<>();
        for (String item : raw) {
            if (item == null || item.isBlank()) continue;
            String cleaned = item.strip().replace('\\', '/');
            if (cleaned.contains("..")) continue;
            cleaned = cleaned.replaceAll("^/+", "").replaceAll("/+$", "");
            if (!cleaned.isBlank() && out.size() < 24) out.add(cleaned);
        }
        return List.copyOf(out);
    }

    /** 仅保留末级目录或末两级相对展示，防止泄露操作系统用户名与本机绝对路径。 */
    static String sanitizeDisplaySource(Path path) {
        int count = path.getNameCount();
        if (count == 0) return "(root)";
        String last = path.getFileName().toString();
        if (count >= 2) {
            String prev = path.getName(count - 2).toString();
            String user = System.getProperty("user.name", "");
            if (!prev.isBlank() && !prev.equalsIgnoreCase(user) && !prev.equalsIgnoreCase("Users") && !prev.equalsIgnoreCase("home")) {
                return ".../" + prev + "/" + last;
            }
        }
        return ".../" + last;
    }

    private static String suggestName(Path source, String kind) {
        String base = source.getFileName() == null ? "环境参考" : source.getFileName().toString();
        if (base.toLowerCase(Locale.ROOT).endsWith(".blend")) {
            base = base.substring(0, base.length() - 6);
        }
        return switch (kind) {
            case "product-ui" -> base + " 界面";
            case "blender" -> base + " 场景";
            case "codebase" -> base + " 代码库";
            default -> base;
        };
    }

    private static String generateEnvId(String kind, List<StoredRecord> existing) {
        String prefix = switch (kind) {
            case "product-ui" -> "ui";
            case "blender" -> "blender";
            case "codebase" -> "code";
            default -> "env";
        };
        Set<String> used = new LinkedHashSet<>();
        for (StoredRecord r : existing) used.add(r.id());
        for (int i = 0; i < 20; i++) {
            String id = prefix + "-" + UUID.randomUUID().toString().substring(0, 8);
            if (!used.contains(id)) return id;
        }
        return prefix + "-" + System.currentTimeMillis();
    }

    private static List<StoredRecord> readIndex(Path projectRoot) {
        Path index = projectRoot.resolve(META_INDEX_REL);
        if (!Files.isRegularFile(index, LinkOption.NOFOLLOW_LINKS)) return List.of();
        try {
            return MAPPER.readValue(Files.readString(index, StandardCharsets.UTF_8), new TypeReference<>() {});
        } catch (IOException e) {
            log.warn("读取环境索引失败：{}", index);
            return List.of();
        }
    }

    private static void writeIndex(Path projectRoot, List<StoredRecord> records) {
        Path index = projectRoot.resolve(META_INDEX_REL);
        try {
            Files.createDirectories(index.getParent());
            Files.writeString(index, MAPPER.writerWithDefaultPrettyPrinter().writeValueAsString(records), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "environment_index_write_failed",
                    "保存环境索引失败：" + e.getMessage());
        }
    }

    private static void deleteRecursivelyQuietly(Path dir) {
        if (dir == null || !Files.exists(dir, LinkOption.NOFOLLOW_LINKS)) return;
        try {
            Files.walkFileTree(dir, new SimpleFileVisitor<>() {
                @Override
                public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) throws IOException {
                    Files.deleteIfExists(file);
                    return FileVisitResult.CONTINUE;
                }

                @Override
                public FileVisitResult postVisitDirectory(Path d, IOException exc) throws IOException {
                    Files.deleteIfExists(d);
                    return FileVisitResult.CONTINUE;
                }
            });
        } catch (IOException ignored) { }
    }

    private static String toPosix(Path path) {
        return path.toString().replace('\\', '/');
    }

    private static String kindLabel(String kind) {
        return switch (kind == null ? "" : kind) {
            case "product-ui" -> "产品界面";
            case "blender" -> "Blender 3D";
            case "codebase" -> "代码库";
            default -> "自定义";
        };
    }

    private static String formatBytes(long bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return String.format(Locale.ROOT, "%.1f KB", bytes / 1024.0);
        return String.format(Locale.ROOT, "%.2f MB", bytes / (1024.0 * 1024.0));
    }
}
