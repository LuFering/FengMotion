package com.fengmotion.server.project.api;

import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.MediaType;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.transaction.TestTransaction;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** 验证项目创建接口当前的响应与参数校验。 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional 
class ProjectApiTest {
    @Autowired 
    private  MockMvc mvc;

    @TempDir 
    Path tempDir;

    /** 空白名称返回当前异常处理器定义的 400 响应。 */
    @Test
    void rejectsBlankProjectName() throws Exception{
        String requestBody = """
            {
              "name": "   "
            }
            """;
        
        mvc.perform(post("/api/projects")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(requestBody))
            .andExpect(status().isBadRequest())
            .andExpect(jsonPath("$.error.code").value("validation_error"))
            .andExpect(jsonPath("$.error.message").value("项目名称不能为空"));
    }


    /** 相对项目路径不符合绝对路径要求。 */
    @Test
    void rejectsRelativeProjectPath() throws Exception {
        mvc.perform(post("/api/projects")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"name\":\"测试项目\",\"rootPath\":\"relative\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("validation_error"));
    }

    /** 目录已存在时返回冲突，不覆盖已有内容。 */
    @Test
    void rejectsExistingProjectDirectory() throws Exception {
        Path projectPath = Files.createDirectory(tempDir.resolve("existing"));
        Path marker = Files.writeString(projectPath.resolve("marker.txt"), "原有内容");
        String body = """
                {"name": "测试项目", "rootPath": "%s"}
                """.formatted(projectPath);

        mvc.perform(post("/api/projects")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error.code").value("conflict"));

        assertTrue(Files.exists(marker));
    }

    @Autowired
    private com.fasterxml.jackson.databind.ObjectMapper objectMapper;

    @Autowired
    private com.fengmotion.server.project.store.ProjectSceneRepository scenes;

    @Test
    void cacheReportsAndClearsOnlyHistoricalFrames() throws Exception {
        Path root = tempDir.resolve("cache");
        String body = objectMapper.writeValueAsString(java.util.Map.of("name", "缓存测试", "rootPath", root.toString()));
        var created = mvc.perform(post("/api/projects").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsByteArray();
        String endpoint = "/api/projects/" + objectMapper.readTree(created).path("id").asText() + "/cache";
        Path old = Files.createDirectories(root.resolve("qa/passes/01")).resolve("frame-00001.png");
        Files.writeString(old, "test");
        Files.setLastModifiedTime(old, java.nio.file.attribute.FileTime.fromMillis(1000));
        Path keep = Files.createDirectories(root.resolve("qa/passes/02")).resolve("contact-sheet.jpg");
        Files.writeString(keep, "latest");
        mvc.perform(get(endpoint)).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.qaBytes").value(4)).andExpect(jsonPath("$.removedBytes").value(0));
        assertTrue(Files.exists(old));
        mvc.perform(delete(endpoint)).andExpect(status().isOk()).andExpect(jsonPath("$.removedBytes").value(4));
        assertFalse(Files.exists(old));
        assertTrue(Files.exists(keep));
        mvc.perform(get(endpoint)).andExpect(status().isOk()).andExpect(jsonPath("$.reclaimableBytes").value(0));
        mvc.perform(delete("/api/projects/unknown/cache")).andExpect(status().isNotFound());
    }

    @Test
    void detailsAndListReadCurrentRenderedSpecificationInsteadOfFixedDefaults() throws Exception {
        String name = "summary-" + java.util.UUID.randomUUID();
        String body = objectMapper.writeValueAsString(java.util.Map.of("name", name, "rootPath", tempDir.resolve(name).toString()));
        String created = mvc.perform(post("/api/projects").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String id = objectMapper.readTree(created).path("id").asText();
        var film = objectMapper.readTree("""
                {"kind":"project-render","compositionId":"Main",
                 "output":{"durationInFrames":900,"fps":29.97,"width":960,"height":540},
                 "shotTimeline":{"shots":[{"id":"first"},{"id":"second"}]}}
                """);
        scenes.commitWithSnapshot(id, 0, film, null, "", "", "renders/one.mp4", "task", null);
        mvc.perform(get("/api/projects/{id}", id)).andExpect(status().isOk())
                .andExpect(jsonPath("$.durationMs").value(30030))
                .andExpect(jsonPath("$.settings.width").value(960))
                .andExpect(jsonPath("$.settings.fps").value(29.97))
                .andExpect(jsonPath("$.counts.scenes").value(2))
                .andExpect(jsonPath("$.counts.doneScenes").value(0));
        mvc.perform(get("/api/projects").param("q", name)).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].durationMs").value(30030))
                .andExpect(jsonPath("$.items[0].settings.height").value(540));
        scenes.commitWithSnapshot(id, 1, objectMapper.createObjectNode(), null, "", "", null, "restore", 1L);
        mvc.perform(get("/api/projects/{id}", id)).andExpect(status().isOk())
                .andExpect(jsonPath("$.durationMs").value(0))
                .andExpect(jsonPath("$.counts.scenes").value(0));
    }

    @Test void retryingADeletedCreationDoesNotResurrectTheProjectOrReturnInternalError() throws Exception {
        String key = java.util.UUID.randomUUID().toString();
        Path directory = tempDir.resolve("delete-and-retry");
        String body = objectMapper.writeValueAsString(java.util.Map.of("name", "delete-and-retry", "rootPath", directory.toString()));
        String created = mvc.perform(post("/api/projects").header("Idempotency-Key", key)
                        .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        String id = objectMapper.readTree(created).path("id").asText();
        mvc.perform(delete("/api/projects/{id}", id).param("purge", "true")).andExpect(status().isNoContent());
        mvc.perform(post("/api/projects").header("Idempotency-Key", key).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error.code").value("idempotency_result_deleted"));
        assertFalse(Files.exists(directory));
    }

    /** 幂等重试返回同一个项目，列表和详情均可查询。 */
    @Test
    void createsIdempotentlyAndQueriesProject() throws Exception {
        String path = tempDir.resolve("idempotent").toString();
        String body = objectMapper.writeValueAsString(java.util.Map.of(
                "name", "项目 A", "rootPath", path, "genomeId", "g1", "targetDurationMs", 60000));
        String key = java.util.UUID.randomUUID().toString();
        String first = mvc.perform(post("/api/projects").header("Idempotency-Key", key)
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.settings.width").value(1920))
                .andExpect(jsonPath("$.counts.scenes").value(0))
                .andReturn().getResponse().getContentAsString();
        String id = objectMapper.readTree(first).get("id").asText();
        String second = mvc.perform(post("/api/projects").header("Idempotency-Key", key)
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        org.junit.jupiter.api.Assertions.assertEquals(id, objectMapper.readTree(second).get("id").asText());
        mvc.perform(post("/api/projects").header("Idempotency-Key", key)
                        .contentType(MediaType.APPLICATION_JSON).content(body.replace("项目 A", "项目 B")))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error.code").value("idempotency_conflict"));
        mvc.perform(get("/api/projects/{id}", id)).andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(id));
        mvc.perform(get("/api/projects").param("q", "项目 A")).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].id").value(id));
        mvc.perform(get("/api/projects/missing")).andExpect(status().isNotFound());
    }

    /** 默认删除是归档：项目从列表与详情消失，目录保留；物理删除仍返回能力不可用。 */
    /**
     * 默认删除是归档（移出列表、目录保留）；{@code purge=true} 是物理删除（目录真删）。
     *
     * <p>两种语义必须分开：把「删除项目」接到归档上，用户以为清了硬盘，
     * 实际只是隐藏了列表项；反过来当成物理删除，文件就没了。</p>
     */
    @Test
    void archivesProjectByDefaultAndPurgesOnRequest() throws Exception {
        Path path = tempDir.resolve("archivable");
        String body = objectMapper.writeValueAsString(java.util.Map.of("name", "待归档", "rootPath", path.toString()));
        String created = mvc.perform(post("/api/projects").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String id = objectMapper.readTree(created).get("id").asText();

        mvc.perform(delete("/api/projects/{id}", id)).andExpect(status().isNoContent());
        mvc.perform(get("/api/projects/{id}", id)).andExpect(status().isNotFound());
        mvc.perform(get("/api/projects").param("q", "待归档"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(0));
        // 归档不动目录，也不删除数据行。
        assertTrue(Files.isDirectory(path));

        // 重复删除按不存在处理。
        mvc.perform(delete("/api/projects/{id}", id)).andExpect(status().isNotFound());
    }

    /** 物理删除：目录真的被删掉。 */
    @Test
    void purgeDeletesProjectDirectory() throws Exception {
        Path path = tempDir.resolve("purgable");
        String body = objectMapper.writeValueAsString(java.util.Map.of("name", "待删除", "rootPath", path.toString()));
        String created = mvc.perform(post("/api/projects").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String id = objectMapper.readTree(created).get("id").asText();
        assertTrue(Files.isDirectory(path));

        /* 本测试类带 @Transactional（用于测试间隔离），删除会被卷进外层事务，
           方法结束时回滚 —— 那样测的是「回滚后的样子」而不是真实行为。
           这里显式提交，让删除真正落地。 */
        TestTransaction.flagForCommit();
        TestTransaction.end();

        mvc.perform(delete("/api/projects/{id}", id).param("purge", "true"))
                .andExpect(status().isNoContent());

        // 目录没了，项目记录也没了。
        assertFalse(Files.exists(path), "物理删除必须把项目目录删掉");
        mvc.perform(get("/api/projects/{id}", id)).andExpect(status().isNotFound());
    }

    @Test
    void updatesWithEtag() throws Exception {
        Path path = tempDir.resolve("editable");
        String body = objectMapper.writeValueAsString(java.util.Map.of("name", "原名称", "rootPath", path.toString()));
        String created = mvc.perform(post("/api/projects").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        var json = objectMapper.readTree(created);
        String id = json.get("id").asText();
        String etag = json.get("etag").asText();
        mvc.perform(patch("/api/projects/{id}", id).contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"新名称\"}"))
                .andExpect(status().isPreconditionFailed());
        mvc.perform(patch("/api/projects/{id}", id).header("If-Match", etag)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"新名称\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.name").value("新名称"));
        mvc.perform(patch("/api/projects/{id}", id).header("If-Match", etag)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"旧修改\"}"))
                .andExpect(status().isPreconditionFailed());
        mvc.perform(get("/api/projects/{id}", id)).andExpect(status().isOk());
        assertTrue(Files.isDirectory(path));
    }

    @Test
    void createProjectAndReturnsGenerateFields() throws Exception{
        Path projectPath = tempDir.resolve("test-project");

        String requestBody = """
            {
              "name": "测试项目",
              "genomeId": "genome-001",
              "targetDurationMs": 60000,
              "rootPath": "%s"
            }
            """.formatted(projectPath);

        mvc.perform(post("/api/projects")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(requestBody))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.id").isNotEmpty())
            .andExpect(jsonPath("$.name").value("测试项目"))
            .andExpect(jsonPath("$.targetDurationMs").value(60000))
            .andExpect(jsonPath("$.createdAt").isNotEmpty());

        assertTrue(Files.isDirectory(projectPath));
    }

    @Test
    void updatesPictureSpecFieldsWithEtagAndValidatesRange() throws Exception {
        Path path = tempDir.resolve("picture-spec");
        String body = objectMapper.writeValueAsString(java.util.Map.of("name", "规格项目", "rootPath", path.toString()));
        String created = mvc.perform(post("/api/projects").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        var json = objectMapper.readTree(created);
        String id = json.get("id").asText();
        String etag = json.get("etag").asText();

        String updated = mvc.perform(patch("/api/projects/{id}", id).header("If-Match", etag)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"width\":1080,\"height\":1920,\"fps\":29.97,\"targetDurationMs\":20000}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.settings.width").value(1080))
                .andExpect(jsonPath("$.settings.height").value(1920))
                .andExpect(jsonPath("$.settings.fps").value(29.97))
                .andExpect(jsonPath("$.settings.targetDurationMs").value(20000))
                .andExpect(jsonPath("$.targetDurationMs").value(20000))
                .andReturn().getResponse().getContentAsString();
        String nextEtag = objectMapper.readTree(updated).get("etag").asText();

        // 列表与详情均回显已保存的画面规格
        mvc.perform(get("/api/projects").param("q", "规格项目"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].settings.width").value(1080))
                .andExpect(jsonPath("$.items[0].settings.height").value(1920))
                .andExpect(jsonPath("$.items[0].settings.fps").value(29.97))
                .andExpect(jsonPath("$.items[0].settings.targetDurationMs").value(20000));

        // 仅改名不应覆盖已保存的画面规格
        String renamed = mvc.perform(patch("/api/projects/{id}", id).header("If-Match", nextEtag)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"规格项目2\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.settings.width").value(1080))
                .andExpect(jsonPath("$.settings.height").value(1920))
                .andReturn().getResponse().getContentAsString();
        String thirdEtag = objectMapper.readTree(renamed).get("etag").asText();

        // 非法宽高与帧率被拒绝
        mvc.perform(patch("/api/projects/{id}", id).header("If-Match", thirdEtag)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"width\":0}"))
                .andExpect(status().isBadRequest());
        mvc.perform(patch("/api/projects/{id}", id).header("If-Match", thirdEtag)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"fps\":300}"))
                .andExpect(status().isBadRequest());

        // 清空为 null 后回退默认 1920x1080@30fps
        mvc.perform(patch("/api/projects/{id}", id).header("If-Match", thirdEtag)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"width\":null,\"height\":null,\"fps\":null,\"targetDurationMs\":null}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.settings.width").value(1920))
                .andExpect(jsonPath("$.settings.height").value(1080))
                .andExpect(jsonPath("$.settings.fps").value(30.0))
                .andExpect(jsonPath("$.settings.targetDurationMs").value(0));
    }
}
