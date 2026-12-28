package com.fengmotion.server.fx.service.preview;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.TreeMap;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.extern.slf4j.Slf4j;

/**
 * 预览视频的落盘与索引：{@code <data-dir>/fx-previews/}。
 *
 * <p>放在数据目录而不是缓存目录：渲染一条要 10～90 秒，重启、重装都应保留。
 * 文件名 {@code <场景键>-<指纹前 12 位>.mp4}：指纹不变时永不重渲；源码改了，新视频写成新文件名，
 * 落盘成功后才删旧文件，所以重渲期间旧视频照常可播。文件名随内容变，前端可按 immutable 缓存。</p>
 */
@Component
@Slf4j
public class FxPreviewStore {
    private static final Pattern FILE = Pattern.compile("[a-f0-9]{20}-[a-f0-9]{12}\\.mp4");
    private static final String INDEX = "index.json";

    private final ObjectMapper json;
    private final Path root;
    private final Map<String, Entry> entries = new HashMap<>();

    public FxPreviewStore(ObjectMapper json, @Value("${fengmotion.data-dir}") String dataDir) {
        this.json = json;
        this.root = Path.of(dataDir).toAbsolutePath().normalize().resolve("fx-previews");
        load();
    }

    /** 一条已生成的预览视频。 */
    public record Entry(String project, String path, String fingerprint, String file,
                        int frames, int width, int height, long bytes, String renderedAt) { }

    /** 场景键：与封面脚本同一算法（sha256(project + "\n" + path) 前 20 位）。 */
    public static String key(String project, String path) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest((project + "\n" + path).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest).substring(0, 20);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    public Path root() { return root; }

    /** 这一版指纹的视频该写到哪里。 */
    public Path target(String key, String fingerprint) {
        return root.resolve(key + "-" + fingerprint.substring(0, 12) + ".mp4");
    }

    /** 文件被手动删掉时同步移出索引。 */
    public synchronized Optional<Entry> find(String key) {
        Entry entry = entries.get(key);
        if (entry == null) return Optional.empty();
        if (!Files.isRegularFile(root.resolve(entry.file()))) {
            entries.remove(key);
            return Optional.empty();
        }
        return Optional.of(entry);
    }

    public synchronized List<Entry> all() {
        return List.copyOf(entries.keySet()).stream().map(this::find).flatMap(Optional::stream).toList();
    }

    /** 登记新视频；旧版本文件在索引写好之后才删。 */
    public synchronized Entry put(String key, String project, String path, String fingerprint, Path file,
                                  int frames, int width, int height) throws IOException {
        long bytes = Files.size(file);
        if (bytes <= 0) throw new IOException("预览视频为空");
        Entry next = new Entry(project, path, fingerprint, file.getFileName().toString(), frames, width, height, bytes, Instant.now().toString());
        Entry previous = entries.put(key, next);
        save();
        if (previous != null && !previous.file().equals(next.file())) Files.deleteIfExists(root.resolve(previous.file()));
        return next;
    }

    /** [条数, 字节数] */
    public synchronized long[] usage() {
        List<Entry> all = all();
        return new long[] {all.size(), all.stream().mapToLong(Entry::bytes).sum()};
    }

    /** 只在用户点「清除全部缓存」时调用。 */
    public synchronized int clear() throws IOException {
        int removed = 0;
        if (Files.isDirectory(root)) {
            try (var files = Files.list(root)) {
                for (Path file : files.toList()) {
                    String name = file.getFileName().toString();
                    if (FILE.matcher(name).matches()) { Files.deleteIfExists(file); removed++; }
                    else if (name.endsWith(".part.mp4")) Files.deleteIfExists(file);
                }
            }
        }
        entries.clear();
        save();
        return removed;
    }

    /** 只认本目录下合规文件名，防止路径穿越。 */
    public Optional<Path> file(String name) {
        if (name == null || !FILE.matcher(name).matches()) return Optional.empty();
        Path file = root.resolve(name);
        return Files.isRegularFile(file) ? Optional.of(file) : Optional.empty();
    }

    private void load() {
        if (!Files.isDirectory(root)) return;
        /* 渲染进程被杀时留下的半成品 */
        try (var files = Files.list(root)) {
            for (Path file : files.toList()) if (file.getFileName().toString().endsWith(".part.mp4")) Files.deleteIfExists(file);
        } catch (IOException ignored) { /* 残留不影响使用 */ }
        Path index = root.resolve(INDEX);
        if (!Files.isRegularFile(index)) return;
        try {
            Map<String, Entry> saved = json.readValue(index.toFile(), new TypeReference<Map<String, Entry>>() { });
            saved.forEach((key, entry) -> {
                if (entry != null && entry.file() != null && FILE.matcher(entry.file()).matches()) entries.put(key, entry);
            });
        } catch (IOException | RuntimeException failure) {
            log.warn("预览视频索引损坏，按空索引处理：{}", failure.getMessage());
        }
    }

    private void save() throws IOException {
        Files.createDirectories(root);
        Path temporary = root.resolve(INDEX + ".tmp");
        json.writerWithDefaultPrettyPrinter().writeValue(temporary.toFile(), new TreeMap<>(entries));
        Files.move(temporary, root.resolve(INDEX), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
    }
}
