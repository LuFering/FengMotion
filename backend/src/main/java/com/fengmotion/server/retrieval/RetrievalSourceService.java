package com.fengmotion.server.retrieval;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.fx.domain.FxTechnique;
import com.fengmotion.server.fx.service.FxTechniqueService;
import com.fengmotion.server.skill.service.SkillCatalog;

import lombok.extern.slf4j.Slf4j;

/**
 * 检索来源的<strong>原文读取</strong>：检索命中只有摘要，agent 要照着做就得读到完整文件。
 *
 * <p><strong>只读、且只读来源自己的目录</strong>：这个接口不做「按路径读任意文件」的事。
 * 调用方给的是<b>来源</b>（capability / skill / technique），读的范围由服务端决定：
 * capability 读能力库根下对应来源库；skill 读技能包的完整目录；technique 读它自己声明、
 * 且能确认在能力库内的 sourceProject / sourcePath。绝对路径、{@code ..} 越界、符号链接一律拒绝 ——
 * 「读不到」是明确错误，比悄悄读到别处安全。</p>
 *
 * <p><strong>为什么 capability 要返回来源库清单</strong>：条目源码常常
 * {@code import} 同库其它组件（例如 {@code ../shared/x.tsx}）。只列条目自己的文件，
 * agent 会以为依赖不存在。清单列出该来源库里的全部文本文件，被跳过的媒体 / 超大 / 链接
 * 在 {@code truncated} 里如实说明 —— 不能让人以为「这库就这么几个文件」。</p>
 *
 * <p><strong>二进制不假装是文本</strong>：内容含 NUL 或不是 UTF-8 时返回 415，
 * 绝不返回一段乱码让调用方以为读到了。</p>
 */
@Slf4j
@Service
public class RetrievalSourceService {

    /** 一次列出的文件条目上限。 */
    public static final int MAX_FILES = 5000;
    /** 单次返回的正文字符上限。 */
    public static final int MAX_CONTENT_CHARS = 120_000;
    /** 为判断二进制，最多嗅探的字节数。 */
    private static final int SNIFF_BYTES = 2048;
    /** 清单与正文的单文件大小上限：超过明确说明，不静默截断成「读到的就是全部」。 */
    private static final long MAX_LIST_FILE_BYTES = 8L * 1024 * 1024;
    /** legacy 映射扫描的最大深度。 */
    private static final int LEGACY_SCAN_DEPTH = 6;

    private static final Set<String> BINARY_EXTENSIONS = Set.of(
            "png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico",
            "mp4", "mov", "webm", "avi", "mkv", "mp3", "wav", "ogg", "flac", "m4a",
            "ttf", "otf", "woff", "woff2", "eot",
            "zip", "gz", "tgz", "rar", "7z", "pdf", "jar", "wasm", "psd", "ai",
            "class", "so", "dylib", "dll", "exe", "bin");

    private static final String LEGACY_LEMO = "lemo:";
    private static final String LEGACY_SHOTCRAFT = "shotcraft:";
    private static final String LEGACY_SCENE = "scene:";
    private static final String LEMO_DIR = "lemo-opuscar/styles";
    private static final Map<String, String> LEMO_GUIDES = Map.of(
            "guide-director", "DIRECTOR.md",
            "guide-technique", "TECHNIQUE.md");
    private static final String SHOTCRAFT_DIR = "video-shotcraft/references/shots";
    private static final String SCENES_DIR = "remotion-scenes/src/scenes";

    private final ImportedSkillCorpus skills;
    private final SkillCatalog catalog;
    private final ObjectProvider<FxTechniqueService> techniques;
    private final ObjectMapper json = new ObjectMapper();

    @Value("${fengmotion.retrieval.capabilities-dir:}")
    private String capabilitiesDir;

    /**
     * @param skills     技能原文索引（复用其包根解析）
     * @param catalog    技能清单（按 id 找技能、判断启用）
     * @param techniques 技法服务；单测装配可缺省
     */
    public RetrievalSourceService(ImportedSkillCorpus skills, SkillCatalog catalog,
            ObjectProvider<FxTechniqueService> techniques) {
        this.skills = skills;
        this.catalog = catalog;
        this.techniques = techniques;
    }

    /**
     * 一次 source 读取的结果。
     *
     * @param kind          来源类型
     * @param id            来源 id
     * @param sourceVersion 版本（commit / 源库声明 / unknown）
     * @param entryPath     入口文件（相对来源目录）
     * @param files         来源目录的文件清单
     * @param requestedPath 只列清单时请求的 path（通常为 null）
     * @param path          实际读取的文件（相对来源目录）；只列清单时为 null
     * @param content       正文；只列清单时为 null
     * @param nextOffset    下一页 offset；最后一页与只列清单时为 null
     * @param truncated     清单是否被截断 / 跳过了什么；没有时为 null
     */
    public record SourceView(String kind, String id, String sourceVersion, String entryPath, List<FileItem> files,
                             String path, String content, Integer nextOffset, String truncated) {
    }

    /**
     * 清单里的一个文件。
     *
     * @param path      相对来源目录的 POSIX 路径
     * @param sizeBytes 字节数
     */
    public record FileItem(String path, long sizeBytes) {
    }

    /**
     * 读取一个来源。
     *
     * @param kind   来源类型 capability / skill / technique
     * @param id     来源 id
     * @param path   要读的文件（相对来源目录）；为空时只返回清单
     * @param offset 正文起始字符偏移
     * @return 结果
     */
    public SourceView read(String kind, String id, String path, int offset) {
        String k = kind == null ? "" : kind.strip().toLowerCase(Locale.ROOT);
        if (id == null || id.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "source_id_required", "缺少来源 id");
        }
        if (offset < 0) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "source_offset_invalid", "offset 不能为负");
        }
        return switch (k) {
            case "skill" -> readSkill(id.strip(), path, offset);
            case "capability" -> readCapability(id.strip(), path, offset);
            case "technique" -> readTechnique(id.strip(), path, offset);
            default -> throw new ApiException(HttpStatus.BAD_REQUEST, "source_kind_invalid",
                    "kind 只能是 capability / skill / technique");
        };
    }

    /* ── skill ───────────────────────────────────────────────────── */

    private SourceView readSkill(String id, String requested, int offset) {
        if (!SkillCatalog.validId(id)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "source_not_found", "没有这个技能：" + id);
        }
        SkillCatalog.AvailableSkill skill = catalog.find(id)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "source_not_found", "没有这个技能：" + id));
        if (!skill.enabled()) {
            throw new ApiException(HttpStatus.CONFLICT, "source_disabled", "技能已停用，不提供原文：" + id);
        }
        if (skill.builtin()) {
            /* 内置技能原文在 jar 里，没有可校验的磁盘目录：不伪造路径。 */
            throw new ApiException(HttpStatus.NOT_FOUND, "source_not_on_disk", "内置技能没有磁盘原文目录");
        }
        Path root = skills.packageDir(skill)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "source_not_on_disk",
                        "技能包目录不在磁盘上：" + id));
        List<FileItem> files = listFiles(root);
        String entry = normalizeRelative(skill.skillPath());
        return content(root, "skill", id, normalizeVersion(skill.commitSha()), entry, files, requested, offset);
    }

    /* ── capability ──────────────────────────────────────────────── */

    private SourceView readCapability(String id, String requested, int offset) {
        Path root = capabilityRoot();
        LegacyTarget target = legacyTarget(root, id);
        if (target == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "source_not_found", "没有这个能力条目：" + id);
        }
        List<FileItem> files = listCapabilityFiles(id, target);
        return content(target.library(), "capability", id, target.version(), target.entry(), files, requested,
                offset);
    }

    /**
     * 列出能力条目相关的文件清单：对 lemo 风格只聚焦当前风格目录（含 demo 引擎源码）、
     * 根目录导演/动画工艺文档与共享 core/ 模块，避免被其余数十套无关风格的文件淹没。
     */
    private static List<FileItem> listCapabilityFiles(String id, LegacyTarget target) {
        List<FileItem> all = listFiles(target.library());
        if (!id.startsWith(LEGACY_LEMO)) return all;
        String entry = target.entry();
        String stylePrefix = null;
        if (entry.startsWith("styles/")) {
            int nextSlash = entry.indexOf('/', "styles/".length());
            if (nextSlash > 0) stylePrefix = entry.substring(0, nextSlash + 1);
        }
        final String prefix = stylePrefix;
        List<FileItem> focused = new ArrayList<>();
        for (FileItem item : all) {
            String p = item.path();
            boolean inThisStyle = prefix != null && p.startsWith(prefix);
            boolean isRootGuide = !p.contains("/") && p.endsWith(".md");
            boolean inCore = p.startsWith("core/");
            if (inThisStyle || isRootGuide || inCore) {
                focused.add(item);
            }
        }
        focused.sort(Comparator
                .comparingInt((FileItem item) -> lemoFilePriority(item.path(), entry, prefix))
                .thenComparing(FileItem::path));
        return focused;
    }

    private static int lemoFilePriority(String path, String entry, String stylePrefix) {
        if (path.equals(entry)) return 0;
        if (stylePrefix != null && path.startsWith(stylePrefix)) return 1;
        if (path.equals("DIRECTOR.md") || path.equals("TECHNIQUE.md")) return 2;
        if (!path.contains("/")) return 3;
        return 4;
    }

    /**
     * 一个 legacy capability id 对应的来源库与入口。
     *
     * @param library 来源库根
     * @param entry   入口文件（相对来源库根）
     * @param version 版本
     */
    private record LegacyTarget(Path library, String entry, String version) {
    }

    /**
     * 解析 legacy capability id。
     *
     * <p>映射必须唯一：同一个 id 命中两个不同条目时返回 409，而不是随便挑一个 ——
     * 挑错会让 agent 读到另一个风格的做法，而且看不出错。</p>
     *
     * @param root 能力库根
     * @param id   legacy id
     * @return 目标；不存在为 null
     */
    private LegacyTarget legacyTarget(Path root, String id) {
        if (id.startsWith(LEGACY_LEMO)) {
            String slug = id.substring(LEGACY_LEMO.length());
            requireSafeSegment(slug, id);
            Path library = root.resolve("lemo-opuscar");
            String guideFile = LEMO_GUIDES.get(slug);
            if (guideFile != null) {
                Path file = library.resolve(guideFile);
                if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return null;
                return new LegacyTarget(library, guideFile, "guide");
            }
            Path styles = root.resolve(LEMO_DIR);
            List<Path> hits = new ArrayList<>();
            try (Stream<Path> walk = walkIfDir(styles, 4)) {
                if (walk != null) {
                    walk.filter(p -> Files.isDirectory(p, LinkOption.NOFOLLOW_LINKS))
                            .filter(p -> p.getFileName() != null && p.getFileName().toString().equals(slug))
                            .filter(p -> Files.isRegularFile(p.resolve("STYLE.md"), LinkOption.NOFOLLOW_LINKS))
                            .forEach(p -> hits.add(p.normalize()));
                }
            } catch (IOException unreadable) {
                log.warn("扫描 lemo 风格目录失败：{}", unreadable.getMessage());
            }
            if (hits.isEmpty()) return null;
            if (hits.size() > 1) throw conflict(id, "lemo 风格", hits);
            Path dir = hits.get(0);
            return new LegacyTarget(library, library.relativize(dir).resolve("STYLE.md").toString().replace('\\', '/'),
                    styleVersion(dir));
        }
        if (id.startsWith(LEGACY_SHOTCRAFT)) {
            String stem = id.substring(LEGACY_SHOTCRAFT.length());
            requireSafeSegment(stem, id);
            Path shots = root.resolve(SHOTCRAFT_DIR);
            List<Path> hits = findNamed(shots, stem + ".md");
            if (hits.isEmpty()) return null;
            if (hits.size() > 1) throw conflict(id, "shotcraft 镜头卡", hits);
            Path file = hits.get(0);
            Path library=root.resolve("video-shotcraft");
            return new LegacyTarget(library, library.relativize(file).toString().replace('\\', '/'), "unknown");
        }
        if (id.startsWith(LEGACY_SCENE)) {
            String component = id.substring(LEGACY_SCENE.length());
            requireSafeSegment(component, id);
            Path scenes = root.resolve(SCENES_DIR);
            List<Path> hits = findNamed(scenes, component + ".tsx");
            if (hits.isEmpty()) return null;
            if (hits.size() > 1) throw conflict(id, "Remotion 组件", hits);
            Path file = hits.get(0);
            Path library=root.resolve("remotion-scenes");
            return new LegacyTarget(library, library.relativize(file).toString().replace('\\', '/'), "unknown");
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "source_not_found",
                "未知的能力条目前缀：" + id + "（支持 lemo: / shotcraft: / scene:）");
    }

    private static Stream<Path> walkIfDir(Path dir, int depth) throws IOException {
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return null;
        return Files.walk(dir, depth);
    }

    private static List<Path> findNamed(Path dir, String fileName) {
        List<Path> hits = new ArrayList<>();
        try (Stream<Path> walk = walkIfDir(dir, LEGACY_SCAN_DEPTH)) {
            if (walk == null) return hits;
            walk.filter(Files::isRegularFile)
                    .filter(p -> p.getFileName().toString().equals(fileName))
                    .filter(p -> !Files.isSymbolicLink(p))
                    .forEach(p -> hits.add(p.normalize()));
        } catch (IOException unreadable) {
            log.warn("扫描能力库目录失败：{}", unreadable.getMessage());
        }
        return hits;
    }

    private Path capabilityRoot() {
        if (capabilitiesDir == null || capabilitiesDir.isBlank()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "source_not_configured",
                    "未配置 fengmotion.retrieval.capabilities-dir，无法读取能力库原文");
        }
        Path root = Path.of(capabilitiesDir).toAbsolutePath().normalize();
        if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "source_not_configured", "能力库目录不存在");
        }
        return root;
    }

    private static String styleVersion(Path styleDir) {
        Path meta = styleDir.resolve("style.json");
        if (!Files.isRegularFile(meta, LinkOption.NOFOLLOW_LINKS)) return "unknown";
        try {
            var node = new ObjectMapper().readTree(Files.readString(meta, StandardCharsets.UTF_8));
            for (String field : List.of("version", "num", "commit")) {
                String value = node.path(field).asText("");
                if (!value.isBlank()) return value.strip();
            }
        } catch (IOException | RuntimeException unreadable) {
            // 版本只是辅助信息，读不到不影响原文。
        }
        return "unknown";
    }

    private static ApiException conflict(String id, String what, List<Path> hits) {
        return new ApiException(HttpStatus.CONFLICT, "source_ambiguous",
                what + " id 不唯一：" + id + "（" + hits.size() + " 个匹配，无法确定读哪一个）");
    }

    /* ── technique ───────────────────────────────────────────────── */

    private SourceView readTechnique(String id, String requested, int offset) {
        FxTechniqueService service = techniques.getIfAvailable();
        FxTechnique technique = (service == null ? Optional.<FxTechnique>empty() : findTechnique(service, id))
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "source_not_found", "没有这个技法：" + id));
        String entry = "technique.json";
        String version = version(technique);
        List<FileItem> files = new ArrayList<>();
        Path source = techniqueFile(technique);
        String truncated = null;
        if (source != null) {
            files.add(new FileItem(source.getFileName().toString(), safeSize(source)));
        } else {
            truncated = "未提供源文件：该技法的 sourceProject / sourcePath 无法确认为能力库内的真实文件"
                    + "（未配置能力库、路径越界、符号链接或文件不存在），只能读取 entry JSON";
        }
        if (requested != null && !requested.isBlank()) {
            if (source == null) {
                throw new ApiException(HttpStatus.NOT_FOUND, "source_file_not_available",
                        truncated);
            }
            if (!requested.strip().equals(source.getFileName().toString())) {
                throw new ApiException(HttpStatus.NOT_FOUND, "source_path_not_found",
                        "该技法只有这一个已确认的源文件可读：" + source.getFileName());
            }
            Slice slice = slice(readTextFile(source), offset);
            return new SourceView("technique", id, version, entry, files,
                    source.getFileName().toString(), slice.content(), slice.nextOffset(), null);
        }
        Slice slice = slice(techniqueJson(technique), offset);
        return new SourceView("technique", id, version, entry, files, entry, slice.content(), slice.nextOffset(),
                truncated);
    }

    private static Optional<FxTechnique> findTechnique(FxTechniqueService service, String id) {
        try {
            return Optional.of(service.require(id));
        } catch (RuntimeException absent) {
            return Optional.empty();
        }
    }

    private static String version(FxTechnique technique) {
        return technique.sourceVersion() == null || technique.sourceVersion().isBlank()
                ? "unknown" : technique.sourceVersion().strip();
    }

    /**
     * 技法声明的源文件，必须能确认在已配置的能力库根之内。
     *
     * <p>sourceProject 来自扫描根目录名，sourcePath 来自扫描根相对路径。拼起来若不在能力库根下、
     * 越界、是符号链接或不存在，一律视为「未提供源文件」，绝不去读任意磁盘路径。</p>
     *
     * @param technique 技法
     * @return 可读文件；不可确认为 null
     */
    private Path techniqueFile(FxTechnique technique) {
        String project = technique.sourceProject();
        String path = technique.sourcePath();
        if (project == null || project.isBlank() || path == null || path.isBlank()) return null;
        if (project.contains("/") || project.contains("\\") || project.equals(".") || project.equals("..")) {
            return null;
        }
        if (path.startsWith("/") || path.startsWith("\\") || path.matches("^[A-Za-z]:.*") || path.contains("..")
                || path.contains("\\")) {
            return null;
        }
        if (capabilitiesDir == null || capabilitiesDir.isBlank()) return null;
        Path root = Path.of(capabilitiesDir).toAbsolutePath().normalize();
        Path library = root.resolve(project).normalize();
        Path file = library.resolve(path).normalize();
        if (!library.startsWith(root) || !file.startsWith(library)) return null;
        Path cursor = root;
        for (Path part : root.relativize(file)) {
            cursor = cursor.resolve(part);
            if (Files.isSymbolicLink(cursor)) return null;
        }
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return null;
        return file;
    }

    /**
     * 把技法完整说明写成 entry JSON（字段不裁剪）。
     *
     * @param t 技法
     * @return JSON 文本
     */
    private String techniqueJson(FxTechnique t) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("id", t.id());
        map.put("name", t.name());
        map.put("nameEn", t.nameEn());
        map.put("aliases", t.aliases());
        map.put("keywords", t.keywords());
        map.put("intent", t.intent());
        map.put("category", t.category() == null ? null : t.category().name());
        map.put("categoryLabel", t.categoryLabel());
        map.put("scenes", t.scenes());
        map.put("antiScenes", t.antiScenes());
        map.put("execType", t.execType() == null ? null : t.execType().name());
        map.put("impl", t.impl() == null ? null : t.impl().name());
        map.put("complexity", t.complexity());
        map.put("inputKinds", t.inputKinds() == null ? null : t.inputKinds().stream().map(Enum::name).toList());
        map.put("inputRequirement", t.inputRequirement());
        map.put("output", t.output());
        map.put("dependencies", t.dependencies());
        map.put("steps", t.steps());
        map.put("compatibility", t.compatibility());
        map.put("limitations", t.limitations());
        map.put("failures", t.failures());
        map.put("params", t.params());
        map.put("previewCaption", t.previewCaption());
        map.put("related", t.related());
        map.put("alternatives", t.alternatives());
        map.put("version", t.sourceVersion());
        map.put("sourceKind", t.sourceKind());
        map.put("sourceProject", t.sourceProject());
        map.put("sourcePath", t.sourcePath());
        map.put("sourceUrl", t.sourceUrl());
        map.put("licenseCode", t.licenseCode());
        map.put("attribution", t.attribution());
        try {
            return json.writerWithDefaultPrettyPrinter().writeValueAsString(map);
        } catch (JsonProcessingException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /* ── 公共：清单、路径校验、分页 ───────────────────────────────── */

    private SourceView content(Path root, String kind, String id, String version, String entryPath,
            List<FileItem> files, String requested, int offset) {
        String truncated = describeSkips(root);
        if (requested == null || requested.isBlank()) requested=entryPath;
        Path file = resolveInside(root, requested);
        String text = readTextFile(file);
        String rel = root.relativize(file).toString().replace('\\', '/');
        Slice slice = slice(text, offset);
        return new SourceView(kind, id, version, entryPath, files, rel, slice.content(), slice.nextOffset(),
                truncated);
    }

    private record Slice(String content, Integer nextOffset) {
    }

    /**
     * 按字符切一页正文。
     *
     * <p>nextOffset 诚实：只有真的还有剩余内容时才非 null，且等于「本次最后一个字符 + 1」，
     * 调用方原样回传即可续读，不跳字也不重复。</p>
     */
    private static Slice slice(String text, int offset) {
        if (text == null || text.isEmpty()) {
            if (offset > 0) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "source_offset_out_of_range",
                        "offset 超出文件长度：" + offset);
            }
            return new Slice("", null);
        }
        if (offset >= text.length()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "source_offset_out_of_range",
                    "offset 超出文件长度：" + offset + " > " + text.length());
        }
        int end = Math.min(text.length(), offset + MAX_CONTENT_CHARS);
        return new Slice(text.substring(offset, end), end < text.length() ? end : null);
    }

    /**
     * 列出来源目录下的文本文件清单（不含二进制 / 超大 / 符号链接，并在 {@link #describeSkips} 说明）。
     *
     * @param root 来源目录
     * @return 文件清单
     */
    private static List<FileItem> listFiles(Path root) {
        List<FileItem> out = new ArrayList<>();
        try (Stream<Path> walk = Files.walk(root)) {
            for (Path file : (Iterable<Path>) walk.sorted(Comparator.comparing(Path::toString))::iterator) {
                if (file.equals(root)) continue;
                if (out.size() >= MAX_FILES) break;
                if (Files.isSymbolicLink(file)) continue;
                if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) continue;
                if (BINARY_EXTENSIONS.contains(extension(file))) continue;
                long size = safeSize(file);
                if (size > MAX_LIST_FILE_BYTES) continue;
                if (sniffBinary(file)) continue;
                out.add(new FileItem(root.relativize(file).toString().replace('\\', '/'), size));
            }
        } catch (IOException unreadable) {
            log.warn("列出来源文件失败：{}", unreadable.getMessage());
        }
        return out;
    }

    /**
     * 说明清单里跳过了什么，不能让调用方误以为「这库就这么几个文件」。
     *
     * @param root 来源目录
     * @return 说明；没有跳过时为 null
     */
    private static String describeSkips(Path root) {
        Map<String, Integer> skipped = new HashMap<>();
        int listed=0;
        try (Stream<Path> walk = Files.walk(root)) {
            for (Path file : (Iterable<Path>) walk::iterator) {
                if (file.equals(root)) continue;
                if (Files.isSymbolicLink(file)) {
                    skipped.merge("符号链接", 1, Integer::sum);
                    continue;
                }
                if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) continue;
                long size = safeSize(file);
                if (size > MAX_LIST_FILE_BYTES) {
                    skipped.merge("超大文件(>8MB)", 1, Integer::sum);
                } else if (BINARY_EXTENSIONS.contains(extension(file)) || sniffBinary(file)) {
                    skipped.merge("二进制/媒体", 1, Integer::sum);
                } else if(++listed>MAX_FILES) {
                    skipped.merge("文件清单数量上限",1,Integer::sum);
                }
            }
        } catch (IOException unreadable) {
            return "文件清单可能不完整：读取目录失败";
        }
        if (skipped.isEmpty()) return null;
        StringBuilder sb = new StringBuilder("清单已跳过：");
        boolean first = true;
        for (var entry : skipped.entrySet()) {
            if (!first) sb.append("；");
            sb.append(entry.getKey()).append(' ').append(entry.getValue()).append(" 个");
            first = false;
        }
        return sb.append("（这些不能按文本读取；方法与说明请读 markdown 或源码）").toString();
    }

    private static boolean sniffBinary(Path file) {
        try (var in = Files.newInputStream(file)) {
            return ImportedSkillCorpus.isBinary(in.readNBytes(SNIFF_BYTES));
        } catch (IOException unreadable) {
            return false;
        }
    }

    /**
     * 校验并解析一个「相对来源目录」的路径。
     *
     * <p>拒绝：绝对路径、盘符、{@code ..} 与 {@code .} 段、NUL、符号链接（含路径上任意一级）、
     * 规范化后不在目录内。只有真实存在的普通文件才通过。</p>
     *
     * @param root      来源目录
     * @param requested 请求路径
     * @return 规范化后的绝对路径
     */
    private static Path resolveInside(Path root, String requested) {
        String rel = requested.strip();
        if (rel.isEmpty() || rel.startsWith("/") || rel.startsWith("\\") || rel.matches("^[A-Za-z]:.*")
                || rel.indexOf('\u0000') >= 0) {
            throw unsafe(requested);
        }
        String normalized = rel.replace('\\', '/');
        for (String part : normalized.split("/")) {
            if (part.equals("..") || part.equals(".")) throw unsafe(requested);
        }
        Path base = root.toAbsolutePath().normalize();
        Path target = base.resolve(normalized).normalize();
        if (!target.startsWith(base) || target.equals(base)) throw unsafe(requested);
        Path cursor = base;
        for (Path part : base.relativize(target)) {
            cursor = cursor.resolve(part);
            if (Files.isSymbolicLink(cursor)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "source_path_unsafe",
                        "路径包含符号链接，已拒绝：" + requested);
            }
        }
        if (!Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "source_path_not_found",
                    "该来源目录下没有这个文件：" + requested);
        }
        return target;
    }

    /**
     * 读取文本文件；二进制 / 非 UTF-8 返回 415，超大返回 413。
     *
     * @param file 文件
     * @return 文本
     */
    private static String readTextFile(Path file) {
        try {
            long size = Files.size(file);
            if (size > MAX_LIST_FILE_BYTES) {
                throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "source_file_too_large",
                        "文件超过 8MB，不能按整篇文本读取：" + file.getFileName());
            }
            byte[] bytes = Files.readAllBytes(file);
            if (ImportedSkillCorpus.isBinary(bytes)) {
                throw new ApiException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "source_not_text",
                        "这是二进制文件，不能按文本读取：" + file.getFileName());
            }
            String text = new String(bytes, StandardCharsets.UTF_8);
            long bad = text.chars().filter(c -> c == '\uFFFD').count();
            if (bad > 0 && bad * 10 > text.length()) {
                throw new ApiException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "source_not_text",
                        "文件内容不是 UTF-8 文本：" + file.getFileName());
            }
            return text.replace("\r\n", "\n");
        } catch (IOException unreadable) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "source_read_failed",
                    "读取文件失败：" + unreadable.getMessage());
        }
    }

    private static ApiException unsafe(String requested) {
        return new ApiException(HttpStatus.BAD_REQUEST, "source_path_unsafe",
                "路径必须是该来源目录内的相对路径：" + requested);
    }

    private static void requireSafeSegment(String value, String id) {
        if (value.isBlank() || value.contains("/") || value.contains("\\") || value.contains("..")) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "source_path_unsafe", "来源 id 形状不合法：" + id);
        }
    }

    private static String normalizeRelative(String path) {
        return path == null ? "" : path.replace('\\', '/');
    }

    private static String normalizeVersion(String version) {
        return version == null || version.isBlank() ? "unknown" : version;
    }

    private static long safeSize(Path file) {
        try {
            return Files.size(file);
        } catch (IOException unreadable) {
            return 0;
        }
    }

    private static String extension(Path file) {
        String name = file.getFileName().toString();
        int dot = name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }
}
