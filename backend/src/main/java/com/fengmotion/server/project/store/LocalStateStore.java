package com.fengmotion.server.project.store;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.HttpStatus;
import com.fengmotion.server.common.ApiException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import lombok.RequiredArgsConstructor;

/** Durable local application documents. Revisions prevent browser caches overwriting newer data. */
@Service
@RequiredArgsConstructor
public class LocalStateStore {
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    @org.springframework.beans.factory.annotation.Value("${fengmotion.local-documents.max-bytes:16000000}")
    private int maxBytes;
    private static final Set<String> NAMES = Set.of("bot-session", "bot-tool-grant", "environment-source-library", "environment-grant", "bot-task", "bot-definition", "bot-profile", "bot-binding", "bot-helper", "bot-disconnect", "workflow", "workflow-run", "review", "editor-document", "editor-render", "creation-request", "resource-evidence", "workflow-version", "source-render-request", "workbench-job", "version-review");

    // 内部委托沿用修订号协议，物理表名仅由固定映射决定，不向通用文档接口授权。
    private static String table(String namespace) {
        return switch (namespace) {
            case "bot-task" -> "bot_tasks";
            case "bot-definition", "bot-profile" -> "bot_definitions";
            case "bot-binding", "bot-helper", "bot-disconnect" -> "project_bot_bindings";
            default -> "local_documents";
        };
    }

    public java.util.Map<String, Integer> mountedMembersByPackage() {
        var result = new java.util.HashMap<String, Integer>();
        jdbc.query("""
                SELECT json_extract(data, '$.packageId') AS pkg,
                       count(DISTINCT project_id || ':' || json_extract(data, '$.botId')) AS members
                FROM project_bot_bindings WHERE namespace='bot-helper' AND deleted=0 GROUP BY pkg
                """, (org.springframework.jdbc.core.RowCallbackHandler) row -> result.put(row.getString("pkg"), row.getInt("members")));
        return result;
    }

    public List<Document> list(String namespace,String projectId,int limit) {
        if(!NAMES.contains(namespace) || limit<1 || limit>200) throw new ApiException(HttpStatus.BAD_REQUEST,"validation_error","文档查询参数无效");
        return jdbc.query("SELECT * FROM " + table(namespace) + " WHERE namespace=? AND project_id=? AND deleted=0 ORDER BY updated_at DESC, document_id LIMIT ?",(rs,row)->{
            try { return new Document(rs.getString("namespace"),rs.getString("document_id"),rs.getString("project_id"),rs.getLong("revision"),mapper.readTree(rs.getString("data")),false,rs.getString("updated_at")); }
            catch(Exception failure) { throw new IllegalStateException("本机文档无法读取",failure); }
        },namespace,projectId,limit);
    }

    /** 批量读取多个项目在指定命名空间下各自最新的一条未删除记录（用于项目状态派生，避免 N+1）。 */
    public java.util.Map<String, java.util.Map<String, Document>> findLatestByProjects(
            Set<String> namespaces, java.util.Collection<String> projectIds) {
        if (namespaces.isEmpty() || projectIds.isEmpty()) return java.util.Map.of();
        if (!NAMES.containsAll(namespaces)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "文档查询类型无效");
        }
        var ids = projectIds.stream().filter(java.util.Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return java.util.Map.of();
        if (ids.size() > 201) throw new IllegalArgumentException("项目状态批量查询最多201项");
        var orderedNs = namespaces.stream().sorted().toList();
        String nsPlaceholders = String.join(",", java.util.Collections.nCopies(orderedNs.size(), "?"));
        String idPlaceholders = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        var params = new java.util.ArrayList<Object>(orderedNs.size() + ids.size());
        params.addAll(orderedNs);
        params.addAll(ids);
        java.util.Map<String, java.util.Map<String, Document>> result = new java.util.HashMap<>();
        String sql = "SELECT namespace, document_id, project_id, revision, data, updated_at FROM local_documents "
                + "WHERE deleted=0 AND namespace IN (" + nsPlaceholders + ") AND project_id IN (" + idPlaceholders + ") "
                + "ORDER BY updated_at DESC, document_id DESC";
        jdbc.query(sql, (org.springframework.jdbc.core.RowCallbackHandler) rs -> {
            String pid = rs.getString("project_id");
            String ns = rs.getString("namespace");
            var byNs = result.computeIfAbsent(pid, k -> new java.util.HashMap<>());
            if (byNs.containsKey(ns)) return;
            try {
                byNs.put(ns, new Document(ns, rs.getString("document_id"), pid, rs.getLong("revision"),
                        mapper.readTree(rs.getString("data")), false, rs.getString("updated_at")));
            } catch (Exception ignored) {
                // 单条损坏文档不影响其他项目列表展示
            }
        }, params.toArray());
        return result;
    }
    @PostConstruct
    void init() {
        jdbc.execute("""
            CREATE TABLE IF NOT EXISTS local_documents (
              namespace TEXT NOT NULL, document_id TEXT NOT NULL, project_id TEXT,
              revision INTEGER NOT NULL, data TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
              updated_at TEXT NOT NULL, PRIMARY KEY(namespace, document_id)
            )
            """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_local_documents_project_kind ON local_documents(project_id,namespace,updated_at DESC)");
        for (var name : List.of("bot-task", "bot-definition", "bot-binding")) {
            String table = table(name);
            jdbc.execute("CREATE TABLE IF NOT EXISTS " + table + " (namespace TEXT NOT NULL, document_id TEXT NOT NULL, "
                    + "project_id TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, "
                    + "updated_at TEXT NOT NULL, PRIMARY KEY(namespace, document_id))");
            jdbc.execute("CREATE INDEX IF NOT EXISTS idx_" + table + "_project ON " + table + "(project_id,updated_at DESC)");
        }
        jdbc.update("INSERT OR IGNORE INTO bot_tasks SELECT * FROM local_documents WHERE namespace='bot-task'");
        jdbc.update("DELETE FROM local_documents WHERE namespace='bot-task' AND EXISTS (SELECT 1 FROM bot_tasks WHERE document_id=local_documents.document_id)");
        recoverOrphanedRunningJobs();
    }

    /** 服务重启后，将 local_documents 里前次进程遗留的 accepted/queued/running 孤儿作业收敛为 interrupted，防止永久触发 409 project_busy。 */
    private void recoverOrphanedRunningJobs() {
        String now = Instant.now().toString();
        var candidates = jdbc.query(
                "SELECT namespace, document_id, revision, data FROM local_documents "
                        + "WHERE deleted = 0 AND namespace IN ('creation-request','source-render-request','workbench-job') "
                        + "UNION ALL SELECT namespace, document_id, revision, data FROM bot_tasks WHERE deleted=0",
                (rs, row) -> new Object[]{rs.getString("namespace"), rs.getString("document_id"), rs.getLong("revision"), rs.getString("data")});
        for (Object[] item : candidates) {
            try {
                JsonNode parsed = mapper.readTree((String) item[3]);
                if (!(parsed instanceof com.fasterxml.jackson.databind.node.ObjectNode obj)) continue;
                String state = obj.path("state").asText("");
                if ("accepted".equals(state) || "queued".equals(state) || "running".equals(state) || "bot-task".equals(item[0]) && "cancelling".equals(state)) {
                    obj.put("state", "interrupted");
                    if ("bot-task".equals(item[0])) {
                        obj.put("updatedAt", now).put("summary", "服务已重启，任务中断，请重新委托。").put("phase", "任务中断");
                        if (obj.has("startedAt")) obj.put("finishedAt", System.currentTimeMillis());
                    }
                    if (!obj.hasNonNull("error") || obj.path("error").asText("").isBlank()) {
                        obj.put("error", "应用在制作过程中重启，未完成的改动未生效，可以重新发送");
                    }
                    jdbc.update("UPDATE " + table((String)item[0]) + " SET revision=revision+1, data=?, updated_at=? WHERE namespace=? AND document_id=? AND revision=?",
                            obj.toString(), now, item[0], item[1], item[2]);
                }
            } catch (Exception ignored) { }
        }
    }
    public record Document(String namespace, String id, String projectId, long revision, JsonNode data, boolean deleted, String updatedAt) {}
    public record Page(List<Document> items, String nextCursor) { }
    private record Cursor(String namespace, String id, List<String> filter, String projectId) { }

    public Page page(Set<String> namespaces, String projectId, String cursor, int limit) {
        if (namespaces.isEmpty() || !NAMES.containsAll(namespaces) || limit < 1 || limit > 200
                || projectId != null && (projectId.isBlank() || projectId.length() > 200)) throw invalidQuery();
        var ordered = namespaces.stream().sorted().toList();
        String placeholders = String.join(",", java.util.Collections.nCopies(ordered.size(), "?"));
        StringBuilder sql = new StringBuilder("SELECT * FROM local_documents WHERE namespace IN (" + placeholders + ")");
        var parameters = new java.util.ArrayList<Object>(ordered);
        if (projectId != null) { sql.append(" AND project_id=?"); parameters.add(projectId); }
        if (cursor != null) {
            Cursor decoded;
            try {
                if (cursor.length() > 4096) throw invalidQuery();
                decoded = mapper.readerFor(Cursor.class).with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY,
                        com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                        .readValue(java.util.Base64.getUrlDecoder().decode(cursor));
                if (decoded == null || !ordered.equals(decoded.filter()) || !java.util.Objects.equals(projectId, decoded.projectId())
                        || decoded.namespace() == null || !namespaces.contains(decoded.namespace()) || decoded.id() == null || decoded.id().isBlank()
                        || decoded.id().length() > 200) throw invalidQuery();
            } catch (java.io.IOException | IllegalArgumentException failure) { throw invalidQuery(); }
            sql.append(" AND (namespace>? OR (namespace=? AND document_id>?))");
            parameters.add(decoded.namespace()); parameters.add(decoded.namespace()); parameters.add(decoded.id());
        }
        sql.append(" ORDER BY namespace,document_id LIMIT ?");
        parameters.add(limit + 1);
        String boundedQuery = sql.toString().replace("SELECT *", "SELECT *, length(CAST(data AS BLOB)) AS payload_bytes");
        record Batch(List<Document> items, boolean more) { }
        var batch = jdbc.query(boundedQuery, (org.springframework.jdbc.core.ResultSetExtractor<Batch>) rows -> {
            var items = new java.util.ArrayList<Document>();
            long bytes = 0;
            int budget = maxBytes > 0 ? maxBytes : 16000000;
            while (rows.next()) {
                long size = rows.getLong("payload_bytes");
                if (items.size() == limit || !items.isEmpty() && bytes + size > budget) return new Batch(List.copyOf(items), true);
                if (size > budget) throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "document_corrupt", "文档超过允许大小，请核对本机记录");
                try {
                    items.add(new Document(rows.getString("namespace"), rows.getString("document_id"), rows.getString("project_id"),
                            rows.getLong("revision"), mapper.readTree(rows.getString("data")), rows.getInt("deleted") != 0, rows.getString("updated_at")));
                } catch (java.io.IOException failure) {
                    throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "document_corrupt", "本页文档内容损坏，请核对本机记录");
                }
                bytes += size;
            }
            return new Batch(List.copyOf(items), false);
        }, parameters.toArray());
        var items = batch.items();
        String next = null;
        if (batch.more()) {
            var last = items.getLast();
            try { next = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(
                    mapper.writeValueAsBytes(new Cursor(last.namespace(), last.id(), ordered, projectId))); }
            catch (java.io.IOException failure) { throw new IllegalStateException("无法编码文档游标", failure); }
        }
        return new Page(items, next);
    }

    private static ApiException invalidQuery() {
        return new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "文档查询参数或游标无效");
    }
    public List<Document> list() {
        return jdbc.query("SELECT * FROM local_documents ORDER BY namespace, document_id", (rs, row) -> {
            try { return new Document(rs.getString("namespace"), rs.getString("document_id"), rs.getString("project_id"), rs.getLong("revision"), mapper.readTree(rs.getString("data")), rs.getInt("deleted") != 0, rs.getString("updated_at")); }
            catch (Exception e) { throw new IllegalStateException("本机文档无法读取", e); }
        });
    }

    public List<Document> listNamespaces(Set<String> namespaces) {
        if(namespaces.isEmpty() || !NAMES.containsAll(namespaces)) throw new ApiException(HttpStatus.BAD_REQUEST,"validation_error","文档查询类型无效");
        var ordered=namespaces.stream().sorted().toList();
        String placeholders=String.join(",",java.util.Collections.nCopies(ordered.size(),"?"));
        return jdbc.query("SELECT * FROM local_documents WHERE namespace IN ("+placeholders+") ORDER BY namespace,document_id",(rs,row)->{
            try { return new Document(rs.getString("namespace"),rs.getString("document_id"),rs.getString("project_id"),rs.getLong("revision"),mapper.readTree(rs.getString("data")),rs.getInt("deleted")!=0,rs.getString("updated_at")); }
            catch(Exception failure) { throw new IllegalStateException("本机文档无法读取",failure); }
        },ordered.toArray());
    }
    public java.util.Optional<Document> find(String namespace,String id) {
        return jdbc.query("SELECT * FROM " + table(namespace) + " WHERE namespace=? AND document_id=?", (rs,row)->{
            try{return new Document(rs.getString("namespace"),rs.getString("document_id"),rs.getString("project_id"),rs.getLong("revision"),mapper.readTree(rs.getString("data")),rs.getInt("deleted")!=0,rs.getString("updated_at"));}
            catch(Exception e){throw new IllegalStateException("本机文档无法读取",e);}
        },namespace,id).stream().findFirst();
    }
    @lombok.Locked
    public Document put(String namespace, String id, String projectId, long expectedRevision, JsonNode data, boolean deleted) {
        if (!NAMES.contains(namespace) || id == null || id.isBlank() || id.length() > 200 || expectedRevision<0 || expectedRevision==Long.MAX_VALUE || data == null
                || data.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length > (maxBytes > 0 ? maxBytes : 16000000)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "文档类型、身份或大小无效");
        }
        var old = jdbc.query("SELECT revision, data, project_id, deleted FROM " + table(namespace) + " WHERE namespace=? AND document_id=?", (rs, row) -> new Object[]{rs.getLong(1), rs.getString(2), rs.getString(3), rs.getInt(4)}, namespace, id);
        long version = old.isEmpty() ? 0 : (Long)old.getFirst()[0];
        // Equal retries are successful even after a lost response.
        if (!old.isEmpty() && data.toString().equals(old.getFirst()[1]) && java.util.Objects.equals(projectId, old.getFirst()[2]) && (deleted ? 1 : 0) == (Integer)old.getFirst()[3]) {
            return new Document(namespace, id, projectId, version, data, deleted, jdbc.queryForObject("SELECT updated_at FROM " + table(namespace) + " WHERE namespace=? AND document_id=?", String.class, namespace, id));
        }
        if(!old.isEmpty() && namespace.equals("workflow-version"))throw new ApiException(HttpStatus.CONFLICT,"document_conflict","已保存的工作流版本快照不能覆盖");
        if (version != expectedRevision) throw new ApiException(HttpStatus.CONFLICT, "document_conflict", "这份记录已在其他页面更新。本次更改已保留在浏览器备份，请重新读取后核对。");
        String at = Instant.now().toString();
        if (version == 0) {
            // 顶栏、对话卡与父回合可能同时答复同一个问题。创建设在同一把存储锁内，重启后仍能判重。
            if ("bot-task".equals(namespace) && data.hasNonNull("previousTaskId")
                    && Boolean.TRUE.equals(jdbc.queryForObject("""
                    SELECT EXISTS(SELECT 1 FROM bot_tasks WHERE project_id=? AND deleted=0
                    AND json_extract(data,'$.previousTaskId')=?)
                    """, Boolean.class, projectId, data.get("previousTaskId").asText()))) {
                throw new ApiException(HttpStatus.CONFLICT, "task_already_answered", "这条追问已经答复，请查看后续任务。");
            }
            int inserted = jdbc.update("INSERT INTO " + table(namespace) + " VALUES(?,?,?,?,?,?,?) ON CONFLICT(namespace,document_id) DO NOTHING", namespace,id,projectId,1,data.toString(),deleted ? 1 : 0,at);
            if (inserted != 1) throw new ApiException(HttpStatus.CONFLICT,"document_conflict","记录已由其他页面创建，请重新读取");
        } else if (jdbc.update("UPDATE " + table(namespace) + " SET project_id=?, revision=revision+1, data=?, deleted=?, updated_at=? WHERE namespace=? AND document_id=? AND revision=?", projectId,data.toString(),deleted ? 1 : 0,at,namespace,id,version) != 1) {
            throw new ApiException(HttpStatus.CONFLICT,"document_conflict","记录已更新，请重新读取");
        }
        return new Document(namespace,id,projectId,version+1,data,deleted,at);
    }
}
