package com.fengmotion.server.asset.store;

import java.text.CollationKey;
import java.text.Collator;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.Pagination;

/** 素材库只读投影。先按范围与搜索统计各媒体类型，再取本页 ID，避免对整库反序列化。 */
@Repository
public class AssetLibraryReader {
    private static final Set<String> TYPES = Set.of("image", "video", "audio", "font", "doc");
    private static final String UNREFERENCED = "NOT EXISTS (SELECT 1 FROM resource_refs r "
            + "WHERE r.resource_kind='asset' AND r.resource_id=a.id)";
    private static final String TAGS = "json_each(CASE WHEN json_valid(a.tags_json) THEN a.tags_json ELSE '[]' END)";
    private static final String TAGGED = "EXISTS (SELECT 1 FROM " + TAGS + " t WHERE t.value=:tag)";
    private static final Pattern DIGITS = Pattern.compile("[0-9]+");
    private final NamedParameterJdbcTemplate jdbc;

    public AssetLibraryReader(NamedParameterJdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record Page(List<String> ids, int page, int total, int libraryTotal, Map<String, Integer> mediaCounts) {}
    public record Tag(String name, int count) {}
    public record Organization(Map<String, Long> counts, Map<String, Integer> projects,
                               Map<String, Integer> folders, List<Tag> tags) {}

    public Page page(String scope, String term, String type, String order, int page, int limit) {
        Pagination.requireValidLimit(limit, "每页数量需在 1 到 " + Pagination.MAX_LIMIT + " 之间");
        if (page < 1 || !(type.equals("all") || TYPES.contains(type))) throw invalid();
        Map<String, Object> args = new HashMap<>();
        String from = " FROM assets a WHERE " + scopeFilter(scope, args);
        if (!term.isBlank()) {
            args.put("term", term.strip().toLowerCase(Locale.ROOT));
            // instr 按字面量匹配，用户输入的 %、_ 和反斜线都不是通配符。
            from += " AND (instr(lower(name), :term)>0 OR instr(lower(license_details), :term)>0"
                    + " OR EXISTS (SELECT 1 FROM " + TAGS + " t WHERE instr(lower(t.value), :term)>0))";
        }
        Map<String, Integer> counts = new LinkedHashMap<>();
        TYPES.forEach(t -> counts.put(t, 0));
        jdbc.query("SELECT media_type, COUNT(*)" + from + " GROUP BY media_type", args,
                rs -> { counts.put(rs.getString(1), rs.getInt(2)); });
        int inScope = counts.values().stream().mapToInt(Integer::intValue).sum();
        int libraryTotal = scope.equals("all") && term.isBlank() ? inScope
                : jdbc.getJdbcTemplate().queryForObject("SELECT COUNT(*) FROM assets", Integer.class);
        int total = type.equals("all") ? inScope : counts.get(type);
        if (!type.equals("all")) {
            from += " AND media_type=:type";
            args.put("type", type);
        }
        // 记录在另一窗口被删除时，原页可能已不存在。先限制页码再计算偏移，避免乘法溢出。
        int actual = Math.min(page, Math.max(0, total - 1) / limit + 1);
        int offset = (actual - 1) * limit;
        List<String> ids;
        if (order.equals("name")) {
            ids = byName(from, args, offset, limit);
        } else {
            String sort = switch (order) {
                case "recent" -> "";
                case "used" -> "last_used_at DESC, ";
                case "size" -> "size_bytes DESC, ";
                case "duration" -> "coalesce(duration_ms, 0) DESC, ";
                default -> throw invalid();
            };
            args.put("offset", offset);
            args.put("limit", limit);
            ids = jdbc.queryForList("SELECT id" + from + " ORDER BY " + sort
                    + "created_at DESC, id ASC LIMIT :limit OFFSET :offset", args, String.class);
        }
        return new Page(ids, actual, total, libraryTotal, counts);
    }

    private static String scopeFilter(String scope, Map<String, Object> args) {
        int separator = scope.indexOf(':');
        String value = scope.substring(separator + 1);
        if (value.isBlank()) throw invalid();
        args.put("value", value);
        return switch (scope) {
            case "all" -> "1=1";
            case "favorites" -> { args.put("tag", "★"); yield TAGGED; }
            case "recent" -> "last_used_at IS NOT NULL";
            case "unassigned" -> "project_id IS NULL";
            case "imported", "generated" -> "source_type=:value";
            case "builtin" -> "source_type IN ('builtin','sample')";
            case "review:pending", "review:needs_review" -> "review_status=:value";
            case "license:unknown", "license:restricted" -> "license_status=:value";
            case "refs:none" -> UNREFERENCED;
            default -> {
                if (separator < 0) throw invalid();
                yield switch (scope.substring(0, separator)) {
                    case "proj" -> "project_id=:value";
                    case "folder" -> "folder_id=:value";
                    case "tag" -> { args.put("tag", value); yield TAGGED; }
                    case "type" -> { if (!TYPES.contains(value)) throw invalid(); yield "media_type=:value"; }
                    default -> throw invalid();
                };
            }
        };
    }

    /** SQLite NOCASE 不按中文和自然数字排序。仅名称排序读取匹配的名称、ID，不读取媒体及引用。 */
    private List<String> byName(String from, Map<String, Object> args, int offset, int limit) {
        record Entry(String id, CollationKey key) {}
        var collator = Collator.getInstance(Locale.CHINA);
        var names = jdbc.query("SELECT id, name" + from + " ORDER BY created_at DESC, id ASC", args,
                (rs, index) -> {
                    String key = DIGITS.matcher(rs.getString(2)).replaceAll(match -> {
                        String digits = match.group().replaceFirst("^0+(?!$)", "");
                        return Integer.toString(1_000_000_000 + digits.length()) + digits;
                    });
                    return new Entry(rs.getString(1), collator.getCollationKey(key));
                });
        names.sort(Comparator.comparing(Entry::key));
        return names.stream().skip(offset).limit(limit).map(Entry::id).toList();
    }

    /** 分类菜单按需读取，翻页和键入时不做标签、文件夹与引用关系全库统计。 */
    public Organization organization() {
        String sql = """
                SELECT count(*) AS 'all', coalesce(sum(size_bytes),0) AS totalBytes,
                    count(*) FILTER (WHERE %s) AS favorites,
                    count(last_used_at) AS recent,
                    count(*) FILTER (WHERE project_id IS NULL) AS unassigned,
                    count(*) FILTER (WHERE source_type='imported') AS imported,
                    count(*) FILTER (WHERE source_type='generated') AS generated,
                    count(*) FILTER (WHERE source_type IN ('builtin','sample')) AS builtin,
                    count(*) FILTER (WHERE review_status='pending') AS pending,
                    count(*) FILTER (WHERE review_status='needs_review') AS needsReview,
                    count(*) FILTER (WHERE license_status='unknown') AS licenseUnknown,
                    count(*) FILTER (WHERE license_status='restricted') AS restricted,
                    count(*) FILTER (WHERE %s) AS refsNone FROM assets a
                """.formatted(TAGGED, UNREFERENCED);
        Map<String, Long> counts = new LinkedHashMap<>();
        jdbc.queryForMap(sql, Map.of("tag", "★")).forEach((k, v) -> counts.put(k, ((Number) v).longValue()));
        List<Tag> tags = jdbc.getJdbcTemplate().query("SELECT t.value, COUNT(DISTINCT a.id) AS n FROM assets a, "
                + TAGS + " t WHERE t.type='text' AND t.value <> '★' GROUP BY t.value ORDER BY n DESC, t.value LIMIT 10",
                (rs, i) -> new Tag(rs.getString(1), rs.getInt(2)));
        return new Organization(counts, groupCounts("project_id"), groupCounts("folder_id"), tags);
    }

    private Map<String, Integer> groupCounts(String column) {
        Map<String, Integer> counts = new LinkedHashMap<>();
        jdbc.getJdbcTemplate().query("SELECT " + column + ", COUNT(*) FROM assets WHERE " + column
                + " IS NOT NULL GROUP BY " + column, rs -> { counts.put(rs.getString(1), rs.getInt(2)); });
        return counts;
    }

    private static ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "素材范围、排序、类型或页码无效");
    }
}
