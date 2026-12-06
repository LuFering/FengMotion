package com.fengmotion.server.creation.api;

import java.util.List;

import org.springframework.web.bind.annotation.*;

import com.fengmotion.server.creation.service.SkillFilmImport;

import lombok.RequiredArgsConstructor;

/** 原生技能自出成片：列出候选、由用户登记为项目版本（不经平台重渲）。 */
@RestController
@RequestMapping("/api/projects/{projectId}/skill-films")
@RequiredArgsConstructor
public class SkillFilmController {
    private final SkillFilmImport films;

    @ModelAttribute public void noCache(jakarta.servlet.http.HttpServletResponse response) { response.setHeader("Cache-Control", "no-store"); }

    @GetMapping
    public List<SkillFilmImport.Candidate> list(@PathVariable String projectId) { return films.candidates(projectId); }

    @PostMapping
    public SkillFilmImport.Imported register(@PathVariable String projectId, @RequestBody RegisterRequest body) {
        return films.importFilm(projectId, body == null ? null : body.path(), body == null || body.baseVersion() == null ? -1 : body.baseVersion());
    }

    public record RegisterRequest(String path, Long baseVersion) { }
}
