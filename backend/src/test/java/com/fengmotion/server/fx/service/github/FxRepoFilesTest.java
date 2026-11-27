package com.fengmotion.server.fx.service.github;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

import com.fengmotion.server.fx.service.github.FxRepoFiles.FileType;
import com.fengmotion.server.fx.service.github.FxRepoFiles.Role;

/** 第九轮 N-FE-C：仓库文件识别（类型、组件 / 演示 / 入口、开头注释） */
class FxRepoFilesTest {

    @Test
    void typesFollowBackendWhitelist() {
        assertEquals(FileType.TSX, FxRepoFiles.typeOf("src/presets/pop-highlight.tsx"));
        assertEquals(FileType.SKILL, FxRepoFiles.typeOf("skills/a/SKILL.md"));
        assertEquals(FileType.STYLE, FxRepoFiles.typeOf("styles/x/style.json"));
        assertNull(FxRepoFiles.typeOf("src/ease.ts"));
        assertNull(FxRepoFiles.typeOf("src/a.test.tsx"));
        assertNull(FxRepoFiles.typeOf("node_modules/x/a.tsx"));
        assertNull(FxRepoFiles.typeOf("dist/a.tsx"));
    }

    @Test
    void cacheKeepsCodeAndDataOnly() {
        assertTrue(FxRepoFiles.cached("src/ease.ts"));
        assertTrue(FxRepoFiles.cached("src/data.json"));
        assertTrue(FxRepoFiles.cached("skills/a/SKILL.md"));
        assertFalse(FxRepoFiles.cached("README.md"));
        assertFalse(FxRepoFiles.cached("public/video.mp4"));
        assertFalse(FxRepoFiles.cached("node_modules/react/index.js"));
    }

    @Test
    void demoAndEntryFilesAreMarked() {
        assertEquals(Role.COMPONENT, FxRepoFiles.roleOf("src/presets/pop-highlight.tsx", "export const PopHighlight = () => null"));
        assertEquals(Role.DEMO, FxRepoFiles.roleOf("demo/Showcase.tsx", "export const A = () => null"));
        assertEquals(Role.DEMO, FxRepoFiles.roleOf("src/examples/Basic.tsx", ""));
        assertEquals(Role.DEMO, FxRepoFiles.roleOf("src/CaptionDemo.tsx", ""));
        assertEquals(Role.ENTRY, FxRepoFiles.roleOf("demo/Root.tsx", ""));
        assertEquals(Role.DEMO, FxRepoFiles.roleOf("demo/AutoShrink.tsx", "<Composition id=\"a\" />"));
        assertEquals(Role.ENTRY, FxRepoFiles.roleOf("src/Video.tsx", "registerRoot(RemotionRoot)"));
        assertEquals(Role.ENTRY, FxRepoFiles.roleOf("src/Compositions.tsx", "<Composition id=\"a\" />"));
        assertEquals(Role.COMPONENT, FxRepoFiles.roleOf("skills/a/SKILL.md", ""));
    }

    @Test
    void leadingDocTakesFirstParagraphBeforeExport() {
        String code = "import x from 'y'\n/**\n * 逐字弹跳高亮的字幕。\n * 适合口播。\n *\n * 第二段不要。\n * @param page 一页\n */\nexport const A = () => null";
        assertEquals("逐字弹跳高亮的字幕。 适合口播。", FxRepoFiles.leadingDoc(code));
        assertEquals("", FxRepoFiles.leadingDoc("export const A = 1\n/** 导出后的注释不算 */"));
        assertEquals("", FxRepoFiles.leadingDoc(null));
    }
}
