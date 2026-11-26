package com.fengmotion.server.skill.api;

import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.skill.service.SkillCatalog;

import lombok.RequiredArgsConstructor;

/**
 * 可用技能清单（契约 skills.md）：导入的 skill 包里每个 SKILL.md 都是一个技能，导入即可用。
 *
 * <p>只读清点与启用开关；不执行包内任何东西。创作时选用技能走创作请求的 {@code skill} 字段。</p>
 */
@RestController
@RequestMapping("/api/skills")
@RequiredArgsConstructor
public class SkillCatalogController {

    private final SkillCatalog catalog;

    /** 全部技能（含停用的），前端据 enabled 区分。 */
    @GetMapping
    public List<SkillCatalog.AvailableSkill> list() {
        return catalog.list();
    }

    /** 启用 / 停用。请求体 {@code {"enabled": true|false}}。 */
    @PutMapping("/{id}/enabled")
    public SkillCatalog.AvailableSkill setEnabled(@PathVariable String id, @RequestBody(required = false) EnabledRequest body) {
        if (body == null || body.enabled() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "缺少 enabled");
        }
        if (!SkillCatalog.validId(id)) throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "没有这个技能");
        return catalog.setEnabled(id, body.enabled());
    }

    public record EnabledRequest(Boolean enabled) {
    }
}
