package com.fengmotion.server.fx.service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.fx.domain.FxTechnique;
import com.fengmotion.server.fx.store.FxTechniqueRepository;
import com.fengmotion.server.render.service.RenderRuntimePaths;

/** 随 Remotion 分发的 kit 参数组件目录；不读取 workspace 外的 capabilities。 */
@Service
public class FxKitCatalogImporter {
    public static final String PROJECT = "fengmotion-kit-v2";
    private final FxTechniqueRepository repository;
    private final ObjectMapper json;
    private final String projectDir;

    public FxKitCatalogImporter(FxTechniqueRepository repository, ObjectMapper json,
            @Value("${fengmotion.remotion.project-dir:}") String projectDir) {
        this.repository = repository;
        this.json = json;
        this.projectDir = projectDir;
    }

    public record ImportResult(int total, int imported, int unchanged, String fingerprint) { }

    /** 稳定 ID + 内容指纹；重复启动不写目录，也不改收藏、最近浏览或本机执行状态。 */
    @Transactional
    public ImportResult importPackaged() {
        Path kit = RenderRuntimePaths.script(projectDir, "render-fx-preview.mjs")
                .getParent().resolve("kit/v2");
        return importFrom(kit);
    }

    @Transactional
    ImportResult importFrom(Path kit) {
        try {
            JsonNode catalog = json.readTree(Files.readString(kit.resolve("library/catalog.json")));
            if (catalog.path("schemaVersion").asInt() != 1 || !catalog.path("defaults").isObject()
                    || !catalog.path("items").isArray() || catalog.path("items").isEmpty()) {
                throw new IllegalStateException("kit v2 目录格式无效");
            }
            String fingerprint = fingerprint(kit);
            String sourceVersion = "v2+sha256:" + fingerprint;
            var ids = new HashSet<String>();
            var pending = new ArrayList<FxTechnique>();
            int unchanged = 0;
            for (JsonNode item : catalog.path("items")) {
                ObjectNode data = ((ObjectNode) catalog.path("defaults")).deepCopy();
                data.setAll((ObjectNode) item);
                data.remove("preview");
                String id = data.path("id").asText();
                String sourcePath = data.path("sourcePath").asText();
                if (!id.startsWith("kit-v2-") || !ids.add(id) || !sourcePath.startsWith("library/")
                        || !sourcePath.equals(item.path("preview").path("module").asText())
                        || !Files.isRegularFile(kit.resolve(sourcePath))
                        || !kit.resolve(sourcePath).toRealPath().startsWith(kit.toRealPath())) {
                    throw new IllegalStateException("kit v2 条目身份或预览入口无效：" + id);
                }
                var existing = repository.findById(id);
                if (existing.isPresent() && sourceVersion.equals(existing.get().sourceVersion())) {
                    unchanged++;
                    continue;
                }
                data.put("sourceKind", "kit");
                data.put("sourceProject", PROJECT);
                data.put("sourceVersion", sourceVersion);
                data.put("demo", false);
                data.put("kind", "component");
                data.put("execType", "composable");
                data.put("executionStatus", existing.map(t -> t.executionStatus().wire()).orElse("not-implemented"));
                data.put("importedAt", existing.map(FxTechnique::importedAt).orElseGet(Instant::now).toString());
                pending.add(json.treeToValue(data, FxTechnique.class));
            }
            // 先验证整份清单再落库；单条坏数据不能导致半份目录看起来已更新。
            pending.forEach(repository::upsert);
            return new ImportResult(ids.size(), pending.size(), unchanged, fingerprint);
        } catch (IOException failure) {
            throw new IllegalStateException("读取随包 kit v2 特效目录失败", failure);
        }
    }

    /** 清单、参数预览、组件实现和字体都进入指纹；组件更新不能复用旧目录身份。 */
    private static String fingerprint(Path kit) throws IOException {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (var paths = Files.walk(kit)) {
                for (Path file : paths.filter(Files::isRegularFile).sorted().toList()) {
                    digest.update(kit.relativize(file).toString().replace('\\', '/').getBytes(StandardCharsets.UTF_8));
                    digest.update((byte) 0);
                    digest.update(Files.readAllBytes(file));
                    digest.update((byte) 0);
                }
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
