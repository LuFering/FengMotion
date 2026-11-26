package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.creation.domain.CreationScope;
import com.fengmotion.server.creation.domain.CreationSessionAccess;
import com.fengmotion.server.creation.store.CreationTaskStore;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.domain.ProjectScene;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.store.CreationStateStore;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.project.store.ProjectSceneRepository;
import com.fengmotion.server.workflow.service.WorkflowProjectService;

/** 带 scope 的工作稿修改：按版本片长校验，范围以结构化段落写进 Agent 提示。 */
class ProjectDraftScopeTest {
    @TempDir Path root;
    private final ObjectMapper json = new ObjectMapper();

    private ProjectCreationService service(CreateAgentRunner agent, ProjectSceneRepository scenes) {
        var projects = mock(ProjectRepository.class);
        when(projects.findById("project")).thenReturn(Optional.of(new Project("project", "Draft", null, null, root.toString(), Instant.now())));
        var resources = mock(ResourceContextBuilder.class);
        when(resources.build(any())).thenReturn(ResourceContextBuilder.ResourceContext.EMPTY);
        return new ProjectCreationService(projects, scenes, agent, resources, new CreationStateStore(json),
                mock(CreationTaskStore.class), mock(CreationSessionAccess.class), new ProjectOperationLock(),
                mock(ProjectFilmRenderService.class), mock(WorkflowProjectService.class));
    }

    private ProjectSceneRepository versionThree() throws Exception {
        var scenes = mock(ProjectSceneRepository.class);
        var film = json.readTree("{\"kind\":\"project-render\",\"output\":{\"durationInFrames\":90,\"width\":1920,\"height\":1080,\"fps\":30}}");
        when(scenes.find("project")).thenReturn(Optional.of(new ProjectScene("project", 3, film, null, Instant.now())));
        return scenes;
    }

    private CreateRequest request(String id, long startMs, long endMs) throws Exception {
        var scope = json.readValue("{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":" + startMs
                + ",\"endMs\":" + endMs + "}}", CreationScope.class);
        return new CreateRequest("这一段里让中间的方块轻轻晃一下", null, null, 3L, null, id, null, null, null, null, null,
                null, null, "draft", ProjectWorktreeService.fingerprint(root), null, scope);
    }

    @Test void scopeBecomesAStructuredPromptSection() throws Exception {
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const A = 1;");
        var agent = mock(CreateAgentRunner.class);
        var instruction = new AtomicReference<String>();
        when(agent.run(any(Path.class), any(), any(), isNull(), eq("project"), isNull(), eq("scoped"), isNull())).thenAnswer(call -> {
            instruction.set(call.getArgument(1));
            Files.writeString(((Path) call.getArgument(0)).resolve("src/index.tsx"), "export const A = 2;");
            return new CreateAgentRunner.AgentOutcome("只让 1.0–2.0 秒中间的方块晃了一下", 3, true, true, true, "a", "b");
        });
        var result = service(agent, versionThree()).createDraft("project", request("scoped", 1000, 2000));
        assertEquals("edited", result.state());
        String text = instruction.get();
        assertTrue(text.contains("## 本轮修改范围（结构化参数，后端已校验）"), text);
        assertTrue(text.contains("- 时间段：1.000 秒 – 2.000 秒（1000–2000 毫秒；约第 30–59 帧，30 fps）"), text);
        assertTrue(text.indexOf("## 本轮修改范围") > text.indexOf("轻轻晃一下"), "段落跟在用户原话之后");
        assertTrue(text.contains("仅修改工作稿"), text);
    }

    @Test void scopeBeyondTheVersionIsRejectedBeforeTheAgentRuns() throws Exception {
        var agent = mock(CreateAgentRunner.class);
        var failure = assertThrows(ApiException.class,
                () -> service(agent, versionThree()).createDraft("project", request("too-long", 2000, 5000)));
        assertEquals("validation_error", failure.getCode());
        verifyNoInteractions(agent);
    }
}
