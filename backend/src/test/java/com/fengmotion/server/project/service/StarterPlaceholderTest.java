package com.fengmotion.server.project.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;

/**
 * 起步骨架不能被当成「有作品」。
 *
 * <p>Agent 执行起步脚本后，项目里已经有可读的 film.config.json 与入口；
 * 若只看配置可读性，对话自动出片与创作渲染都会把一块纯色占位底登记成版本。</p>
 */
@DisplayName("起步骨架占位标记")
class StarterPlaceholderTest {

    private final ProjectFilmConfig configs = new ProjectFilmConfig(new ObjectMapper());

    @TempDir
    Path root;

    private void starter(String scene) throws Exception {
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve(ProjectFilmConfig.FILE_NAME),
                "{\"entry\":\"src/index.tsx\",\"compositionId\":\"Main\",\"width\":1920,\"height\":1080,\"fps\":30,\"durationInFrames\":150}");
        Files.writeString(root.resolve("src/index.tsx"), "import {Scene} from './Scene'\n");
        Files.writeString(root.resolve("src/Scene.tsx"), scene);
    }

    @Test
    @DisplayName("占位标记还在：判为不可渲染，tryRead 为空（对话不会自动出片）")
    void placeholderBlocksRendering() throws Exception {
        starter("// " + ProjectFilmConfig.STARTER_PLACEHOLDER + " 占位\nexport const Scene = () => null\n");

        ApiException error = assertThrows(ApiException.class, () -> configs.read(root));
        assertEquals("film_entry_placeholder", error.getCode());
        assertTrue(error.getMessage().contains("src/Scene.tsx"), "要指出哪个文件还是占位：" + error.getMessage());
        assertTrue(configs.tryRead(root).isEmpty(), "ChatTurnRender 依赖 tryRead 判断能否自动出片");
    }

    @Test
    @DisplayName("删掉标记、写入画面后可以正常读取")
    void realSceneIsRenderable() throws Exception {
        starter("export const Scene = () => <div>FengMotion</div>\n");

        var config = configs.read(root);
        assertEquals("src/index.tsx", config.entry());
        assertEquals("Main", config.compositionId());
    }

    @Test
    @DisplayName("标记出现在非源码文件里不影响判定")
    void markerOutsideSourceIsIgnored() throws Exception {
        starter("export const Scene = () => null\n");
        Files.writeString(root.resolve("src/notes.md"), ProjectFilmConfig.STARTER_PLACEHOLDER);

        assertTrue(configs.tryRead(root).isPresent());
    }

    @Test
    @DisplayName("后端与起步脚本使用同一个标记字符串")
    void markerMatchesStarterScript() throws Exception {
        Path script = Path.of("remotion/project-starter.mjs");
        String source = Files.readString(script);
        assertTrue(source.contains("export const PLACEHOLDER = '" + ProjectFilmConfig.STARTER_PLACEHOLDER + "'"),
                "两边标记不一致时，起步骨架会被误判为可渲染");
    }
}
