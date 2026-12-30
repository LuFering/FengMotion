package com.fengmotion.server.project.service;

import com.fengmotion.server.common.LocalPrivacy;
import java.io.IOException;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.security.MessageDigest;
import java.util.*;

import static java.nio.file.FileVisitResult.*;
import static java.nio.file.LinkOption.NOFOLLOW_LINKS;

/** 列表只采样元数据。刷新按新旧快照内容比对，忽略生成文件、时间戳和实拍。 */
public final class EnvironmentChanges {
    private EnvironmentChanges() {}

    static String fingerprint(Path source) {
        var entries = new TreeMap<String, String>();
        try {
            Files.walkFileTree(source, Set.of(), 12, new SimpleFileVisitor<>() {
                int remaining = 256;
                private FileVisitResult sample(Path file, BasicFileAttributes attrs) {
                    if (--remaining < 0) return TERMINATE;
                    if (attrs.isSymbolicLink() || !file.equals(source) && EnvironmentSource.hidden(file.getFileName().toString()))
                        return SKIP_SUBTREE;
                    entries.put(source.relativize(file).toString(), attrs.lastModifiedTime() + ":" + attrs.size());
                    return CONTINUE;
                }
                @Override public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) { return sample(dir, attrs); }
                @Override public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) { return sample(file, attrs); }
                @Override public FileVisitResult visitFileFailed(Path file, IOException e) { return --remaining < 0 ? TERMINATE : CONTINUE; }
            });
            if (entries.isEmpty()) throw EnvironmentSource.denied();
            return digest(entries.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        } catch (IOException e) { throw EnvironmentSource.denied(); }
    }

    private static String digest(byte[] data) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data)); }
        catch (java.security.NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    private static final Set<String> GENERATED = Set.of(EnvironmentFacts.INDEX, EnvironmentFacts.MAP,
            "design-system.json", "ui-architecture.json", "directory-tree.txt");
    private final Map<String, String> hashes = new TreeMap<>();
    private final Set<String> routes = new TreeSet<>(), components = new TreeSet<>(), assets = new TreeSet<>();

    static EnvironmentChanges read(Path files, Path images, List<ProjectEnvironmentService.AssetEntry> assets) throws IOException {
        var result = new EnvironmentChanges();
        if (Files.isDirectory(files, NOFOLLOW_LINKS)) {
            try (var paths = Files.walk(files, 40)) {
                for (var file : paths.limit(4096).toList()) {
                    String path = files.relativize(file).toString().replace('\\', '/');
                    if (path.startsWith("live-captures/") || GENERATED.contains(path)
                            || !Files.isRegularFile(file, NOFOLLOW_LINKS) || Files.size(file) > 256 * 1024) continue;
                    if (result.hashes.size() >= 120) break;
                    byte[] bytes = Files.readAllBytes(file);
                    result.hashes.put(LocalPrivacy.clean(path), digest(bytes));
                    String text = new String(bytes, java.nio.charset.StandardCharsets.UTF_8);
                    EnvironmentFacts.ROUTE.matcher(text).results().limit(400).forEach(m -> result.routes.add(LocalPrivacy.clean(m.group(1))));
                    EnvironmentFacts.COMPONENT.matcher(text).results().limit(400).forEach(m -> result.components.add(m.group(1)));
                }
            }
        }
        for (var asset : assets.stream().limit(16).toList()) {
            String path = LocalPrivacy.clean(asset.source() == null ? asset.name() : asset.source());
            Path image = images.resolve(Path.of(asset.staticPath()).getFileName());
            EnvironmentSource.noLinks(images, image);
            result.assets.add(path);
            if (Files.isRegularFile(image, NOFOLLOW_LINKS) && Files.size(image) <= 2 * 1024 * 1024)
                result.hashes.put(path, digest(Files.readAllBytes(image)));
        }
        return result;
    }

    public record Items(int count, List<String> samples) {
        static Items added(Set<String> current, Set<String> previous) {
            var values = new TreeSet<>(current);
            values.removeAll(previous);
            return new Items(values.size(), values.stream().limit(12).toList());
        }
    }
    public record Diff(String authority, String previousSyncedAt, String syncedAt, boolean hasChanges,
                Items addedFiles, Items modifiedFiles, Items removedFiles, Items addedRoutes,
                Items addedComponents, Items addedAssets) {}

    Diff compare(EnvironmentChanges before, String previous, String now) {
        var modified = new TreeSet<String>();
        hashes.forEach((path, hash) -> {
            if (before.hashes.containsKey(path) && !hash.equals(before.hashes.get(path))) modified.add(path);
        });
        return new Diff("fact", previous, now, !hashes.equals(before.hashes),
                Items.added(hashes.keySet(), before.hashes.keySet()), Items.added(modified, Set.of()),
                Items.added(before.hashes.keySet(), hashes.keySet()), Items.added(routes, before.routes),
                Items.added(components, before.components), Items.added(assets, before.assets));
    }
}
