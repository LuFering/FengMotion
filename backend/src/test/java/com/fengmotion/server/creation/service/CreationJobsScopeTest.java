package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.creation.domain.CreationScope;
import com.fengmotion.server.creation.domain.CreationSessionAccess;
import com.fengmotion.server.creation.store.CreationTaskStore;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.ProjectRepository;

/** 创作任务结果原样回显 scope（契约 §12.2）。 */
class CreationJobsScopeTest {
    @TempDir Path dir;

    @Test void executionModeSurvivesRequestRebuildAndRetry() throws Exception {
        var json = new ObjectMapper();
        var request = json.readValue("""
                {"intent":"测试","outputMode":"draft","harness":"codex","model":"a","executionMode":"fast","reasoningEffort":"high"}
                """, CreateRequest.class).withSkill("none").withSkillStep(null);
        request.validateOutputMode();
        assertEquals("fast", request.engineSelection().executionMode());
        assertEquals(new CreationJobs.RequestedSelection("codex", "a", "high", "fast"),
                CreationJobs.RequestedSelection.from(json.valueToTree(request)));

        var legacy = json.readValue("{\"intent\":\"测试\",\"outputMode\":\"draft\"}", CreateRequest.class);
        legacy.validateOutputMode();
        assertFalse(json.valueToTree(legacy).has("executionMode"));
    }

    @Test void unsupportedModesCannotBeSilentlyApplied() throws Exception {
        var json = new ObjectMapper();
        var input = json.createObjectNode().put("intent", "测试").put("outputMode", "ask")
                .put("harness", "claude").put("model", "a").put("executionMode", "ultracode");
        json.treeToValue(input, CreateRequest.class).validateOutputMode();
        input.put("reasoningEffort", "high");
        assertThrows(ApiException.class, () -> json.treeToValue(input, CreateRequest.class).validateOutputMode());
        input.remove("reasoningEffort");
        input.put("harness", "codex");
        assertThrows(ApiException.class, () -> json.treeToValue(input, CreateRequest.class).validateOutputMode());
        input.put("executionMode", "fast").put("outputMode", "render");
        assertThrows(ApiException.class, () -> json.treeToValue(input, CreateRequest.class).validateOutputMode());
        input.put("harness", "opencode").put("outputMode", "draft");
        assertThrows(ApiException.class, () -> json.treeToValue(input, CreateRequest.class).validateOutputMode());
    }

    @Test void resultEchoesTheScope() throws Exception {
        var json = new ObjectMapper();
        var store = new LocalStateStore(new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:" + dir.resolve("scope.db"))), json);
        var init = LocalStateStore.class.getDeclaredMethod("init");
        init.setAccessible(true);
        init.invoke(store);
        var projects = mock(ProjectRepository.class);
        when(projects.findById("project")).thenReturn(Optional.of(new Project("project", "Film", null, null, dir.toString(), Instant.now())));
        var creation = mock(ProjectCreationService.class);
        String scopeText = "{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":1039,\"endMs\":2113}}";
        var request = new CreateRequest("晃一下", null, null, 3L, null, "scope-job", null, null, "opencode", "provider/glm", "high", null, null,
                "draft", "files=1;sha256=empty", null, json.readValue(scopeText, CreationScope.class));
        when(creation.createDraft("project", request)).thenReturn(
                new ProjectCreationService.CreateOutcome("edited", "只晃了中间方块", 5, null, null, null, List.of()));
        var jobs = new CreationJobs(store, mock(CreationTaskStore.class), creation, projects, mock(CreationSessionAccess.class), json);
        try {
            jobs.submit("project", request);
            for (int i = 0; i < 100 && !jobs.get("project", "scope-job").state().equals("edited"); i++) Thread.sleep(10);
            var job = jobs.get("project", "scope-job");
            assertEquals(new CreationJobs.RequestedSelection("opencode", "provider/glm", "high"), job.selection());
            var result = job.result();
            assertEquals(json.readTree(scopeText), json.readTree(json.writeValueAsString(result.path("scope"))));
        } finally {
            jobs.close();
        }
    }

    @Test void resultEchoesAnnotationsUnchanged() throws Exception {
        var json = new ObjectMapper();
        var store = new LocalStateStore(new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:" + dir.resolve("notes.db"))), json);
        var init = LocalStateStore.class.getDeclaredMethod("init");
        init.setAccessible(true);
        init.invoke(store);
        var projects = mock(ProjectRepository.class);
        when(projects.findById("project")).thenReturn(Optional.of(new Project("project", "Film", null, null, dir.toString(), Instant.now())));
        var creation = mock(ProjectCreationService.class);
        String scopeText = "{\"kind\":\"annotations\",\"baseVersion\":3,\"items\":["
                + "{\"instruction\":\"  这段字幕改成蓝色 \",\"scope\":{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":0,\"endMs\":1000,\"liveDurationMs\":6000}}},"
                + "{\"instruction\":\"标题晃一下\",\"scope\":{\"kind\":\"trackClip\",\"baseVersion\":3,\"timeRange\":{\"startMs\":1000,\"endMs\":2000},"
                + "\"clip\":{\"origin\":\"live\",\"trackId\":\"t\",\"trackName\":\"文字\",\"clipId\":\"c\",\"clipName\":\"主标题\"}}}]}";
        var request = new CreateRequest("两处调整", null, null, 3L, null, "notes-job", null, null, null, null, null, null, null,
                "draft", "files=1;sha256=empty", null, json.readValue(scopeText, CreationScope.class));
        when(creation.createDraft("project", request)).thenReturn(
                new ProjectCreationService.CreateOutcome("edited", "两处都改好了", 5, null, null, null, List.of()));
        var jobs = new CreationJobs(store, mock(CreationTaskStore.class), creation, projects, mock(CreationSessionAccess.class), json);
        try {
            jobs.submit("project", request);
            for (int i = 0; i < 100 && !jobs.get("project", "notes-job").state().equals("edited"); i++) Thread.sleep(10);
            var result = jobs.get("project", "notes-job").result();
            assertEquals(json.readTree(scopeText), json.readTree(json.writeValueAsString(result.path("scope"))));
        } finally {
            jobs.close();
        }
    }

    @Test void resultEchoesRegionAnnotationsWithTheCollage() throws Exception {
        var json = new ObjectMapper();
        var store = new LocalStateStore(new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:" + dir.resolve("regions.db"))), json);
        var init = LocalStateStore.class.getDeclaredMethod("init");
        init.setAccessible(true);
        init.invoke(store);
        var projects = mock(ProjectRepository.class);
        when(projects.findById("project")).thenReturn(Optional.of(new Project("project", "Film", null, null, dir.toString(), Instant.now())));
        var creation = mock(ProjectCreationService.class);
        // 两条成片区域 + 一条成片时间段：全部 film 来源，允许联合提交
        String filmOnly = "{\"kind\":\"annotations\",\"baseVersion\":3,\"items\":["
                + "{\"instruction\":\"中间方块改蓝色\",\"scope\":{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":1500,\"frameWidth\":1920,\"frameHeight\":1080,"
                + "\"region\":{\"x\":640,\"y\":300,\"width\":420,\"height\":260}}},"
                + "{\"instruction\":\"1 秒内字幕变亮\",\"scope\":{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":0,\"endMs\":1000}}},"
                + "{\"instruction\":\"左上角标题换字\",\"scope\":{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":1500,\"frameWidth\":1920,\"frameHeight\":1080,"
                + "\"region\":{\"x\":100,\"y\":100,\"width\":300,\"height\":200}}}]}";
        var png = "data:image/png;base64,iVBORw0KGgo=";
        var jobs = new CreationJobs(store, mock(CreationTaskStore.class), creation, projects, mock(CreationSessionAccess.class), json);
        try {
            // 成片区域与实时区域混用：受理前拒绝
            String mixed = filmOnly.replace("\"region\":{\"x\":100,\"y\":100,\"width\":300,\"height\":200}}}",
                    "\"region\":{\"x\":100,\"y\":100,\"width\":300,\"height\":200},\"live\":{\"liveDurationMs\":6000}}}");
            var mixedRequest = new CreateRequest("三处调整", null, png, 3L, null, "mixed-job", null, null, null, null, null, null, null,
                    "draft", "files=1;sha256=empty", null, json.readValue(mixed, CreationScope.class));
            assertEquals("validation_error", assertThrows(com.fengmotion.server.common.ApiException.class,
                    () -> jobs.submit("project", mixedRequest)).getCode());
            // 缺拼图的区域批注：受理时拒绝，不登记作业
            var noImage = new CreateRequest("三处调整", null, null, 3L, null, "no-image-job", null, null, null, null, null, null, null,
                    "draft", "files=1;sha256=empty", null, json.readValue(filmOnly, CreationScope.class));
            var failure = assertThrows(com.fengmotion.server.common.ApiException.class, () -> jobs.submit("project", noImage));
            assertEquals("validation_error", failure.getCode());
            assertTrue(failure.getMessage().contains("参考拼图"), failure.getMessage());
            assertEquals("not_found", assertThrows(com.fengmotion.server.common.ApiException.class,
                    () -> jobs.get("project", "no-image-job")).getCode(), "被拒绝的请求不登记作业");
            // 带拼图的合法请求：受理、执行、回显 scope 与请求一致
            var request = new CreateRequest("三处调整", null, png, 3L, null, "region-job", null, null, null, null, null, null, null,
                    "draft", "files=1;sha256=empty", null, json.readValue(filmOnly, CreationScope.class));
            when(creation.createDraft("project", request)).thenReturn(
                    new ProjectCreationService.CreateOutcome("edited", "三处都改好了", 5, null, null, null, List.of()));
            jobs.submit("project", request);
            for (int i = 0; i < 100 && !jobs.get("project", "region-job").state().equals("edited"); i++) Thread.sleep(10);
            var result = jobs.get("project", "region-job").result();
            // SQLite JSON 回读后像素值可能为 640.0。比较数值与完整字段，保持条目顺序。
            var expected = json.readTree(filmOnly);
            var echoed = result.path("scope");
            assertTrue(expected.equals((a, b) -> a.isNumber() && b.isNumber()
                    ? a.decimalValue().compareTo(b.decimalValue()) : a.equals(b) ? 0 : 1, echoed), echoed::toString);
        } finally {
            jobs.close();
        }
    }
}
