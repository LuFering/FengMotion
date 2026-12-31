package com.fengmotion.server.project.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.Pagination;
import com.fengmotion.server.project.api.dto.ProjectDetail;
import com.fengmotion.server.project.domain.ProjectScene;
import com.fengmotion.server.project.domain.ProjectMediaSummary;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.ProjectDataRepository;
import com.fengmotion.server.project.store.ProjectDataRepository.ProjectData;
import com.fengmotion.server.project.store.ProjectDataRepository.Sort;
import com.fengmotion.server.project.store.ProjectSceneRepository;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * 提供项目详情和分页列表查询。
 *
 * <p>
 * 本类负责校验查询参数、处理分页游标、批量装配真实派生状态 {@code workState} 及响应；
 * 具体数据库查询交给 {@link ProjectDataRepository}、{@link ProjectSceneRepository} 与 {@link LocalStateStore}。
 * 归档项目不会出现在查询结果中。
 * </p>
 */
@Service
public class ProjectQueryService {
    private static final Set<String> WORK_STATE_NAMESPACES = Set.of("creation-request", "source-render-request");
    private static final Set<String> ACTIVE_STATES = Set.of("accepted", "queued", "running", "cancelling");
    private static final Set<String> FAILED_STATES = Set.of("failed", "interrupted");

    private final ProjectDataRepository repository;
    private final ProjectSceneRepository scenes;
    private final LocalStateStore documents;
    private final ProjectMediaSummary media;

    @Autowired
    public ProjectQueryService(ProjectDataRepository repository, ProjectSceneRepository scenes, LocalStateStore documents,
                               ProjectMediaSummary media) {
        this.media = media;
        this.repository = repository;
        this.scenes = scenes;
        this.documents = documents;
    }

    /** 兼容仅注入项目与场景仓储的单测构造器。 */
    public ProjectQueryService(ProjectDataRepository repository, ProjectSceneRepository scenes) {
        this(repository, scenes, null, (items, verify) -> Map.of());
    }

    /**
     * 查询单个未归档项目的详情。
     *
     * @param id 项目 ID
     * @return 项目详情
     * @throws ApiException 项目不存在或已归档时抛出 404
     */
    public ProjectDetail get(String id) {
        var data = repository.findActiveById(id)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
        var scene = scenes.find(id).orElse(null);
        var docs = documents == null ? Map.<String, LocalStateStore.Document>of()
                : documents.findLatestByProjects(WORK_STATE_NAMESPACES, List.of(id)).getOrDefault(id, Map.of());
        var counts = scene == null ? Map.<String, ProjectMediaSummary.Counts>of() : media.current(Map.of(id, scene), true);
        return map(data, scene, docs, counts);
    }

    /**
     * 按条件查询未归档项目，并返回一页结果。
     *
     * @param stage  可选的项目阶段；空字符串视为不筛选
     * @param q      可选的名称或简介搜索词
     * @param sort   排序方式；未指定时按更新时间降序
     * @param cursor 上一页返回的游标；首次查询可不传
     * @param limit  每页数量，范围为 1 至 200
     * @return 当前页项目及下一页游标；没有下一页时游标为 null
     * @throws ApiException 查询参数无效时抛出 400
     */
    public Page list(String stage, String q, String sort, String cursor, int limit) {
        Pagination.requireValidLimit(limit, "项目查询参数无效");
        Sort order = switch (sort == null || sort.isEmpty() ? "updated_desc" : sort) {
            case "updated_desc" -> Sort.UPDATED_DESC;
            case "updated_asc" -> Sort.UPDATED_ASC;
            case "name_asc" -> Sort.NAME_ASC;
            default -> throw invalid();
        };
        if (stage != null && stage.isEmpty())
            stage = null;
        if (stage != null && !Set.of("idea", "draft", "editing", "rendering", "done").contains(stage))
            throw invalid();
        int offset = Pagination.decodeOffsetCursor(cursor, "项目查询参数无效");
        String keyword = q == null ? "" : q;
        var data = repository.findActive(stage, keyword, order, limit + 1, offset);
        var ids = data.stream().map(ProjectData::id).toList();
        var sceneMap = scenes.findCurrentSummaries(ids);
        var docsByProject = documents == null ? Map.<String, Map<String, LocalStateStore.Document>>of()
                : documents.findLatestByProjects(WORK_STATE_NAMESPACES, ids);
        var counts = media.current(sceneMap, false);
        List<ProjectDetail> rows = data.stream()
                .map(item -> map(item, sceneMap.get(item.id()), docsByProject.getOrDefault(item.id(), Map.of()), counts))
                .toList();
        boolean more = rows.size() > limit;
        String next = more ? Pagination.encodeCursor(offset + limit) : null;
        return new Page(more ? rows.subList(0, limit) : rows, next);
    }

    private ProjectDetail map(ProjectData data, ProjectScene scene, Map<String, LocalStateStore.Document> docs,
                              Map<String, ProjectMediaSummary.Counts> counts) {
        JsonNode film = scene == null ? null : scene.film();
        Long target = data.targetDurationMs();
        var summary = ProjectContentSummary.from(film, counts.getOrDefault(data.id(), ProjectMediaSummary.Counts.EMPTY));
        int width = data.width() != null && data.width() > 0 ? data.width() : summary.width();
        int height = data.height() != null && data.height() > 0 ? data.height() : summary.height();
        double fps = data.fps() != null && Double.isFinite(data.fps()) && data.fps() >= 1 && data.fps() <= 240
                ? data.fps() : summary.fps();
        var workState = deriveWorkState(data, scene, docs);
        return new ProjectDetail(data.id(), data.name(), data.tagline(), data.stage(), data.genomeId(), summary.durationMs(), target,
                summary.counts(), null, data.rootPath(),
                data.createdAt(), data.updatedAt(), data.etag(),
                new ProjectDetail.Settings(width, height, fps, target == null ? 0 : target, data.genomeId()),
                workState);
    }

    static ProjectDetail.WorkState deriveWorkState(
            ProjectData data, ProjectScene scene, Map<String, LocalStateStore.Document> docs) {
        boolean hasWorktree = hasFilmConfig(data.rootPath());
        long latestVersion = scene != null && scene.present() ? scene.version() : 0L;
        Instant sceneAt = scene != null ? scene.updatedAt() : null;

        var creationDoc = docs.get("creation-request");
        var renderDoc = docs.get("source-render-request");
        String creationState = creationDoc == null ? null : creationDoc.data().path("state").asText(null);
        String creationPhase = creationDoc == null ? null : blankToNull(creationDoc.data().path("phase").asText(null));
        boolean creationAskOnly = creationDoc != null && creationDoc.data().path("request").path("askOnly").asBoolean(false);
        String renderState = renderDoc == null ? null : renderDoc.data().path("state").asText(null);

        Instant creationAt = creationDoc == null ? null : parseInstant(creationDoc.updatedAt());
        Instant renderAt = renderDoc == null ? null : parseInstant(renderDoc.updatedAt());
        Instant projectAt = parseInstant(data.updatedAt());
        Instant latestActivity = maxInstant(projectAt, creationAt, renderAt, sceneAt);

        String activeJobKind = null;
        String activeJobPhase = null;
        String state;
        if (renderState != null && ACTIVE_STATES.contains(renderState)) {
            state = "rendering";
            activeJobKind = "render";
            activeJobPhase = blankToNull(renderDoc.data().path("phase").asText(null));
        } else if (creationState != null && ACTIVE_STATES.contains(creationState)) {
            state = "creating";
            activeJobKind = "creation";
            activeJobPhase = creationPhase;
        } else if ("awaiting_info".equals(creationState)) {
            state = "awaiting_info";
        } else if (isFailureAfterRender(renderState, renderAt, sceneAt)
                || isFailureAfterRender(creationState, creationAt, sceneAt)) {
            state = "failed";
        } else if (latestVersion > 0) {
            boolean dirtyByCreation = ("edited".equals(creationState) || "completed".equals(creationState))
                    && !creationAskOnly
                    && creationAt != null
                    && (sceneAt == null || creationAt.isAfter(sceneAt));
            state = dirtyByCreation ? "draft_dirty" : "rendered";
        } else if (hasWorktree) {
            state = "preview_ready";
        } else {
            state = "idle";
        }

        String lastTurnState = creationState;
        if (lastTurnState == null && renderState != null) lastTurnState = renderState;
        String lastActivityAt = latestActivity == null ? data.updatedAt() : latestActivity.toString();
        return new ProjectDetail.WorkState(state, hasWorktree, latestVersion, activeJobKind, activeJobPhase,
                lastTurnState, lastActivityAt);
    }

    private static boolean isFailureAfterRender(String jobState, Instant jobAt, Instant sceneAt) {
        if (jobState == null || !FAILED_STATES.contains(jobState)) return false;
        if (sceneAt == null || jobAt == null) return true;
        return !jobAt.isBefore(sceneAt);
    }

    private static boolean hasFilmConfig(String rootPath) {
        if (rootPath == null || rootPath.isBlank()) return false;
        try {
            return Files.isRegularFile(Path.of(rootPath).resolve(ProjectFilmConfig.FILE_NAME), java.nio.file.LinkOption.NOFOLLOW_LINKS);
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }

    private static Instant parseInstant(String iso) {
        if (iso == null || iso.isBlank()) return null;
        try { return Instant.parse(iso); } catch (RuntimeException ignored) { return null; }
    }

    private static Instant maxInstant(Instant... values) {
        Instant best = null;
        for (Instant value : values) {
            if (value == null) continue;
            if (best == null || value.isAfter(best)) best = value;
        }
        return best;
    }

    private ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "项目查询参数无效");
    }

    public record Page(List<ProjectDetail> items, String nextCursor) {
    }
}
