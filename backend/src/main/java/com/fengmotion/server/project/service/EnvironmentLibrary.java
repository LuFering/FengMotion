package com.fengmotion.server.project.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.LocalStateStore.Document;
import org.springframework.http.HttpStatus;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.*;

import static com.fengmotion.server.project.service.ProjectEnvironmentService.*;

/** 只有显式用户入口可登记路径。项目和 Bot 始终从宿主记录解析，快照不能补发授权。 */
public final class EnvironmentLibrary {
    private static final String STORE = "environment-source-library";
    static final String GRANT = "environment-grant";
    private static final ObjectMapper JSON = new ObjectMapper();
    private final LocalStateStore store;

    private final ProjectEnvironmentService service;

    EnvironmentLibrary(LocalStateStore store, ProjectEnvironmentService service) { this.store = store; this.service = service; }

    public record Registration(String sourcePath, String name, String kind, String defaultLiveUrl,
                               List<String> defaultIncludePaths, Integer defaultMaxFiles, String note) {}
    public record SourceView(String sourceId, String name, String kind, String detectedKind, String displaySource,
                             String defaultLiveUrl, List<String> defaultIncludePaths, int defaultMaxFiles,
                             String note, String createdAt, String updatedAt, boolean available,
                             List<String> attachedProjectIds) {}
    public record Sources(List<SourceView> items) {}

    private static ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_arguments", "请核对环境源参数，变更目录需重新授权。");
    }

    static void validate(ObjectNode input, Set<String> fields) {
        for (var field : input.properties()) {
            var key = field.getKey();
            var value = field.getValue();
            if (!fields.contains(key)) throw invalid();
            if (key.equals("defaultIncludePaths")) {
                if (!value.isArray()) throw invalid();
                for (var path : value) if (!path.isTextual()) throw invalid();
            } else if (key.equals("defaultMaxFiles") ? !value.isInt() : !value.isTextual()) throw invalid();
        }
    }

    private List<Document> active(String namespace) {
        return store.listNamespaces(Set.of(namespace)).stream().filter(d -> !d.deleted()).toList();
    }

    private SourceView view(Document doc, List<Document> bindings) {
        var data = doc.data();
        boolean available;
        try { resolve(doc); available = true; }
        catch (ApiException unavailable) { available = false; }
        var projects = bindings.stream().filter(d -> doc.id().equals(d.data().path("sourceId").textValue()))
                .map(Document::projectId).distinct().sorted().toList();
        return new SourceView(doc.id(), data.path("name").asText(), data.path("kind").asText(),
                data.path("detectedKind").asText(), data.path("displaySource").asText(),
                data.path("defaultLiveUrl").asText(), JSON.convertValue(data.get("defaultIncludePaths"), new com.fasterxml.jackson.core.type.TypeReference<>() {}),
                data.path("defaultMaxFiles").asInt(), data.path("note").asText(), data.path("createdAt").asText(),
                data.path("updatedAt").asText(), available, projects);
    }

    public Sources list() {
        var bindings = active(GRANT);
        return new Sources(active(STORE).stream().map(doc -> view(doc, bindings))
                .sorted(Comparator.comparing(SourceView::updatedAt).reversed()).toList());
    }

    Document require(String id) {
        if (id == null || !id.matches("src-[a-f0-9-]{36}")) throw invalid();
        return store.find(STORE, id).filter(doc -> !doc.deleted()).orElseThrow(EnvironmentSource::denied);
    }

    Path resolve(Document doc) {
        var data = doc.data();
        String raw = data.path("normalizedPath").textValue();
        Path source = validateSourcePath(raw);
        if (!source.toString().equals(raw) || Files.isDirectory(source) != data.path("directory").asBoolean())
            throw EnvironmentSource.denied();
        return source;
    }

    public synchronized SourceView register(Registration request) {
        Path source = validateSourcePath(request.sourcePath());
        for (var entry : active(STORE)) {
            if (source.toString().equals(entry.data().path("normalizedPath").textValue()))
                throw new ApiException(HttpStatus.CONFLICT, "source_exists", "此来源已授权，请从环境源库挂载。");
        }
        String id = "src-" + UUID.randomUUID();
        String now = Instant.now().toString();
        String kind = normalizeKind(request.kind());
        String detected = service.detectKind(source, Files.isDirectory(source));
        var data = JSON.createObjectNode().put("sourceId", id).put("createdAt", now).put("kind", kind)
                .put("normalizedPath", source.toString()).put("directory", Files.isDirectory(source))
                .put("detectedKind", detected).put("displaySource", sanitizeDisplaySource(source));
        return save(data, 0, request, suggestName(source, "auto".equals(kind) ? detected : kind));
    }

    public synchronized SourceView edit(String id, ObjectNode changes) {
        validate(changes, Set.of("name", "defaultLiveUrl", "defaultIncludePaths", "defaultMaxFiles", "note"));
        var doc = require(id);
        ObjectNode data = doc.data().deepCopy();
        var merged = data.deepCopy().setAll(changes);
        return save(data, doc.revision(), new Registration(null, merged.path("name").asText(), null,
                merged.path("defaultLiveUrl").asText(), Arrays.asList(JSON.convertValue(merged.get("defaultIncludePaths"), String[].class)),
                merged.path("defaultMaxFiles").asInt(), merged.path("note").asText()), data.path("name").asText());
    }

    private SourceView save(ObjectNode data, long revision, Registration request, String fallback) {
        data.put("name", sanitizeName(request.name(), fallback)).put("note", sanitizeNote(request.note()))
                .put("defaultLiveUrl", validateOptionalLoopbackUrl(request.defaultLiveUrl()))
                .put("defaultMaxFiles", normalizeMaxFiles(request.defaultMaxFiles()))
                .put("updatedAt", Instant.now().toString())
                .set("defaultIncludePaths", JSON.valueToTree(sanitizeIncludePaths(request.defaultIncludePaths())));
        return view(store.put(STORE, data.path("sourceId").asText(), null, revision, data, false), active(GRANT));
    }

    InjectRequest injection(ObjectNode request) {
        validate(request, Set.of("sourceId", "name", "liveUrl", "note"));
        var doc = require(request.path("sourceId").textValue());
        var data = doc.data();
        return new InjectRequest(resolve(doc).toString(), request.path("name").asText(data.path("name").asText()),
                data.path("kind").asText(), request.path("note").asText(data.path("note").asText()),
                Arrays.asList(JSON.convertValue(data.get("defaultIncludePaths"), String[].class)),
                data.path("defaultMaxFiles").asInt(), request.path("liveUrl").asText(data.path("defaultLiveUrl").asText()));
    }

    synchronized void revoke(String id) {
        var doc = require(id);
        // 先关闭总授权，即使清理途中断电，遗留绑定也不能再次生效。
        store.put(STORE, id, null, doc.revision(), JSON.createObjectNode(), true);
        for (var grant : active(GRANT)) if (id.equals(grant.data().path("sourceId").textValue()))
            store.put(GRANT, grant.id(), grant.projectId(), grant.revision(), JSON.createObjectNode(), true);
    }
}
