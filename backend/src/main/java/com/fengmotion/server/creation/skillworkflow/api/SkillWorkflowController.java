package com.fengmotion.server.creation.skillworkflow.api;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.fengmotion.server.creation.skillworkflow.domain.SkillWorkflowState;
import com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService;

import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;

/**
 * 来源技能步骤运行（契约 skills.md §9）。
 *
 * <p>GET 只读步骤状态；run 每次都受理一次「只改稿」的草稿作业（不渲染、不自动进入下一步）；
 * confirm 只把用户对当前产物的确认写进台账。出片仍由用户显式发起，这条链路不代替用户做出片决定。</p>
 */
@RestController
@RequestMapping("/api/projects/{projectId}/skill-workflow")
@RequiredArgsConstructor
public class SkillWorkflowController {
    private final SkillWorkflowService workflows;

    @ModelAttribute
    public void noCache(HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
    }

    /** 探测项目是否选用了可一键激活的多步外部视频技能（只读，未绑定时不报错）。 */
    @GetMapping("/candidate")
    public com.fengmotion.server.creation.service.ProjectWorkflowBindingService.CandidateSkill candidate(
            @PathVariable String projectId,
            @org.springframework.web.bind.annotation.RequestParam(value = "skillId", required = false) String skillId) {
        return workflows.candidate(projectId, skillId).orElse(null);
    }

    /** 一键将外部多步视频技能绑定并激活为本项目的导演步骤工作流，返回完整步骤状态。 */
    @PostMapping("/activate")
    public SkillWorkflowState activate(@PathVariable String projectId,
            @RequestBody(required = false) ActivateRequest request) {
        return workflows.activate(projectId, request == null ? null : request.skillId());
    }

    public record ActivateRequest(String skillId) { }

    /** 当前项目的步骤状态；作业已结束但尚未登记时，这里按作业终态补记（不重新提交）。 */
    @GetMapping
    public SkillWorkflowState read(@PathVariable String projectId) {
        return workflows.read(projectId);
    }

    /** 运行（或重新运行）某一步：返回受理后的状态，进度由 GET 轮询。 */
    @PostMapping("/run")
    public SkillWorkflowState run(@PathVariable String projectId, @RequestBody SkillWorkflowService.RunRequest request) {
        return workflows.run(projectId, request);
    }

    /** 确认当前等待确认的步骤产物：只推进状态，不调用模型、不渲染。 */
    @PostMapping("/confirm")
    public SkillWorkflowState confirm(@PathVariable String projectId, @RequestBody SkillWorkflowService.ConfirmRequest request) {
        return workflows.confirm(projectId, request);
    }

    /** 跳过不适用的可选步骤：只推进状态并记录原因，不调用模型、不渲染。 */
    @PostMapping("/skip")
    public SkillWorkflowState skip(@PathVariable String projectId, @RequestBody SkillWorkflowService.SkipRequest request) {
        return workflows.skip(projectId, request);
    }

    /** 读取某一步登记过的受控产物；只开放这一步、且内容与登记 hash 一致的文件。 */
    @GetMapping("/artifacts")
    public org.springframework.http.ResponseEntity<org.springframework.core.io.Resource> artifact(@PathVariable String projectId,
            @org.springframework.web.bind.annotation.RequestParam("stepId") String stepId,
            @org.springframework.web.bind.annotation.RequestParam("path") String path) {
        var content = workflows.artifactFile(projectId, stepId, path);
        String name = content.path().substring(content.path().lastIndexOf('/') + 1).toLowerCase();
        var type = name.endsWith(".png") ? org.springframework.http.MediaType.IMAGE_PNG
                : name.endsWith(".jpg") || name.endsWith(".jpeg") ? org.springframework.http.MediaType.IMAGE_JPEG
                : name.endsWith(".webp") ? org.springframework.http.MediaType.parseMediaType("image/webp")
                : name.endsWith(".md") || name.endsWith(".txt") ? new org.springframework.http.MediaType("text", "plain", java.nio.charset.StandardCharsets.UTF_8)
                : name.endsWith(".json") ? org.springframework.http.MediaType.APPLICATION_JSON
                : name.endsWith(".mp4") ? org.springframework.http.MediaType.parseMediaType("video/mp4")
                : name.endsWith(".webm") ? org.springframework.http.MediaType.parseMediaType("video/webm")
                : name.endsWith(".mp3") ? org.springframework.http.MediaType.parseMediaType("audio/mpeg")
                : name.endsWith(".wav") ? org.springframework.http.MediaType.parseMediaType("audio/wav")
                : org.springframework.http.MediaType.APPLICATION_OCTET_STREAM;
        return org.springframework.http.ResponseEntity.ok().contentType(type)
                .header(org.springframework.http.HttpHeaders.CONTENT_DISPOSITION, type.equals(org.springframework.http.MediaType.APPLICATION_OCTET_STREAM)?"attachment":"inline")
                .header("X-Content-Type-Options", "nosniff")
                .header("Content-Security-Policy", "sandbox")
                .header(org.springframework.http.HttpHeaders.ETAG, "\"" + sha(content.path()) + "\"")
                .body(new org.springframework.core.io.FileSystemResource(content.file()));
    }

    private static String sha(String value) {
        try {
            return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8))).substring(0, 16);
        } catch (java.security.NoSuchAlgorithmException missing) {
            return "artifact";
        }
    }
}
