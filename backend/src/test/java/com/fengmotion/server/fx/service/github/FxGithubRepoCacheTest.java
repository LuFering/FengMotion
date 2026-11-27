package com.fengmotion.server.fx.service.github;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.skill.client.GithubArchiveClient;

/** 第九轮 N-FE-C：仓库 zip 缓存只留代码文件、拒绝不安全路径、按 commit 复用 */
class FxGithubRepoCacheTest {
    private static final String SHA = "0123456789abcdef0123456789abcdef01234567";

    @TempDir Path temp;

    private static byte[] zip(String... nameAndContent) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream out = new ZipOutputStream(bytes)) {
            for (int i = 0; i < nameAndContent.length; i += 2) {
                out.putNextEntry(new ZipEntry(nameAndContent[i]));
                out.write(nameAndContent[i + 1].getBytes(StandardCharsets.UTF_8));
                out.closeEntry();
            }
        }
        return bytes.toByteArray();
    }

    @Test
    void extractKeepsCodeFilesAndStripsTopFolder() throws IOException {
        Path target = Files.createDirectory(temp.resolve("t"));
        int n = FxGithubRepoCache.extract(new ByteArrayInputStream(zip(
                "kit-abc/src/presets/pop.tsx", "export const Pop = () => null",
                "kit-abc/src/ease.ts", "export const e = 1",
                "kit-abc/README.md", "# readme",
                "kit-abc/public/a.mp4", "bin",
                "kit-abc/node_modules/x/index.js", "x")), target);
        assertEquals(2, n);
        assertTrue(Files.isRegularFile(target.resolve("src/presets/pop.tsx")));
        assertTrue(Files.isRegularFile(target.resolve("src/ease.ts")));
        assertFalse(Files.exists(target.resolve("README.md")));
        assertFalse(Files.exists(target.resolve("node_modules")));
    }

    @Test
    void extractRejectsTraversal() throws IOException {
        Path target = Files.createDirectory(temp.resolve("t"));
        byte[] bad = zip("kit-abc/../../evil.ts", "x");
        assertThrows(ApiException.class, () -> FxGithubRepoCache.extract(new ByteArrayInputStream(bad), target));
        assertFalse(Files.exists(temp.resolve("evil.ts")));
    }

    @Test
    void ensureDownloadsOncePerCommit() throws IOException {
        GithubArchiveClient github = mock(GithubArchiveClient.class);
        byte[] archive = zip("kit-abc/src/a.tsx", "export const A = () => null");
        when(github.openZip(eq("Owner"), eq("kit"), eq(SHA))).thenAnswer(inv -> new ByteArrayInputStream(archive));
        FxGithubRepoCache cache = new FxGithubRepoCache(github, temp.toString());
        var first = cache.ensure("Owner", "kit", SHA);
        var second = cache.ensure("Owner", "kit", SHA);
        assertEquals(first.dir(), second.dir());
        assertTrue(Files.isRegularFile(first.dir().resolve("src/a.tsx")));
        verify(github, times(1)).openZip(any(), any(), any());
        assertTrue(cache.cached("Owner", "kit", SHA).isPresent());
    }

    @Test
    void rejectsBadNames() {
        FxGithubRepoCache cache = new FxGithubRepoCache(mock(GithubArchiveClient.class), temp.toString());
        assertThrows(ApiException.class, () -> cache.ensure("../x", "kit", SHA));
        assertThrows(ApiException.class, () -> cache.ensure("o", "..", SHA));
        assertThrows(ApiException.class, () -> cache.ensure("o", "kit", "main"));
    }
}
