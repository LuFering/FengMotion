package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.asset.service.SilenceDetector;

/**
 * 工程里的静音文件：{@code public/analysis/<资产名>.silences.json}，内容
 * {@code {version, noiseDb, minSilenceMs, silences: [{startMs, endMs}]}}（毫秒）。
 *
 * <p>给动效组件包 kit v2 的 {@code useSilences} 读，交给 {@code buildTalkingCut({silences})}：
 * 剪口播停顿时以声音为准，而不是只看字幕时间。与节拍、字幕同口径：放 public/ 随源码进指纹与版本；
 * 内容相同不重写、原子替换、拒绝符号链接。</p>
 */
public final class SilenceFiles {
    static final String DIR = BeatFiles.DIR;
    static final String SUFFIX = ".silences.json";
    private static final ObjectMapper JSON = new ObjectMapper();

    private SilenceFiles() { }

    /** 资产名对应的工程内相对路径（用 / 分隔）。 */
    static String relativePath(String stem) {
        return DIR + "/" + stem + SUFFIX;
    }

    /**
     * 写静音文件。只有检测成功（status=ok）时才写；检测成功但没有静音时也写（空列表是有效结论）。
     *
     * @return 写出的相对路径；不需要写时为 null
     */
    static String write(Path workdir, String stem, SilenceDetector.Result result) throws IOException {
        if (result == null || !result.ok()) return null;
        Path base = workdir.toAbsolutePath().normalize();
        Path dir = UploadReferences.ensureDirectory(base, DIR);
        Path file = dir.resolve(stem + SUFFIX).normalize();
        if (!dir.equals(file.getParent()) || Files.isSymbolicLink(file)) throw new IOException("静音文件路径不合法");
        byte[] bytes = JSON.writeValueAsBytes(content(result.silences()));
        if (!(Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) && Arrays.equals(Files.readAllBytes(file), bytes))) {
            Path temporary = Files.createTempFile(dir, ".silences-", ".tmp");
            try {
                Files.write(temporary, bytes);
                Files.move(temporary, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } finally {
                Files.deleteIfExists(temporary);
            }
        }
        return base.relativize(file).toString().replace('\\', '/');
    }

    private static Map<String, Object> content(List<SilenceDetector.Silence> silences) {
        Map<String, Object> root = new LinkedHashMap<>();
        root.put("version", SilenceDetector.VERSION);
        root.put("noiseDb", SilenceDetector.NOISE_DB);
        root.put("minSilenceMs", SilenceDetector.MIN_SILENCE_MS);
        root.put("silences", silences.stream().map(s -> Map.of("startMs", s.startMs(), "endMs", s.endMs())).toList());
        return root;
    }
}
