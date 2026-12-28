package com.fengmotion.server.fx.api;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Stream;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.fx.domain.FxStates;
import com.fengmotion.server.fx.service.FxCapabilityImporter;
import com.fengmotion.server.fx.service.capability.CapabilitySource;
import com.fengmotion.server.fx.service.capability.FrontMatterSource;
import com.fengmotion.server.fx.service.github.FxGithubRepoCache;
import com.fengmotion.server.fx.service.github.FxGithubRepoCache.Snapshot;
import com.fengmotion.server.fx.service.github.FxRepoFiles;
import com.fengmotion.server.fx.service.github.FxTsxBundler;
import com.fengmotion.server.fx.service.preview.FxImportStills;

/**
 * 从 GitHub 导入特效源码。
 *
 * <p>第九轮 N-FE-C 起由后端访问 GitHub：{@code /scan} 按 commit 下载一次仓库 zip 到本机缓存并识别文件
 * （组件 / 演示 / 入口），{@code /import} 从同一份缓存读源码；浏览器不再直连 api.github.com，
 * 失败时返回中文原因（限流、找不到、网络）。</p>
 *
 * <p>导入 TSX 时把组件和它引用的同仓库文件合成单文件（esbuild，不执行仓库代码），存进特效库的是合成后的文件；
 * 另出一份带示例 props 的预览包装给静帧用。合成失败照常入库（存原文件），原因写进 previewNote，卡片如实显示。</p>
 *
 * <p>名称与说明只取文件里真有的字段（SKILL.md front matter、style.json、TSX 开头的 JSDoc），没有就留空，不编。</p>
 */
@RestController
@RequestMapping("/api/fx-techniques/github")
public class FxGithubImportController {
    private static final int MAX_FILES = 60;
    private static final int MAX_BYTES = 300_000;
    private static final int MAX_CANDIDATES = 2000;
    static final String PREVIEW_EXPORT = "__FmPreview";

    private final FxCapabilityImporter importer;
    private final FxImportStills stills;
    private final FxGithubRepoCache repos;
    private final FxTsxBundler bundler;
    private final Path root;
    private final ObjectMapper json = new ObjectMapper();

    public FxGithubImportController(FxCapabilityImporter importer, FxImportStills stills, FxGithubRepoCache repos,
                                    FxTsxBundler bundler, @Value("${fengmotion.data-dir}") String dataDir) {
        this.importer = importer;
        this.stills = stills;
        this.repos = repos;
        this.bundler = bundler;
        this.root = Path.of(dataDir).resolve("fx-github-sources");
    }

    /** @param kind 可选：component / shot / style；为空按文件类型取默认。code 为空时从扫描缓存读 */
    public record SourceFile(String path, String code, String kind) {}
    public record ImportRequest(String owner, String repo, String commit, List<SourceFile> files) {}
    /** bundled：带上了同仓库依赖、合成成单文件的 TSX 条数 */
    public record ImportResponse(int imported, List<String> ids, int bundled) {}

    public record ScanRequest(String owner, String repo, String ref, String subPath) {}
    /** role：component / demo / entry；roleNote 为演示、入口的白话说明 */
    public record ScanFile(String id, String path, String fileType, String role, String roleNote,
                           String name, String description, String category, boolean tooLarge) {}
    public record ScanResponse(String owner, String repo, String commit, String ref, List<ScanFile> files) {}

    enum FileType { TSX, SKILL, STYLE }

    record Info(String name, String nameEn, String intent, String category) {}

    @PostMapping("/scan")
    public ScanResponse scan(@RequestBody ScanRequest request) throws Exception {
        if (request == null) throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_request", "仓库地址无效");
        String sub = normalizeSub(request.subPath());
        String ref = request.ref() == null || request.ref().isBlank() ? null : request.ref().strip();
        Snapshot snapshot = repos.fetch(request.owner(), request.repo(), ref);
        String repo = repoKey(request.owner(), request.repo());
        List<String> paths;
        try (Stream<Path> walk = Files.walk(snapshot.dir())) {
            paths = walk.filter(Files::isRegularFile)
                    .map(p -> snapshot.dir().relativize(p).toString().replace('\\', '/'))
                    .filter(p -> sub.isEmpty() || p.startsWith(sub + "/"))
                    .filter(p -> FxRepoFiles.typeOf(p) != null)
                    .sorted().toList();
        }
        if (paths.isEmpty()) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "invalid_request",
                    sub.isEmpty() ? "仓库里没有找到可识别的文件（支持 .tsx、SKILL.md、style.json）"
                            : "目录 " + sub + " 里没有找到可识别的文件（支持 .tsx、SKILL.md、style.json）");
        }
        if (paths.size() > MAX_CANDIDATES) {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "invalid_request",
                    "可识别文件超过 " + MAX_CANDIDATES + " 个，请粘贴子目录的 /tree/ 链接缩小范围");
        }
        List<ScanFile> files = new ArrayList<>();
        for (String path : paths) {
            Path file = snapshot.dir().resolve(path);
            long size = Files.size(file);
            boolean tooLarge = size > MAX_BYTES;
            String code = tooLarge ? null : new String(Files.readAllBytes(file), StandardCharsets.UTF_8);
            FileType type = toType(FxRepoFiles.typeOf(path));
            FxRepoFiles.Role role = FxRepoFiles.roleOf(path, code);
            Info info = describe(type, path, code, false);
            files.add(new ScanFile(entryId(repo, path), path, type.name().toLowerCase(Locale.ROOT), role.wire(), role.note(),
                    info.name(), info.intent(), info.category(), tooLarge));
        }
        return new ScanResponse(snapshot.owner(), snapshot.repo(), snapshot.commit(), ref, files);
    }

    /** 一条待入库的文件；TSX 有缓存时先打包，bundle 为打包请求 */
    private record Pending(String id, SourceFile source, FileType type, FxTsxBundler.Request bundle) {}

    @PostMapping("/import")
    public ImportResponse importSources(@RequestBody ImportRequest request) throws Exception {
        if (request == null || request.owner() == null || request.repo() == null || request.commit() == null
                || !request.owner().matches("[A-Za-z0-9-]{1,39}")
                || !request.repo().matches("[A-Za-z0-9_.-]{1,100}")
                || !request.commit().matches("[0-9a-f]{40}")
                || request.files() == null || request.files().isEmpty() || request.files().size() > MAX_FILES) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "仓库信息或条目数量无效");
        }
        String repo = repoKey(request.owner(), request.repo());
        boolean needsCache = request.files().stream().anyMatch(f -> f != null && (f.code() == null || f.code().isBlank()));
        Optional<Snapshot> snapshot = needsCache
                ? Optional.of(repos.ensure(request.owner(), request.repo(), request.commit()))
                : repos.cached(request.owner(), request.repo(), request.commit());
        Files.createDirectories(root);

        List<Pending> pending = new ArrayList<>();
        List<FxTsxBundler.Request> bundles = new ArrayList<>();
        for (var raw : request.files()) {
            SourceFile source = withCode(raw, snapshot);
            FileType type = validate(source);
            String id = entryId(repo, source.path());
            FxTsxBundler.Request bundle = null;
            if (type == FileType.TSX && snapshot.isPresent()) {
                Path base = snapshot.get().dir();
                Path entry = base.resolve(source.path()).normalize();
                if (entry.startsWith(base) && Files.isRegularFile(entry)) {
                    bundle = new FxTsxBundler.Request(id, base, entry,
                            Files.createTempFile(root, ".bundle-", ".tsx"), Files.createTempFile(root, ".preview-", ".tsx"),
                            exportHint(source.path()));
                    bundles.add(bundle);
                }
            }
            pending.add(new Pending(id, source, type, bundle));
        }

        Map<String, FxTsxBundler.Result> results = bundler.bundle(bundles);
        var parsed = new ArrayList<CapabilitySource.ParsedItem>();
        var stillItems = new ArrayList<FxImportStills.Item>();
        Map<String, FxStates.Kind> kinds = new LinkedHashMap<>();
        int bundled = 0;
        try {
            for (Pending p : pending) {
                SourceFile file = p.source();
                String ext = p.type() == FileType.TSX ? ".tsx" : p.type() == FileType.SKILL ? ".md" : ".json";
                Path target;
                if (p.bundle() != null) {
                    FxTsxBundler.Result r = results.getOrDefault(p.id(), new FxTsxBundler.Result(false, 0, null, "打包没有返回结果", null));
                    if (r.ok() && Files.size(p.bundle().out()) > 0) {
                        bundled++;
                        target = store(root, Files.readString(p.bundle().out(), StandardCharsets.UTF_8), ext);
                        if (r.previewError() == null && Files.size(p.bundle().preview()) > 0) {
                            Path preview = store(root.resolve("previews"), Files.readString(p.bundle().preview(), StandardCharsets.UTF_8), ".tsx");
                            stills.note(p.id(), null);
                            stillItems.add(new FxImportStills.Item(p.id(), PREVIEW_EXPORT, preview));
                        } else {
                            stills.note(p.id(), r.previewError() == null ? "预览包装没有生成" : r.previewError());
                        }
                    } else {
                        /* 合不成单文件：照常入库（原文件），预览如实写原因，不硬渲染 */
                        target = store(root, file.code(), ext);
                        stills.note(p.id(), "没能把引用的文件一起带上：" + (r.error() == null ? "打包失败" : r.error()));
                    }
                } else {
                    target = store(root, file.code(), ext);
                    if (p.type() == FileType.TSX) {
                        stills.note(p.id(), null);
                        stillItems.add(new FxImportStills.Item(p.id(), describe(p.type(), file.path(), file.code(), true).name(), target));
                    }
                }
                String url = "https://github.com/" + request.owner() + "/" + request.repo() + "/blob/" + request.commit() + "/" + file.path();
                parsed.add(toItem(p.type(), p.id(), file, repo, url, request.commit(), target));
                kinds.put(p.id(), kindOf(p.type(), file.kind()));
            }
        } finally {
            for (FxTsxBundler.Request b : bundles) {
                Files.deleteIfExists(b.out());
                Files.deleteIfExists(b.preview());
            }
        }
        int n = importer.importItems(parsed, kinds);
        /* 导入的 TSX 只出静帧、不出视频：导入请求先返回，静帧在后台出完后写回封面 */
        stills.submit(stillItems);
        return new ImportResponse(n, parsed.stream().map(CapabilitySource.ParsedItem::id).toList(), bundled);
    }

    /** 没带源码的条目从缓存读；路径先按同一套规则校验，防止读到缓存目录外 */
    private static SourceFile withCode(SourceFile file, Optional<Snapshot> snapshot) throws IOException {
        if (file == null || file.code() != null && !file.code().isBlank()) return file;
        validatePath(file.path());
        Path base = snapshot.orElseThrow().dir();
        Path source = base.resolve(file.path()).normalize();
        if (!source.startsWith(base) || !Files.isRegularFile(source)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "仓库里找不到 " + file.path() + "，请重新识别");
        }
        if (Files.size(source) > MAX_BYTES) {
            throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "package_too_large", file.path() + " 超过 300 KB，不能导入");
        }
        return new SourceFile(file.path(), new String(Files.readAllBytes(source), StandardCharsets.UTF_8), file.kind());
    }

    /** 路径与内容校验：相对路径、不越级、文件类型在白名单内、不超过大小上限 */
    static FileType validate(SourceFile file) {
        if (file == null || file.code() == null || file.code().isBlank()
                || file.code().getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "文件路径或内容无效");
        }
        validatePath(file.path());
        String base = file.path().substring(file.path().lastIndexOf('/') + 1);
        if (base.toLowerCase(Locale.ROOT).endsWith(".tsx")) return FileType.TSX;
        if (base.equals("SKILL.md")) return FileType.SKILL;
        if (base.equals("style.json")) return FileType.STYLE;
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "只支持 .tsx、SKILL.md、style.json：" + base);
    }

    static void validatePath(String path) {
        if (path == null || path.isBlank() || path.length() > 500 || path.startsWith("/") || path.contains("..")
                || path.contains("\\") || path.indexOf('\0') >= 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "文件路径或内容无效");
        }
    }

    static FxStates.Kind kindOf(FileType type, String requested) {
        if (requested != null && !requested.isBlank()) {
            if (!requested.matches("component|shot|style")) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "kind 取值无效：" + requested);
            }
            return FxStates.Kind.fromWire(requested);
        }
        return type == FileType.TSX ? FxStates.Kind.COMPONENT : FxStates.Kind.STYLE;
    }

    /** pop-highlight.tsx → PopHighlight：打包时优先预览这个导出 */
    static String exportHint(String path) {
        String base = path.substring(path.lastIndexOf('/') + 1).replaceFirst("(?i)\\.tsx$", "");
        StringBuilder out = new StringBuilder();
        for (String part : base.split("[^A-Za-z0-9]+")) {
            if (part.isEmpty()) continue;
            out.append(Character.toUpperCase(part.charAt(0))).append(part.substring(1));
        }
        return out.toString();
    }

    static String normalizeSub(String subPath) {
        if (subPath == null) return "";
        String sub = subPath.strip().replaceAll("^/+|/+$", "");
        if (sub.contains("..") || sub.contains("\\") || sub.length() > 300) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_request", "子目录无效");
        }
        return sub;
    }

    private static FileType toType(FxRepoFiles.FileType type) {
        return switch (type) {
            case TSX -> FileType.TSX;
            case SKILL -> FileType.SKILL;
            case STYLE -> FileType.STYLE;
        };
    }

    /** strict=false 时（扫描）style.json 解析失败不报错，名字退回目录名 */
    private Info describe(FileType type, String path, String code, boolean strict) {
        String dir = path.contains("/") ? path.substring(0, path.lastIndexOf('/')) : "";
        String dirName = dir.contains("/") ? dir.substring(dir.lastIndexOf('/') + 1) : dir;
        String parentDir = dir.contains("/") ? dir.substring(0, dir.lastIndexOf('/')) : "";
        String parentName = parentDir.contains("/") ? parentDir.substring(parentDir.lastIndexOf('/') + 1) : parentDir;
        return switch (type) {
            case TSX -> new Info(path.substring(path.lastIndexOf('/') + 1).replaceFirst("(?i)\\.tsx$", ""), "",
                    FxRepoFiles.leadingDoc(code), dirName);
            case SKILL -> {
                Map<String, String> meta = code == null ? Map.of() : FrontMatterSource.readFrontMatter(code);
                /* 没有 front matter 的 SKILL.md 仍算技能：目录名就是名字，描述留空 */
                yield new Info(nonBlank(meta.get("name"), dirName.isBlank() ? "SKILL" : dirName), "",
                        nonBlank(meta.get("description"), ""), parentName);
            }
            case STYLE -> {
                JsonNode node = null;
                try {
                    if (code != null) node = json.readTree(code);
                } catch (Exception bad) {
                    if (strict) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "style.json 不是有效 JSON：" + path);
                }
                yield new Info(nonBlank(text(node, "cn"), nonBlank(text(node, "name"), dirName)), text(node, "en"),
                        nonBlank(text(node, "line_cn"), text(node, "line")),
                        nonBlank(text(node, "category_cn"), nonBlank(text(node, "category"), parentName)));
            }
        };
    }

    private CapabilitySource.ParsedItem toItem(FileType type, String id, SourceFile file, String repo,
            String url, String commit, Path target) {
        Info info = describe(type, file.path(), file.code(), true);
        return new CapabilitySource.ParsedItem(id, info.name(), info.nameEn(), info.intent(), info.category(),
                List.of(), List.of(), List.of(), "", repo, url, commit, "", "", "", target.toString());
    }

    /** 按内容哈希落盘，同内容只存一份 */
    private static Path store(Path dir, String code, String ext) throws Exception {
        Files.createDirectories(dir);
        Path target = dir.resolve(sha(code) + ext);
        if (!Files.exists(target)) Files.writeString(target, code, StandardCharsets.UTF_8);
        return target;
    }

    private static String repoKey(String owner, String repo) {
        return owner.toLowerCase(Locale.ROOT) + "/" + repo.toLowerCase(Locale.ROOT);
    }

    /** 与前端 entryId 一致：github: + sha256(小写 owner/repo + 换行 + 路径) */
    static String entryId(String repo, String path) throws Exception {
        return "github:" + sha(repo + "\n" + path);
    }

    private static String text(JsonNode node, String key) {
        JsonNode v = node == null ? null : node.get(key);
        return v == null || !v.isTextual() ? "" : v.asText().strip();
    }

    private static String nonBlank(String value, String fallback) {
        return value == null || value.isBlank() ? (fallback == null ? "" : fallback) : value.strip();
    }

    private static String sha(String value) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
    }
}
