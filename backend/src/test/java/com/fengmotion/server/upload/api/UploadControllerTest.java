package com.fengmotion.server.upload.api;

import static org.hamcrest.Matchers.containsString;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

import com.fasterxml.jackson.databind.ObjectMapper;

/** {@code GET /api/uploads/{fileId}}：只读回四种栅格图片，其他一律 404，不暴露路径。 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class UploadControllerTest {

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    private String upload(String name, String mime, byte[] bytes) throws Exception {
        String body = mvc.perform(multipart("/api/uploads").file(new MockMultipartFile("file", name, mime, bytes)))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        return json.readTree(body).path("fileId").asText();
    }

    @Test
    void readsBackUploadedPng() throws Exception {
        byte[] bytes = "png-bytes".getBytes(StandardCharsets.UTF_8);
        String id = upload("shot.png", "image/png", bytes);
        mvc.perform(get("/api/uploads/" + id))
                .andExpect(status().isOk())
                .andExpect(content().contentType("image/png"))
                .andExpect(content().bytes(bytes))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Cache-Control", containsString("private")));
    }

    /** webp 不依赖 Spring 自带的 mime.types，按落盘扩展名映射 */
    @Test
    void readsBackWebpWithCorrectType() throws Exception {
        String id = upload("shot.webp", "image/webp", new byte[] { 1, 2, 3 });
        mvc.perform(get("/api/uploads/" + id))
                .andExpect(status().isOk())
                .andExpect(content().contentType("image/webp"));
    }

    @Test
    void nonImageAttachmentIsNotReadable() throws Exception {
        String id = upload("brief.pdf", "application/pdf", "%PDF-1.4".getBytes(StandardCharsets.UTF_8));
        mvc.perform(get("/api/uploads/" + id))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("not_found"));
    }

    @Test
    void unknownIdIsNotFound() throws Exception {
        mvc.perform(get("/api/uploads/" + UUID.randomUUID()))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("not_found"));
    }

    @Test
    void malformedIdIsRejected() throws Exception {
        mvc.perform(get("/api/uploads/not-a-valid-id"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("validation_error"));
    }
}
