package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Path;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class SkillSessionMarkerTest {
    @TempDir Path root;

    @Test
    void remembersLastSkillPerChat() {
        assertNull(SkillSessionMarker.read(root, "chat-1"));
        SkillSessionMarker.write(root, "chat-1", "music-mv@6");
        SkillSessionMarker.write(root, "chat-2", "");
        assertEquals("music-mv@6", SkillSessionMarker.read(root, "chat-1"));
        assertEquals("", SkillSessionMarker.read(root, "chat-2"));
        SkillSessionMarker.write(root, "chat-1", "promo@2");
        assertEquals("promo@2", SkillSessionMarker.read(root, "chat-1"));
    }
}
