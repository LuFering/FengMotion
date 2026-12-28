package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import java.io.IOException;
import java.io.InterruptedIOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

import static java.nio.charset.StandardCharsets.UTF_8;

/** The first bounded Bot capability. Paths and executable instructions are never accepted as input. */
final class SubtitleLineReport {
    private static final ObjectMapper JSON = new ObjectMapper();

    static ObjectNode check(String text, int limit) throws IOException {
        var result = JSON.createObjectNode().put("maxChars", limit);
        try {
            result.put("inputSha256", HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(UTF_8))));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
        var lengths = result.putArray("lengths");
        var over = result.putArray("overLimitLines");
        for (String line : text.lines().toList()) {
            if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
            int count = line.codePointCount(0, line.length());
            lengths.add(count);
            if (count > limit) over.add(lengths.size());
        }
        return result;
    }

    static Path directory(Path root, boolean create) throws IOException {
        Path dir = root;
        if (Files.isSymbolicLink(root)) throw new IOException("项目路径不可用");
        for (String name : new String[]{".fengmotion", "bot-reports"}) {
            dir = dir.resolve(name);
            if (create && Files.notExists(dir, LinkOption.NOFOLLOW_LINKS)) {
                try { Files.createDirectory(dir); } catch (java.nio.file.FileAlreadyExistsException race) { /* verify below */ }
            }
            if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) throw new IOException("报告目录不可用");
        }
        return dir;
    }

    static void writeAndVerify(Path file, ObjectNode report) throws IOException {
        byte[] bytes = JSON.writeValueAsBytes(report);
        if (bytes.length > 32768) throw new IOException("报告超过上限");
        Files.write(file, bytes, StandardOpenOption.WRITE, LinkOption.NOFOLLOW_LINKS);
        verifyBytes(file, bytes);
    }

    static void verify(Path file, JsonNode report) throws IOException {
        verifyBytes(file, JSON.writeValueAsBytes(report));
    }

    private static void verifyBytes(Path file, byte[] bytes) throws IOException {
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) throw new IOException("报告文件不可用");
        try (var stream = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
            if (!java.util.Arrays.equals(bytes, stream.readNBytes(bytes.length + 1))) throw new IOException("报告校验失败");
        }
    }
}
