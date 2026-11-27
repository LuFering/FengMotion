package com.fengmotion.server.asset.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import com.fengmotion.server.common.ProcessOutput;

/**
 * 声学静音检测：ffmpeg {@code silencedetect} 找出人声里真正没有声音的区间（毫秒）。
 *
 * <p><strong>为什么在转写之外还要它</strong>：转写的逐字时间几乎首尾相接，停顿被并进前一个字的时长里
 * （实测带标点的字一律 400ms），只看字幕剪口播会把真停顿留下、或把拖长音剪掉。静音区间来自声音本身，
 * 动效组件包 kit v2 的 {@code buildTalkingCut({silences})} 冲突时以它为准。</p>
 *
 * <p>失败只返回状态与原因，不抛异常：缺了静音数据剪辑仍可只按字幕做，不该让整轮创作失败。</p>
 */
@Component
public class SilenceDetector {
    private static final Logger log = LoggerFactory.getLogger(SilenceDetector.class);

    public static final String VERSION = "silence-v1";
    /** 低于它算静音（dBFS）。口播底噪一般在 -50 ~ -40dB，人声在 -25dB 以上。 */
    public static final int NOISE_DB = -35;
    /** 最短静音（毫秒）：与 kit buildTalkingCut 默认的 maxGapMs 一致，更短的停顿本来就不剪。 */
    public static final int MIN_SILENCE_MS = 250;
    static final int MAX_SECONDS = 600;
    private static final int TIMEOUT_SECONDS = 30;
    /** 上限：防止异常文件撑爆内存与工程文件。 */
    static final int MAX_SILENCES = 5000;
    private static final Pattern START = Pattern.compile("silence_start:\\s*(-?[0-9.]+)");
    private static final Pattern END = Pattern.compile("silence_end:\\s*(-?[0-9.]+)");

    /** 一段静音，毫秒，[startMs, endMs)。 */
    public record Silence(long startMs, long endMs) { }

    /**
     * 检测结果。
     *
     * @param status ok / no_audio / failed
     * @param reason 不是 ok 时的中文原因
     */
    public record Result(String status, String reason, List<Silence> silences) {
        public boolean ok() { return "ok".equals(status); }
    }

    private final String ffmpeg;

    public SilenceDetector(@Value("${fengmotion.asset.ffmpeg:ffmpeg}") String ffmpeg) {
        this.ffmpeg = ffmpeg;
    }

    /**
     * 检测一个音频或视频文件的静音区间。
     *
     * @param file       文件
     * @param durationMs 已知时长（结尾的静音没有 silence_end 时用它收尾）；未知传 null
     */
    public Result detect(Path file, Long durationMs) {
        Path err = null;
        Process process = null;
        try {
            err = Files.createTempFile("fengmotion-silence-", ".txt");
            List<String> command = List.of(ffmpeg, "-nostdin", "-hide_banner", "-nostats", "-v", "info",
                    "-i", file.toAbsolutePath().toString(), "-map", "0:a:0", "-vn", "-sn", "-dn",
                    "-t", String.valueOf(MAX_SECONDS),
                    "-af", "silencedetect=noise=" + NOISE_DB + "dB:d=" + String.format(Locale.ROOT, "%.3f", MIN_SILENCE_MS / 1000.0),
                    "-f", "null", "-");
            process = new ProcessBuilder(command)
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                    .redirectError(err.toFile())
                    .start();
            if (!process.waitFor(TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                ProcessOutput.terminate(process);
                return new Result("failed", "静音检测超过 " + TIMEOUT_SECONDS + " 秒，已跳过", List.of());
            }
            String output = ProcessOutput.tail(err, 4 * 1024 * 1024);
            if (process.exitValue() != 0) {
                if (output.contains("matches no streams") || output.contains("does not contain any stream")) {
                    return new Result("no_audio", "文件里没有音轨", List.of());
                }
                log.debug("静音检测失败（{}）：{}", process.exitValue(), ProcessOutput.redact(tailLines(output)).strip());
                return new Result("failed", "静音检测失败，已跳过", List.of());
            }
            return new Result("ok", null, parse(output, durationMs));
        } catch (IOException failure) {
            return new Result("failed", "无法运行 ffmpeg，已跳过静音检测", List.of());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            ProcessOutput.terminate(process);
            return new Result("failed", "静音检测被中断", List.of());
        } finally {
            if (err != null) {
                try { Files.deleteIfExists(err); } catch (IOException ignored) { }
            }
        }
    }

    /**
     * 解析 silencedetect 的日志（纯函数）：成对的 silence_start / silence_end 换成毫秒区间；
     * 结尾只有 start 的用 durationMs 收尾（不知道时长就丢掉）；负数夹到 0，过短与倒置的丢掉。
     */
    static List<Silence> parse(String log, Long durationMs) {
        List<Silence> out = new ArrayList<>();
        Long start = null;
        for (String line : log.split("\\R")) {
            Matcher s = START.matcher(line);
            if (s.find()) {
                start = Math.max(0, Math.round(Double.parseDouble(s.group(1)) * 1000));
                continue;
            }
            Matcher e = END.matcher(line);
            if (e.find() && start != null) {
                add(out, start, Math.round(Double.parseDouble(e.group(1)) * 1000));
                start = null;
            }
            if (out.size() >= MAX_SILENCES) break;
        }
        if (start != null && durationMs != null && out.size() < MAX_SILENCES) add(out, start, durationMs);
        return List.copyOf(out);
    }

    private static void add(List<Silence> out, long start, long end) {
        if (end - start >= MIN_SILENCE_MS / 2) out.add(new Silence(start, end));
    }

    private static String tailLines(String text) {
        return text.length() > 2048 ? text.substring(text.length() - 2048) : text;
    }
}
