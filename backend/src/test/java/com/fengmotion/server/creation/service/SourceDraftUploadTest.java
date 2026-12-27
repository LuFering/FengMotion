package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.render.service.DraftBuildCheck;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.project.service.ProjectSourceFingerprint;
import com.fengmotion.server.project.service.ProjectSourceSnapshots;
import com.fengmotion.server.upload.service.UploadService;

/** 上传附件随工作稿副本落回工程：Agent 用了就进源码指纹与工程，Agent 没改代码就什么都不写回。 */
class SourceDraftUploadTest {
    @TempDir Path temp;
    private Path root;
    private final CreateAgentRunner agent = mock(CreateAgentRunner.class);
    private final SourceDraftService service = new SourceDraftService(new ProjectSourceSnapshots(), new DraftBuildCheck());
    private CreateRequest request;
    private ResourceContextBuilder.ResourceContext resources;

    @BeforeEach void setup() throws Exception {
        root = Files.createDirectories(temp.resolve("project"));
        Files.createDirectory(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const Main = () => <div>Original</div>");
        Path uploads = Files.createDirectories(temp.resolve("uploads"));
        String id = UUID.randomUUID().toString();
        var image = new BufferedImage(40, 20, BufferedImage.TYPE_INT_ARGB);
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(image, "png", bytes);
        Files.write(uploads.resolve(id + ".png"), bytes.toByteArray());
        var builder = new ResourceContextBuilder(null, null, null, null,
                new UploadReferences(new UploadService(uploads.toString()), null));
        var refs = new ObjectMapper().createArrayNode();
        refs.addObject().put("kind", "upload").put("role", "context").put("fileId", id).put("name", "logo.png").put("purpose", "visual");
        resources = builder.build(refs);
        request = new CreateRequest("用 Logo", refs, null, 1L, null, "req", null, null,
                null, null, null, null, null, "draft", ProjectSourceFingerprint.compute(root), null);
    }

    @Test
    @DisplayName("Agent 引用了附件：附件与代码一起写回工程，进入源码指纹；Agent 拿到的描述含 staticFile 用法")
    void uploadLandsWithAgentChanges() throws Exception {
        var seen = new AtomicReference<ResourceContextBuilder.ResourceContext>();
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any())).thenAnswer(invocation -> {
            Path work = invocation.getArgument(0);
            seen.set(invocation.getArgument(2));
            assertTrue(Files.isRegularFile(work.resolve("public/uploads/logo.png")));
            Files.writeString(work.resolve("src/index.tsx"),
                    "import {Img, staticFile} from 'remotion'; export const Main = () => <Img src={staticFile('uploads/logo.png')} />");
            return new CreateAgentRunner.AgentOutcome("ok", 1L, true, true, true, "x", "x");
        });
        var result = service.run(root, request, "改", resources, agent, "project");
        assertTrue(result.changed());
        assertTrue(Files.isRegularFile(root.resolve("public/uploads/logo.png")));
        assertEquals(ProjectSourceFingerprint.compute(root), result.afterHash());
        assertTrue(seen.get().description().contains("staticFile('uploads/logo.png')"));
        assertTrue(seen.get().uploads().isEmpty());
    }

    @Test
    @DisplayName("Agent 没改代码：只多出附件不算改动，工程原样不动")
    void uploadAloneIsNotAChange() throws Exception {
        when(agent.run(any(), any(), any(), any(), any(), any(), any(), any()))
                .thenReturn(new CreateAgentRunner.AgentOutcome("需要补充信息", 1L, true, true, true, "x", "x"));
        String before = ProjectSourceFingerprint.compute(root);
        var result = service.run(root, request, "改", resources, agent, "project");
        assertFalse(result.changed());
        assertFalse(Files.exists(root.resolve("public/uploads")));
        assertEquals(before, ProjectSourceFingerprint.compute(root));
    }
}
