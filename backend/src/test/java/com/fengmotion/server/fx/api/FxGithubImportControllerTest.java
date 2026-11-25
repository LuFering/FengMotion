package com.fengmotion.server.fx.api;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import com.fengmotion.server.fx.api.FxGithubImportController.FileType;
import com.fengmotion.server.fx.api.FxGithubImportController.SourceFile;
import com.fengmotion.server.fx.domain.FxStates;

/**
 * GitHub 导入的文件识别与类型选择。
 *
 * <p>守的风险：对话框识别出的文件后端不认（或反过来），以及用户选的「导入为」被忽略。</p>
 */
@DisplayName("GitHub 导入：文件识别与类型")
class FxGithubImportControllerTest {

    private static SourceFile file(String path) {
        return new SourceFile(path, "x", null);
    }

    @Test
    @DisplayName("认 .tsx、SKILL.md、style.json 三种文件")
    void recognisesThreeFileTypes() {
        assertEquals(FileType.TSX, FxGithubImportController.validate(file("src/scenes/Wipe.tsx")));
        assertEquals(FileType.SKILL, FxGithubImportController.validate(file("skills/ink/SKILL.md")));
        assertEquals(FileType.STYLE, FxGithubImportController.validate(file("styles/retro/style.json")));
    }

    @Test
    @DisplayName("其他文件与大小写不符的 skill.md 被拒绝")
    void rejectsOtherFiles() {
        assertThrows(ResponseStatusException.class, () -> FxGithubImportController.validate(file("README.md")));
        assertThrows(ResponseStatusException.class, () -> FxGithubImportController.validate(file("skills/ink/skill.md")));
        assertThrows(ResponseStatusException.class, () -> FxGithubImportController.validate(file("styles/retro/styles.json")));
    }

    @Test
    @DisplayName("绝对路径、越级路径、反斜杠路径与空内容被拒绝")
    void rejectsUnsafePaths() {
        assertThrows(ResponseStatusException.class, () -> FxGithubImportController.validate(file("/etc/SKILL.md")));
        assertThrows(ResponseStatusException.class, () -> FxGithubImportController.validate(file("a/../SKILL.md")));
        assertThrows(ResponseStatusException.class, () -> FxGithubImportController.validate(file("a\\SKILL.md")));
        assertThrows(ResponseStatusException.class,
                () -> FxGithubImportController.validate(new SourceFile("a/SKILL.md", "  ", null)));
    }

    @Test
    @DisplayName("未指定类型时：TSX 为组件特效，其余为创作风格")
    void defaultKinds() {
        assertEquals(FxStates.Kind.COMPONENT, FxGithubImportController.kindOf(FileType.TSX, null));
        assertEquals(FxStates.Kind.STYLE, FxGithubImportController.kindOf(FileType.SKILL, ""));
        assertEquals(FxStates.Kind.STYLE, FxGithubImportController.kindOf(FileType.STYLE, null));
    }

    @Test
    @DisplayName("用户选的「导入为」覆盖默认；非法取值报错")
    void requestedKindOverrides() {
        assertEquals(FxStates.Kind.SHOT, FxGithubImportController.kindOf(FileType.TSX, "shot"));
        assertEquals(FxStates.Kind.COMPONENT, FxGithubImportController.kindOf(FileType.SKILL, "component"));
        assertThrows(ResponseStatusException.class, () -> FxGithubImportController.kindOf(FileType.TSX, "preset"));
    }
}
