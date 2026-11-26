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
        var request = new CreateRequest("晃一下", null, null, 3L, null, "scope-job", null, null, null, null, null, null, null,
                "draft", "files=1;sha256=empty", null, json.readValue(scopeText, CreationScope.class));
        when(creation.createDraft("project", request)).thenReturn(
                new ProjectCreationService.CreateOutcome("edited", "只晃了中间方块", 5, null, null, null, List.of()));
        var jobs = new CreationJobs(store, mock(CreationTaskStore.class), creation, projects, mock(CreationSessionAccess.class), json);
        try {
            jobs.submit("project", request);
            for (int i = 0; i < 100 && !jobs.get("project", "scope-job").state().equals("edited"); i++) Thread.sleep(10);
            var result = jobs.get("project", "scope-job").result();
            assertEquals(json.readTree(scopeText), json.readTree(json.writeValueAsString(result.path("scope"))));
        } finally {
            jobs.close();
        }
    }
}
