package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class SkillWorkspaceFilesTest {
    @TempDir Path root;
    @TempDir Path work;

    @Test
    void frameDirectoriesAreNotSyncedAcrossSteps() throws Exception {
        Files.createDirectories(root.resolve("mv"));
        Files.writeString(root.resolve("mv/index.html"), "<html></html>");
        Files.createDirectories(root.resolve("frames"));
        Files.writeString(root.resolve("frames/000001.png"), "f");
        var baseline = SkillWorkspaceFiles.copyIn(root, work);
        assertTrue(Files.isRegularFile(work.resolve("mv/index.html")));
        assertFalse(Files.exists(work.resolve("frames")), "逐帧中间产物不应带进副本");
        assertFalse(baseline.hashes().containsKey("frames/000001.png"));
    }

    @Test
    void truncatedListingNeverDeletesProjectFiles() throws Exception {
        Files.createDirectories(root.resolve("mv"));
        Files.writeString(root.resolve("mv/index.html"), "<html></html>");
        var baseline = SkillWorkspaceFiles.copyIn(root, work);
        assertTrue(baseline.hashes().containsKey("mv/index.html"));
        // 副本里一个按字母排在 mv 前面的目录写满上限，mv/ 被挤出清单
        Path many = Files.createDirectories(work.resolve("aaa-out"));
        for (int i = 0; i < SkillWorkspaceFiles.MAX_FILES + 5; i++) Files.writeString(many.resolve(String.format("%05d.txt", i)), "x");
        SkillWorkspaceFiles.writeBack(work, root, baseline);
        assertTrue(Files.isRegularFile(root.resolve("mv/index.html")), "清单被截断时绝不能把没收进清单的文件当成已删除");
    }

    @Test
    void realDeletionsStillSyncWhenListingIsComplete() throws Exception {
        Files.createDirectories(root.resolve("mv"));
        Files.writeString(root.resolve("mv/old.js"), "old");
        var baseline = SkillWorkspaceFiles.copyIn(root, work);
        Files.delete(work.resolve("mv/old.js"));
        Files.writeString(work.resolve("mv/new.js"), "new");
        SkillWorkspaceFiles.writeBack(work, root, baseline);
        assertFalse(Files.exists(root.resolve("mv/old.js")));
        assertTrue(Files.isRegularFile(root.resolve("mv/new.js")));
    }
}
