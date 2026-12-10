package com.fengmotion.server.creation.api;

import java.io.IOException;
import java.nio.file.Path;
import java.time.Duration;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreationSessionAccess;
import com.fengmotion.server.creation.service.CreationAgentSessionStore;
import com.fengmotion.server.harness.client.NativeHarnesses;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.store.ProjectRepository;

import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;

/**
 * 会话上下文水位查询与手动压缩接口：
 * - {@code GET /context-usage}：只读回查该会话绑定原生引擎线程（如 Codex rollout）的最新上下文水位；
 * - {@code POST /compact}：调用底层原生引擎（Codex {@code thread/compact/start} / Claude {@code /compact}）压缩上下文。
 */
@RestController
@RequestMapping("/api/projects/{projectId}/chat-sessions/{sessionId}")
@RequiredArgsConstructor
public class SessionCompactController {
    private final ProjectRepository projects;
    private final ProjectOperationLock operations;
    private final NativeHarnesses nativeHarnesses;
    private final CreationSessionAccess sessionAccess;

    @ModelAttribute
    public void noCache(HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
    }

    public record CompactRequest(String harness, String model, String reasoningEffort) { }

    public record CompactResponse(boolean compacted, String harness, String message, Long promptTokens, Long contextWindow) { }

    public record ContextUsageResponse(boolean hasSession, String harness, Long promptTokens, Long cacheReadTokens, Long contextWindow) { }

    @GetMapping("/context-usage")
    public ContextUsageResponse contextUsage(@PathVariable String projectId, @PathVariable String sessionId,
                                             @RequestParam(value = "harness", required = false) String preferredHarness) {
        var project = projects.findById(projectId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "project_not_found", "项目不存在"));
        if (project.rootPath() == null || project.rootPath().isBlank()) {
            return new ContextUsageResponse(false, null, null, null, null);
        }
        Path root = Path.of(project.rootPath()).toAbsolutePath().normalize();
        var bindingOpt = CreationAgentSessionStore.findLatest(root, sessionId, preferredHarness);
        if (bindingOpt.isEmpty()) {
            return new ContextUsageResponse(false, null, null, null, null);
        }
        var binding = bindingOpt.get();
        if ("codex".equals(binding.harness())) {
            var usageOpt = nativeHarnesses.readCodexSessionUsage(binding.nativeSessionId());
            if (usageOpt.isPresent()) {
                var u = usageOpt.get();
                return new ContextUsageResponse(
                        true,
                        binding.harness(),
                        u.promptTokens() > 0 ? u.promptTokens() : null,
                        u.cacheReadTokens() >= 0 ? u.cacheReadTokens() : null,
                        u.contextWindow() > 0 ? u.contextWindow() : null);
            }
        }
        return new ContextUsageResponse(true, binding.harness(), null, null, null);
    }

    @PostMapping("/compact")
    public CompactResponse compact(@PathVariable String projectId, @PathVariable String sessionId,
                                   @RequestBody(required = false) CompactRequest body) {
        var project = projects.findById(projectId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "project_not_found", "项目不存在"));
        if (project.rootPath() == null || project.rootPath().isBlank()) {
            throw new ApiException(HttpStatus.CONFLICT, "project_root_missing", "项目目录不可用");
        }
        if (operations.isBusy(projectId)) {
            throw new ApiException(HttpStatus.CONFLICT, "project_busy", "当前正在制作中，请等本轮结束或停止后再压缩上下文");
        }
        Path root = Path.of(project.rootPath()).toAbsolutePath().normalize();
        String preferredHarness = body == null ? null : body.harness();
        var binding = CreationAgentSessionStore.findLatest(root, sessionId, preferredHarness)
                .orElseThrow(() -> new ApiException(HttpStatus.CONFLICT, "nothing_to_compact", "当前对话还没有可压缩的引擎会话上下文"));
        if (!NativeHarnesses.supports(binding.harness())) {
            throw new ApiException(HttpStatus.CONFLICT, "compact_unsupported", "当前引擎暂不支持手动压缩上下文");
        }
        var selection = new NativeHarnesses.Selection(
                binding.harness(),
                body != null && body.model() != null && !body.model().isBlank() ? body.model() : null,
                body != null && body.reasoningEffort() != null && !body.reasoningEffort().isBlank() ? body.reasoningEffort() : null);
        try {
            var result = nativeHarnesses.compactSession(selection, Path.of(binding.cwd()), binding.nativeSessionId(), Duration.ofMinutes(3));
            if (result.promptTokens() > 0 || result.contextWindow() > 0) {
                var usage = JsonNodeFactory.instance.objectNode();
                if (result.promptTokens() > 0) {
                    usage.put("promptTokens", result.promptTokens());
                    usage.put("cacheReadTokens", 0L);
                }
                if (result.contextWindow() > 0) usage.put("contextWindow", result.contextWindow());
                sessionAccess.updateLatestAssistantUsage(sessionId, usage);
            }
            return new CompactResponse(
                    result.compacted(),
                    result.harness(),
                    result.message(),
                    result.promptTokens() > 0 ? result.promptTokens() : null,
                    result.contextWindow() > 0 ? result.contextWindow() : null);
        } catch (IOException ex) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "compact_failed", ex.getMessage() == null ? "压缩上下文失败" : ex.getMessage());
        }
    }
}
