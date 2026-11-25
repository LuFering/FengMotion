package com.fengmotion.server.fx.service.preview;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import com.fasterxml.jackson.databind.ObjectMapper;

class FxPreviewStoreTest {
    private static final String FP1 = "a".repeat(64);
    private static final String FP2 = "b".repeat(64);

    @TempDir Path dataDir;

    private FxPreviewStore store() { return new FxPreviewStore(new ObjectMapper(), dataDir.toString()); }

    private Path write(FxPreviewStore store, String key, String fingerprint, String content) throws Exception {
        Path file = store.target(key, fingerprint);
        Files.createDirectories(file.getParent());
        Files.writeString(file, content);
        return file;
    }

    @Test
    void keyMatchesPosterScriptAlgorithm() {
        /* 与 fx-generate-shotcraft-posters.mjs 一致：sha256("video-shotcraft\n" + path) 前 20 位 */
        String key = FxPreviewStore.key("video-shotcraft", "references/shots/ui-entrance/deck-deal-flyin.md");
        assertTrue(key.matches("[a-f0-9]{20}"));
        assertEquals(key, FxPreviewStore.key("video-shotcraft", "references/shots/ui-entrance/deck-deal-flyin.md"));
        assertFalse(key.equals(FxPreviewStore.key("remotion-scenes", "references/shots/ui-entrance/deck-deal-flyin.md")));
    }

    @Test
    void survivesRestartAndReplacesOldVersionOnlyAfterNewOneIsIndexed() throws Exception {
        FxPreviewStore store = store();
        String key = FxPreviewStore.key("p", "a.tsx");
        Path first = write(store, key, FP1, "v1");
        store.put(key, "p", "a.tsx", FP1, first, 120, 640, 360);

        FxPreviewStore restarted = store();
        assertEquals(FP1, restarted.find(key).orElseThrow().fingerprint());

        Path second = write(restarted, key, FP2, "v2-longer");
        assertTrue(Files.exists(first), "新版本登记前旧视频仍在，可继续播放");
        restarted.put(key, "p", "a.tsx", FP2, second, 120, 640, 360);
        assertFalse(Files.exists(first));
        assertEquals(second.getFileName().toString(), restarted.find(key).orElseThrow().file());
        assertArrayEquals(new long[] {1, 9}, restarted.usage());
    }

    @Test
    void manuallyDeletedFileDropsOutOfIndex() throws Exception {
        FxPreviewStore store = store();
        String key = FxPreviewStore.key("p", "b.tsx");
        Path file = write(store, key, FP1, "v1");
        store.put(key, "p", "b.tsx", FP1, file, 90, 640, 360);
        Files.delete(file);
        assertTrue(store.find(key).isEmpty());
        assertEquals(0, store.all().size());
    }

    @Test
    void fileLookupRejectsTraversalAndClearRemovesOnlyPreviews() throws Exception {
        FxPreviewStore store = store();
        String key = FxPreviewStore.key("p", "c.tsx");
        Path file = write(store, key, FP1, "v1");
        store.put(key, "p", "c.tsx", FP1, file, 90, 640, 360);
        Path unrelated = store.root().resolve("worker.log");
        Files.writeString(unrelated, "log");
        Files.writeString(store.root().resolve(key + "-" + FP2.substring(0, 12) + ".mp4.123.part.mp4"), "partial");

        assertTrue(store.file(file.getFileName().toString()).isPresent());
        assertTrue(store.file("../fengmotion.db").isEmpty());
        assertTrue(store.file("worker.log").isEmpty());

        assertEquals(1, store.clear());
        assertFalse(Files.exists(file));
        assertTrue(Files.exists(unrelated));
        assertTrue(store().all().isEmpty());
    }

    @Test
    void startupRemovesPartialRenders() throws Exception {
        FxPreviewStore store = store();
        Files.createDirectories(store.root());
        Path partial = store.root().resolve("x.mp4.42.part.mp4");
        Files.writeString(partial, "partial");
        store();
        assertFalse(Files.exists(partial));
    }
}
