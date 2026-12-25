package com.fengmotion.server.project.service;

import com.fengmotion.server.common.ApiException;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import com.fengmotion.server.project.store.ProjectDataRepository;
import com.fengmotion.server.project.store.ProjectDataRepository.ProjectChanges;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ProjectUpdateService {
    private static final Set<String> FIELDS = Set.of("name", "tagline", "stage", "genomeId", "targetDurationMs", "width", "height", "fps");
    private final ProjectDataRepository repository;
    private final ProjectQueryService query;
    public ProjectUpdateService(ProjectDataRepository repository, ProjectQueryService query) { this.repository = repository; this.query = query; }

    @Transactional
    public com.fengmotion.server.project.api.dto.ProjectDetail update(String id, String etag, Map<String, Object> values) {
        if (etag == null || etag.isBlank()) throw new ApiException(HttpStatus.PRECONDITION_FAILED, "precondition_failed", "缺少 If-Match");
        if (!FIELDS.containsAll(values.keySet())) throw invalid();
        var current = repository.findActiveById(id)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
        if (!etag.equals(current.etag())) throw new ApiException(HttpStatus.PRECONDITION_FAILED, "precondition_failed", "项目已被修改");
        Object name = values.containsKey("name") ? values.get("name") : current.name();
        Object tagline = values.containsKey("tagline") ? values.get("tagline") : current.tagline();
        Object stage = values.containsKey("stage") ? values.get("stage") : current.stage();
        Object genome = values.containsKey("genomeId") ? values.get("genomeId") : current.genomeId();
        Object duration = values.containsKey("targetDurationMs") ? values.get("targetDurationMs") : current.targetDurationMs();
        Object widthRaw = values.containsKey("width") ? values.get("width") : current.width();
        Object heightRaw = values.containsKey("height") ? values.get("height") : current.height();
        Object fpsRaw = values.containsKey("fps") ? values.get("fps") : current.fps();
        if (!(name instanceof String n) || n.isBlank() || n.length() > 200 || !(tagline instanceof String)
                || !(stage instanceof String s) || !Set.of("idea", "draft", "editing", "rendering", "done").contains(s)
                || (genome != null && !(genome instanceof String))
                || (duration != null && (!(duration instanceof Integer || duration instanceof Long) || ((Number) duration).longValue() < 0))) throw invalid();
        Integer width = parseDimension(widthRaw);
        Integer height = parseDimension(heightRaw);
        Double fps = parseFps(fpsRaw);
        String nextEtag = UUID.randomUUID().toString();
        ProjectChanges changes = new ProjectChanges((String) name, (String) tagline, (String) stage,
                (String) genome, duration == null ? null : ((Number) duration).longValue(), width, height, fps);
        int changed = repository.updateIfMatch(id, etag, changes, Instant.now(), nextEtag);
        if (changed == 0) throw new ApiException(HttpStatus.PRECONDITION_FAILED, "precondition_failed", "项目已被修改");
        return query.get(id);
    }

    private Integer parseDimension(Object raw) {
        if (raw == null) return null;
        if (!(raw instanceof Integer || raw instanceof Long)) throw invalid();
        long value = ((Number) raw).longValue();
        if (value < 16 || value > 7680) throw invalid();
        return (int) value;
    }

    private Double parseFps(Object raw) {
        if (raw == null) return null;
        if (!(raw instanceof Number num)) throw invalid();
        double value = num.doubleValue();
        if (!Double.isFinite(value) || value < 1 || value > 240) throw invalid();
        return value;
    }

    /**
     * 归档项目：项目行与目录都保留，只是不再出现在查询与列表里。
     *
     * <p>归档只隐藏项目，不终止执行。物理删除由 ProjectPurgeService 在独占准入、
     * 未完成任务检查和源码写入锁保护下处理，不经过本方法。</p>
     *
     * @param id 项目 ID
     * @throws ApiException 项目不存在或已归档时抛出 404
     */
    public void archive(String id) {
        if (repository.archiveIfActive(id, Instant.now()) == 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在");
        }
    }

    private ApiException invalid() { return new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "项目更新参数无效"); }
}
