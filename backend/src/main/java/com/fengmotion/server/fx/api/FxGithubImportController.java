package com.fengmotion.server.fx.api;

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

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.fx.domain.FxStates;
import com.fengmotion.server.fx.service.FxCapabilityImporter;
import com.fengmotion.server.fx.service.capability.CapabilitySource;
import com.fengmotion.server.fx.service.capability.FrontMatterSource;
import com.fengmotion.server.fx.service.preview.FxImportStills;

/**
 * 从 GitHub 导入：只保存用户选中的文件，不执行第三方仓库。
 *
 * <p>认三种文件（2026-11-24 起），与对话框的识别规则一一对应：</p>
 * <ul>
 *   <li>{@code *.tsx} —— 画面组件源码，默认「组件特效」</li>
 *   <li>{@code SKILL.md} —— 技能说明，front matter 读 name / description，默认「创作风格」</li>
 *   <li>{@code style.json} —— 风格目录元数据（cn / en / category_cn / line_cn），默认「创作风格」</li>
 * </ul>
 * <p>每个文件可带 {@code kind} 覆盖默认类型（对话框里的「导入为」）。说明文字只取文件里真有的，
 * 没有就留空，不从正文里编一句。</p>
 */
@RestController
@RequestMapping("/api/fx-techniques/github")
public class FxGithubImportController {
    private static final int MAX_FILES = 60;
    private static final int MAX_BYTES = 300_000;

    private final FxCapabilityImporter importer;
    private final FxImportStills stills;
    private final Path root;
    private final ObjectMapper json = new ObjectMapper();

    public FxGithubImportController(FxCapabilityImporter importer, FxImportStills stills,
                                    @Value("${fengmotion.data-dir}") String dataDir) {
        this.importer = importer;
        this.stills = stills;
        this.root = Path.of(dataDir).resolve("fx-github-sources");
    }

    /** @param kind 可选：component / shot / style；为空按文件类型取默认 */
    public record SourceFile(String path, String code, String kind) {}
    public record ImportRequest(String owner, String repo, String commit, List<SourceFile> files) {}
    public record ImportResponse(int imported, List<String> ids) {}

    enum FileType { TSX, SKILL, STYLE }

    @PostMapping("/import")
    public ImportResponse importSources(@RequestBody ImportRequest request) throws Exception {
        if (request == null || request.owner() == null || request.repo() == null || request.commit() == null
                || !request.owner().matches("[A-Za-z0-9-]{1,39}")
                || !request.repo().matches("[A-Za-z0-9_.-]{1,100}")
                || !request.commit().matches("[0-9a-f]{40}")
                || request.files() == null || request.files().isEmpty() || request.files().size() > MAX_FILES) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "仓库信息或条目数量无效");
        }
        String repo = request.owner().toLowerCase(Locale.ROOT) + "/" + request.repo().toLowerCase(Locale.ROOT);
        var parsed = new ArrayList<CapabilitySource.ParsedItem>();
        var stillItems = new ArrayList<FxImportStills.Item>();
        Map<String, FxStates.Kind> kinds = new LinkedHashMap<>();
        for (var file : request.files()) {
            FileType type = validate(file);
            String id = "github:" + sha(repo + "\n" + file.path());
            String contentHash = sha(file.code());
            String ext = type == FileType.TSX ? ".tsx" : type == FileType.SKILL ? ".md" : ".json";
            Path target = root.resolve(contentHash + ext);
            Files.createDirectories(root);
            if (!Files.exists(target)) Files.writeString(target, file.code(), StandardCharsets.UTF_8);
            String url = "https://github.com/" + request.owner() + "/" + request.repo() + "/blob/" + request.commit() + "/" + file.path();
            var item = toItem(type, id, file, repo, url, request.commit(), target);
            parsed.add(item);
            kinds.put(id, kindOf(type, file.kind()));
            if (type == FileType.TSX) stillItems.add(new FxImportStills.Item(id, item.name(), target));
        }
        int n = importer.importItems(parsed, kinds);
        /* 导入的 TSX 只出静帧、不出视频：导入请求先返回，静帧在后台出完后写回封面 */
        stills.submit(stillItems);
        return new ImportResponse(n, parsed.stream().map(CapabilitySource.ParsedItem::id).toList());
    }

    /** 路径与内容校验：相对路径、不越级、文件类型在白名单内、不超过大小上限 */
    static FileType validate(SourceFile file) {
        if (file == null || file.path() == null || file.code() == null || file.code().isBlank()
                || file.path().length() > 500 || file.path().startsWith("/") || file.path().contains("..")
                || file.path().contains("\\") || file.code().getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "文件路径或内容无效");
        }
        String base = file.path().substring(file.path().lastIndexOf('/') + 1);
        if (base.toLowerCase(Locale.ROOT).endsWith(".tsx")) return FileType.TSX;
        if (base.equals("SKILL.md")) return FileType.SKILL;
        if (base.equals("style.json")) return FileType.STYLE;
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "只支持 .tsx、SKILL.md、style.json：" + base);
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

    private CapabilitySource.ParsedItem toItem(FileType type, String id, SourceFile file, String repo,
            String url, String commit, Path target) throws Exception {
        String path = file.path();
        String dir = path.contains("/") ? path.substring(0, path.lastIndexOf('/')) : "";
        String dirName = dir.contains("/") ? dir.substring(dir.lastIndexOf('/') + 1) : dir;
        String parentDir = dir.contains("/") ? dir.substring(0, dir.lastIndexOf('/')) : "";
        String category = parentDir.contains("/") ? parentDir.substring(parentDir.lastIndexOf('/') + 1) : parentDir;
        String name;
        String nameEn = "";
        String intent = "";
        switch (type) {
            case TSX -> {
                name = path.substring(path.lastIndexOf('/') + 1).replaceFirst("(?i)\\.tsx$", "");
                category = dirName;
            }
            case SKILL -> {
                Map<String, String> meta = FrontMatterSource.readFrontMatter(file.code());
                /* 没有 front matter 的 SKILL.md 仍算技能：目录名就是名字，描述留空 */
                name = nonBlank(meta.get("name"), dirName.isBlank() ? "SKILL" : dirName);
                intent = nonBlank(meta.get("description"), "");
            }
            case STYLE -> {
                JsonNode node;
                try {
                    node = json.readTree(file.code());
                } catch (Exception bad) {
                    throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "style.json 不是有效 JSON：" + path);
                }
                name = nonBlank(text(node, "cn"), nonBlank(text(node, "name"), dirName));
                nameEn = text(node, "en");
                intent = nonBlank(text(node, "line_cn"), text(node, "line"));
                category = nonBlank(text(node, "category_cn"), nonBlank(text(node, "category"), category));
            }
            default -> throw new IllegalStateException();
        }
        return new CapabilitySource.ParsedItem(id, name, nameEn, intent, category, List.of(), List.of(), List.of(), "",
                repo, url, commit, "", "", "", target.toString());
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
