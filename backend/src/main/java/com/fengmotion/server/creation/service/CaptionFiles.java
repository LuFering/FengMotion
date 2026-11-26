package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.asset.domain.SpeechTranscript;

/**
 * 工程里的字幕文件：{@code public/captions/<资产名>.json}（{@code @remotion/captions} 的 Caption[]）
 * 与 {@code public/captions/<资产名>.srt}（句子级 SRT，很多 skill 只认它）。
 *
 * <p><strong>为什么放 public/captions</strong>：public/ 随源码进指纹与版本，旧版本重渲时字幕还在；
 * 渲染（publicDir 指向工作副本的 public/）与实时预览（/public 静态服务）里 {@code staticFile('captions/…')}
 * 都能取到。</p>
 *
 * <p>另含 SRT 解析：用户自己上传了 .srt 时直接转成同样的 Caption[]，不跑模型。</p>
 */
public final class CaptionFiles {
    static final String DIR = "public/captions";
    /** 用户字幕文件上限：一小时的 SRT 也就几百 KB。 */
    static final long MAX_SRT_BYTES = 2L * 1024 * 1024;
    /** 条数上限：防止异常文件撑爆资源清单与内存。 */
    static final int MAX_CUES = 5000;
    private static final Pattern TIME_LINE = Pattern.compile(
            "(\\d{1,2}):(\\d{2}):(\\d{2})[,.](\\d{1,3})\\s*-->\\s*(\\d{1,2}):(\\d{2}):(\\d{2})[,.](\\d{1,3})");
    private static final ObjectMapper JSON = new ObjectMapper();

    private CaptionFiles() { }

    /** 写进工程的两个文件（相对工作目录，用 / 分隔）。 */
    public record Written(String jsonPath, String srtPath) { }

    /**
     * 解析 SRT。每条字幕一个 Caption（SRT 没有逐字时间，不去插值编造）；去掉 &lt;i&gt; 等标签与 {\an8} 样式码。
     *
     * @param bytes 文件内容（UTF-8，可带 BOM）
     * @return 按开始时间排序的 Caption[]
     * @throws IllegalArgumentException 不是 UTF-8 文本或一条有效字幕都没有
     */
    public static List<SpeechTranscript.Caption> parseSrt(byte[] bytes) {
        String text;
        try {
            text = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(java.nio.ByteBuffer.wrap(bytes)).toString();
        } catch (CharacterCodingException notUtf8) {
            throw new IllegalArgumentException("字幕文件不是 UTF-8 编码");
        }
        if (text.startsWith("\uFEFF")) text = text.substring(1);
        String[] blocks = text.replace("\r\n", "\n").replace('\r', '\n').split("\n[ \t]*\n");
        List<SpeechTranscript.Caption> captions = new ArrayList<>();
        for (String block : blocks) {
            String[] lines = block.strip().split("\n");
            int timeLine = -1;
            Matcher m = null;
            for (int i = 0; i < Math.min(lines.length, 3) && timeLine < 0; i++) {
                Matcher candidate = TIME_LINE.matcher(lines[i]);
                if (candidate.find()) { timeLine = i; m = candidate; }
            }
            if (timeLine < 0) continue;
            long start = ms(m, 1);
            long end = ms(m, 5);
            StringBuilder body = new StringBuilder();
            for (int i = timeLine + 1; i < lines.length; i++) {
                String line = lines[i].replaceAll("<[^>]{0,40}>", "").replaceAll("\\{\\\\[^}]{0,40}}", "").strip();
                if (line.isEmpty()) continue;
                if (!body.isEmpty()) body.append('\n');
                body.append(line);
            }
            if (body.isEmpty() || end <= start) continue;
            captions.add(new SpeechTranscript.Caption(body.toString(), start, end, start, 1.0));
            if (captions.size() > MAX_CUES) throw new IllegalArgumentException("字幕条数超过 " + MAX_CUES);
        }
        if (captions.isEmpty()) throw new IllegalArgumentException("没有找到有效的字幕条目");
        captions.sort(Comparator.comparingLong(SpeechTranscript.Caption::startMs));
        return List.copyOf(captions);
    }

    private static long ms(Matcher m, int group) {
        long h = Long.parseLong(m.group(group));
        long min = Long.parseLong(m.group(group + 1));
        long s = Long.parseLong(m.group(group + 2));
        String fraction = (m.group(group + 3) + "00").substring(0, 3);
        return ((h * 60 + min) * 60 + s) * 1000 + Long.parseLong(fraction);
    }

    /** 句子 → SRT 文本（一句一条）。 */
    public static String toSrt(List<SpeechTranscript.Sentence> sentences) {
        StringBuilder sb = new StringBuilder();
        int index = 1;
        for (SpeechTranscript.Sentence s : sentences) {
            if (s.text() == null || s.text().isBlank() || s.endMs() <= s.startMs()) continue;
            sb.append(index++).append('\n').append(srtTime(s.startMs())).append(" --> ").append(srtTime(s.endMs()))
              .append('\n').append(s.text().strip()).append("\n\n");
        }
        return sb.toString();
    }

    static String srtTime(long ms) {
        long v = Math.max(0, ms);
        return String.format(Locale.ROOT, "%02d:%02d:%02d,%03d", v / 3_600_000, v / 60_000 % 60, v / 1000 % 60, v % 1000);
    }

    /**
     * 把字幕写进工程（内容相同不重写，原子替换）。
     *
     * @param workdir 工作目录
     * @param stem    资产名（已是安全的 ASCII 文件名主干）
     * @param t       有字幕的转写结果
     * @return 写出的两个文件；没有字幕时为 null
     */
    static Written write(Path workdir, String stem, SpeechTranscript t) throws IOException {
        if (t == null || !t.hasCaptions()) return null;
        Path base = workdir.toAbsolutePath().normalize();
        Path dir = UploadReferences.ensureDirectory(base, DIR);
        List<SpeechTranscript.Sentence> sentences = t.sentences() == null ? List.of() : t.sentences();
        Path json = writeFile(dir, stem + ".json", JSON.writeValueAsBytes(t.captions()));
        Path srt = writeFile(dir, stem + ".srt", toSrt(sentences).getBytes(StandardCharsets.UTF_8));
        return new Written(relative(base, json), relative(base, srt));
    }

    private static Path writeFile(Path dir, String name, byte[] bytes) throws IOException {
        Path file = dir.resolve(name).normalize();
        if (!dir.equals(file.getParent()) || Files.isSymbolicLink(file)) throw new IOException("字幕路径不合法");
        if (Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) && Arrays.equals(Files.readAllBytes(file), bytes)) {
            return file;
        }
        Path temporary = Files.createTempFile(dir, ".captions-", ".tmp");
        try {
            Files.write(temporary, bytes);
            Files.move(temporary, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(temporary);
        }
        return file;
    }

    private static String relative(Path base, Path file) {
        return base.relativize(file).toString().replace('\\', '/');
    }
}
