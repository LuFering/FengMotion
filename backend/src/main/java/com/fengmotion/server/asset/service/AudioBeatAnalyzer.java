package com.fengmotion.server.asset.service;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.asset.domain.AudioBeatAnalysis;
import com.fengmotion.server.asset.domain.AudioBeatAnalysis.Segment;
import com.fengmotion.server.common.ProcessOutput;

/**
 * 从音频本身测出节拍、重拍与响度段落，交给 Agent 卡点用。
 *
 * <p><strong>做法</strong>（全部在 Java 里完成，不引入音频库）：
 * <ol>
 *   <li>ffmpeg 解码成 11025 Hz 单声道 16 位 PCM（写临时文件，不走管道，避免输出过大时互等）；</li>
 *   <li>短时傅里叶变换 → 对数幅度谱通量，减去 1 秒滑动均值，得到起音强度曲线；</li>
 *   <li>起音曲线自相关，在 55–200 BPM 内找峰，配一个以 120 BPM 为中心的宽先验，压住倍速/半速歧义；</li>
 *   <li>动态规划跟拍（拍间隔偏离估计速度会被惩罚），去掉首尾落在静音或前奏里的弱拍；</li>
 *   <li>每个拍点在原始采样上用 2.9 ms 小窗找能量上升最陡处精修，误差在几毫秒内；</li>
 *   <li>按 4/4 假设，比较四个相位的拍点力度定小节起点；差别不明显时按首拍起算并标低置信度；</li>
 *   <li>0.5 秒窗口响度包络粗分段：安静 / 渐强 / 高潮 / 渐弱 / 平稳。</li>
 * </ol>
 *
 * <p><strong>失败不影响创作</strong>：任何异常、超时、没有音轨都只返回带原因的结果，从不抛出。
 * 结果按文件 sha256 + 算法版本缓存在内存与数据目录，失败结果不缓存（可能只是暂时的）。</p>
 */
@Service
public class AudioBeatAnalyzer {

    private static final Logger log = LoggerFactory.getLogger(AudioBeatAnalyzer.class);

    /** 算法版本：改算法时递增，旧缓存自动失效。 */
    public static final String VERSION = "beat-v1";
    static final int SAMPLE_RATE = 11025;
    /** 只分析前 10 分钟：配乐通常远短于此，超长文件标 partial。 */
    static final int MAX_SECONDS = 600;
    private static final int DECODE_TIMEOUT_SECONDS = 30;
    private static final int WINDOW = 512;
    private static final int HOP = 128;
    private static final double MIN_BPM = 55;
    private static final double MAX_BPM = 200;
    private static final int MEMORY_LIMIT = 128;

    private final String ffmpeg;
    private final Path cacheDir;
    private final ObjectMapper json;
    private final Map<String, AudioBeatAnalysis> memory = new ConcurrentHashMap<>();

    @Autowired
    public AudioBeatAnalyzer(@Value("${fengmotion.asset.ffmpeg:ffmpeg}") String ffmpeg,
                             @Value("${fengmotion.data-dir:}") String dataDir, ObjectMapper json) {
        this(ffmpeg, dataDir == null || dataDir.isBlank() ? null
                : Path.of(dataDir).resolve("cache").resolve("audio-analysis"), json);
    }

    public AudioBeatAnalyzer(String ffmpeg, Path cacheDir, ObjectMapper json) {
        this.ffmpeg = ffmpeg;
        this.cacheDir = cacheDir;
        this.json = json;
    }

    /**
     * 分析一个音频或视频文件的音轨。
     *
     * @param file   文件
     * @param sha256 文件内容摘要（用作缓存键；为 null 时不缓存）
     * @return 分析结果，从不为 null，也从不抛出
     */
    public AudioBeatAnalysis analyze(Path file, String sha256) {
        String key = sha256 != null && sha256.matches("[0-9a-fA-F]{64}")
                ? sha256.toLowerCase(Locale.ROOT) + "-" + VERSION : null;
        if (key != null) {
            AudioBeatAnalysis hit = memory.get(key);
            if (hit != null) return hit;
            AudioBeatAnalysis disk = readDisk(key);
            if (disk != null) {
                remember(key, disk);
                return disk;
            }
        }
        long started = System.nanoTime();
        AudioBeatAnalysis result;
        try {
            Decoded decoded = decode(file);
            result = decoded.samples() == null
                    ? AudioBeatAnalysis.unavailable(VERSION, decoded.status(), decoded.reason())
                    : analyzeSamples(decoded.samples(), SAMPLE_RATE, decoded.partial());
        } catch (RuntimeException | OutOfMemoryError failure) {
            log.warn("节拍分析出错：{}", failure.toString());
            result = AudioBeatAnalysis.unavailable(VERSION, "failed", "节拍分析出错，已跳过");
        }
        result = result.withElapsed(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started));
        if (key != null && result.cacheable()) {
            remember(key, result);
            writeDisk(key, result);
        }
        return result;
    }

    // ───────────────────────────── 解码 ─────────────────────────────

    record Decoded(float[] samples, boolean partial, String status, String reason) { }

    Decoded decode(Path file) {
        Path out = null;
        Path err = null;
        Process process = null;
        try {
            out = Files.createTempFile("fengmotion-beat-", ".pcm");
            err = Files.createTempFile("fengmotion-beat-err-", ".txt");
            List<String> command = List.of(ffmpeg, "-nostdin", "-y", "-v", "error",
                    "-i", file.toAbsolutePath().toString(), "-map", "0:a:0", "-vn", "-sn", "-dn",
                    "-ac", "1", "-ar", String.valueOf(SAMPLE_RATE), "-t", String.valueOf(MAX_SECONDS),
                    "-f", "s16le", "-acodec", "pcm_s16le", out.toString());
            process = new ProcessBuilder(command)
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                    .redirectError(err.toFile())
                    .start();
            if (!process.waitFor(DECODE_TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                ProcessOutput.terminate(process);
                return new Decoded(null, false, "failed", "解码超过 " + DECODE_TIMEOUT_SECONDS + " 秒，已跳过节拍分析");
            }
            if (process.exitValue() != 0) {
                String tail = ProcessOutput.tail(err, 4096);
                if (tail.contains("matches no streams") || tail.contains("does not contain any stream")) {
                    return new Decoded(null, false, "no_audio", "文件里没有音轨");
                }
                log.debug("节拍分析解码失败（{}）：{}", process.exitValue(), ProcessOutput.redact(tail).strip());
                return new Decoded(null, false, "failed", "音频解码失败，已跳过节拍分析");
            }
            long bytes = Files.size(out);
            if (bytes < 2) return new Decoded(null, false, "no_audio", "文件里没有可解码的音频");
            int count = (int) Math.min(bytes / 2, (long) SAMPLE_RATE * MAX_SECONDS);
            float[] samples = new float[count];
            try (InputStream in = Files.newInputStream(out)) {
                byte[] buffer = new byte[65536];
                int index = 0;
                int carry = -1;
                int read;
                while (index < count && (read = in.read(buffer)) != -1) {
                    int pos = 0;
                    if (carry >= 0 && read > 0) {
                        samples[index++] = (short) ((carry & 255) | (buffer[0] << 8)) / 32768f;
                        carry = -1;
                        pos = 1;
                    }
                    for (; pos + 1 < read && index < count; pos += 2) {
                        samples[index++] = (short) ((buffer[pos] & 255) | (buffer[pos + 1] << 8)) / 32768f;
                    }
                    if (pos < read) carry = buffer[pos];
                }
            }
            boolean partial = count >= (long) SAMPLE_RATE * MAX_SECONDS - SAMPLE_RATE / 10;
            return new Decoded(samples, partial, "ok", null);
        } catch (IOException failure) {
            return new Decoded(null, false, "failed", "无法运行 ffmpeg，已跳过节拍分析");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return new Decoded(null, false, "failed", "节拍分析被中断");
        } finally {
            ProcessOutput.terminate(process);
            deleteQuietly(out);
            deleteQuietly(err);
        }
    }

    // ───────────────────────────── 分析 ─────────────────────────────

    /**
     * 对已解码的单声道采样做完整分析（纯计算，便于单测）。
     *
     * @param x       采样，范围 [-1, 1]
     * @param sr      采样率
     * @param partial 是否只是文件开头一部分
     * @return 分析结果
     */
    static AudioBeatAnalysis analyzeSamples(float[] x, int sr, boolean partial) {
        long durationMs = Math.round(x.length * 1000.0 / sr);
        double sumSq = 0;
        double peak = 0;
        for (float v : x) {
            sumSq += (double) v * v;
            peak = Math.max(peak, Math.abs(v));
        }
        double loudDb = round1(db(Math.sqrt(sumSq / Math.max(1, x.length))));
        double peakDb = round1(db(peak));
        List<Segment> segments = segments(x, sr);
        if (durationMs < 2000) return noBeat(durationMs, loudDb, peakDb, segments, partial, "音频不足 2 秒，无法估计节拍");
        if (peakDb < -50) return noBeat(durationMs, loudDb, peakDb, segments, partial, "音频几乎无声");

        double[] onset = onsetEnvelope(x);
        double fps = (double) sr / HOP;
        Tempo tempo = estimateTempo(onset, fps);
        if (tempo == null || tempo.strength() < 0.1 || strongPeaks(onset, fps) < 4) {
            return noBeat(durationMs, loudDb, peakDb, segments, partial,
                    "没有检测到稳定节拍（可能是持续音、人声或节奏很弱的音乐）");
        }
        int[] frames = trim(onset, track(onset, tempo.lag()));
        if (frames.length < 4) {
            return noBeat(durationMs, loudDb, peakDb, segments, partial, "可辨认的拍点太少，无法确定节拍");
        }

        double periodSec = tempo.lag() / fps;
        long[] beats = new long[frames.length];
        for (int i = 0; i < frames.length; i++) {
            double approx = frames[i] * (double) HOP / sr;
            beats[i] = Math.round(refine(x, sr, approx, periodSec) * 1000);
        }
        for (int i = 1; i < beats.length; i++) {
            if (beats[i] <= beats[i - 1]) beats[i] = beats[i - 1] + 1;
        }

        /* 拍号索引：DP 偶尔会跳过一拍，按估计周期把间隔折算成整数拍再回归，不被跳拍带偏。 */
        double periodMs = periodSec * 1000;
        double[] index = new double[beats.length];
        double[] normalized = new double[beats.length - 1];
        for (int i = 1; i < beats.length; i++) {
            double gap = beats[i] - beats[i - 1];
            long steps = Math.max(1, Math.round(gap / periodMs));
            index[i] = index[i - 1] + steps;
            normalized[i - 1] = gap / steps;
        }
        double intervalMs = slope(index, beats);
        if (!(intervalMs > 0)) intervalMs = periodMs;
        double cv = std(normalized) / Math.max(1e-9, mean(normalized));
        boolean steady = cv < 0.06;
        double bpm = Math.round(600000.0 / intervalMs) / 10.0;

        double atBeats = 0;
        for (int f : frames) atBeats += localMax(onset, f, 1);
        atBeats /= frames.length;
        double contrast = atBeats / Math.max(1e-9, mean(onset));
        String confidence;
        if (tempo.strength() >= 0.3 && contrast >= 3 && steady) confidence = "high";
        else if (tempo.strength() >= 0.15 && contrast >= 2) confidence = "medium";
        else confidence = "low";

        /* 重拍：4/4 假设下比较四个相位的平均力度。 */
        double[] accent = new double[beats.length];
        for (int i = 0; i < beats.length; i++) accent[i] = rms(x, (int) (beats[i] * sr / 1000), (int) (0.08 * sr));
        int phase = 0;
        String downbeatConfidence = "low";
        if (beats.length >= 8) {
            double[] means = new double[4];
            int[] counts = new int[4];
            for (int i = 0; i < beats.length; i++) {
                means[i % 4] += accent[i];
                counts[i % 4]++;
            }
            int best = 0;
            for (int p = 0; p < 4; p++) {
                means[p] /= Math.max(1, counts[p]);
                if (means[p] > means[best]) best = p;
            }
            double second = 0;
            for (int p = 0; p < 4; p++) if (p != best) second = Math.max(second, means[p]);
            if (means[best] >= 1.15 * second) {
                phase = best;
                downbeatConfidence = "high";
            }
        }
        List<Long> beatList = new ArrayList<>();
        List<Long> downbeats = new ArrayList<>();
        for (int i = 0; i < beats.length; i++) {
            beatList.add(beats[i]);
            if (i % 4 == phase) downbeats.add(beats[i]);
        }
        return new AudioBeatAnalysis(VERSION, "ok", null, durationMs, loudDb, peakDb, bpm, confidence,
                beats[0], Math.round(intervalMs * 10) / 10.0, steady, beatList, downbeats, downbeatConfidence,
                segments, partial, null);
    }

    private static AudioBeatAnalysis noBeat(long durationMs, double loudDb, double peakDb, List<Segment> segments,
                                            boolean partial, String reason) {
        return new AudioBeatAnalysis(VERSION, "no_beat", reason, durationMs, loudDb, peakDb, null, null, null,
                null, null, null, null, null, segments, partial, null);
    }

    /** 起音强度曲线：原始残差按标准差归一。 */
    static double[] onsetEnvelope(float[] x) {
        return normalize(onsetResidual(x));
    }

    static double[] normalize(double[] residual) {
        double[] onset = residual.clone();
        double sd = std(onset);
        if (sd > 1e-12) for (int i = 0; i < onset.length; i++) onset[i] /= sd;
        return onset;
    }

    /**
     * 对数幅度谱通量减去 1 秒滑动均值后半波整流（未归一，单位是「对数幅度增量之和」）。
     * 第一帧与静音比较：从第 0 秒就开始的拍子也要算起音。
     */
    static double[] onsetResidual(float[] x) {
        /* 居中分帧：两端各补半个窗口的零，第 f 帧以原始采样 f*HOP 为中心。
           否则从第 0 秒开始的起音落在 Hann 窗边缘被压掉，第一拍会丢。 */
        float[] padded = new float[x.length + WINDOW];
        System.arraycopy(x, 0, padded, WINDOW / 2, x.length);
        x = padded;
        int frames = x.length < WINDOW ? 0 : (x.length - WINDOW) / HOP + 1;
        double[] flux = new double[frames];
        if (frames == 0) return flux;
        double[] hann = new double[WINDOW];
        for (int i = 0; i < WINDOW; i++) hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WINDOW);
        int bins = WINDOW / 2 + 1;
        double[] re = new double[WINDOW];
        double[] im = new double[WINDOW];
        double[] previous = new double[bins];
        double[] current = new double[bins];
        Fft fft = new Fft(WINDOW);
        for (int f = 0; f < frames; f++) {
            int start = f * HOP;
            for (int i = 0; i < WINDOW; i++) {
                re[i] = x[start + i] * hann[i];
                im[i] = 0;
            }
            fft.transform(re, im);
            double sum = 0;
            for (int k = 0; k < bins; k++) {
                current[k] = Math.log1p(1000 * Math.hypot(re[k], im[k]) / WINDOW);
                if (k >= 2) sum += Math.max(0, current[k] - previous[k]);
            }
            flux[f] = sum;
            double[] swap = previous;
            previous = current;
            current = swap;
        }
        int half = (int) Math.round((double) SAMPLE_RATE / HOP / 2);
        double[] prefix = new double[frames + 1];
        for (int i = 0; i < frames; i++) prefix[i + 1] = prefix[i] + flux[i];
        double[] onset = new double[frames];
        for (int i = 0; i < frames; i++) {
            int lo = Math.max(0, i - half);
            int hi = Math.min(frames, i + half + 1);
            onset[i] = Math.max(0, flux[i] - (prefix[hi] - prefix[lo]) / (hi - lo));
        }
        return onset;
    }

    record Tempo(double lag, double strength) { }

    /** 起音曲线自相关找周期；120 BPM 为中心、1 个八度宽的对数高斯先验压住倍速/半速歧义。 */
    static Tempo estimateTempo(double[] o, double fps) {
        int n = o.length;
        int minLag = Math.max(2, (int) Math.floor(60 * fps / MAX_BPM));
        int maxLag = Math.min((int) Math.ceil(60 * fps / MIN_BPM), n / 3);
        if (maxLag <= minLag + 1) return null;
        double m = mean(o);
        double[] acf = new double[maxLag + 2];
        for (int lag = 0; lag < acf.length; lag++) {
            double s = 0;
            for (int t = 0; t + lag < n; t++) s += (o[t] - m) * (o[t + lag] - m);
            acf[lag] = s / (n - lag);
        }
        if (acf[0] <= 0) return null;
        int best = -1;
        double bestScore = Double.NEGATIVE_INFINITY;
        for (int lag = minLag; lag <= maxLag; lag++) {
            if (acf[lag] < acf[lag - 1] || acf[lag] < acf[lag + 1] || acf[lag] <= 0) continue;
            double bpm = 60 * fps / lag;
            double octave = Math.log(bpm / 120) / Math.log(2);
            double score = acf[lag] / acf[0] * Math.exp(-0.5 * octave * octave);
            if (score > bestScore) {
                bestScore = score;
                best = lag;
            }
        }
        if (best < 0) return null;
        double a = acf[best - 1];
        double b = acf[best];
        double c = acf[best + 1];
        double denom = a - 2 * b + c;
        double delta = Math.abs(denom) < 1e-12 ? 0 : Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / denom));
        return new Tempo(best + delta, b / acf[0]);
    }

    /** 动态规划跟拍：每个拍点的得分 = 起音强度 + 前一拍得分 − 拍间隔偏离周期的惩罚。 */
    static int[] track(double[] o, double period) {
        int n = o.length;
        if (n == 0) return new int[0];
        double[] score = new double[n];
        int[] back = new int[n];
        int lo = Math.max(1, (int) Math.round(period / 2));
        int hi = Math.max(lo + 1, (int) Math.round(period * 2));
        double alpha = 100;
        for (int t = 0; t < n; t++) {
            double best = 0;
            int arg = -1;
            for (int tau = Math.max(0, t - hi); tau <= t - lo; tau++) {
                double r = Math.log((t - tau) / period);
                double v = score[tau] - alpha * r * r;
                if (v > best) {
                    best = v;
                    arg = tau;
                }
            }
            score[t] = o[t] + best;
            back[t] = arg;
        }
        int end = Math.max(0, n - (int) Math.round(period));
        int last = end;
        for (int t = end; t < n; t++) if (score[t] > score[last]) last = t;
        List<Integer> beats = new ArrayList<>();
        for (int t = last; t >= 0; t = back[t]) beats.add(t);
        int[] out = new int[beats.size()];
        for (int i = 0; i < out.length; i++) out[i] = beats.get(out.length - 1 - i);
        return out;
    }

    /** 去掉首尾落在静音 / 前奏里的弱拍：从第一个「连续三拍都够强」处开始，到最后一个这样的位置结束。 */
    static int[] trim(double[] o, int[] beats) {
        if (beats.length < 3) return new int[0];
        double[] s = new double[beats.length];
        for (int i = 0; i < beats.length; i++) s[i] = localMax(o, beats[i], 1);
        double[] sorted = s.clone();
        Arrays.sort(sorted);
        double threshold = 0.3 * sorted[sorted.length / 2];
        int start = -1;
        for (int i = 0; i + 2 < s.length; i++) {
            if (s[i] >= threshold && s[i + 1] >= threshold && s[i + 2] >= threshold) {
                start = i;
                break;
            }
        }
        if (start < 0) return new int[0];
        int end = start;
        for (int j = s.length - 1; j >= start + 2; j--) {
            if (s[j] >= threshold && s[j - 1] >= threshold && s[j - 2] >= threshold) {
                end = j;
                break;
            }
        }
        return Arrays.copyOfRange(beats, start, end + 1);
    }

    /**
     * 在原始采样上精修一个拍点：在 ±min(50ms, 1/4 拍) 内找 32 采样小窗能量上升最陡处。
     * 没有明显起音（上升不足 3 dB）时保留帧级估计。
     */
    static double refine(float[] x, int sr, double approxSec, double periodSec) {
        int block = 32;
        int gap = 64;
        int step = 4;
        double half = Math.min(0.05, periodSec * 0.25);
        int from = Math.max(gap, (int) ((approxSec - half) * sr));
        int to = Math.min(x.length - block, (int) ((approxSec + half) * sr));
        if (to <= from) return approxSec;
        int base = from - gap;
        double[] prefix = new double[to + block - base + 1];
        for (int i = base; i < to + block; i++) prefix[i - base + 1] = prefix[i - base] + (double) x[i] * x[i];
        double local = prefix[prefix.length - 1] / Math.max(1, prefix.length - 1) * block;
        double floor = Math.max(1e-10, local * 1e-4);
        double bestRise = 0;
        int bestAt = -1;
        for (int p = from; p <= to; p += step) {
            double now = prefix[p - base + block] - prefix[p - base];
            double before = prefix[p - gap - base + block] - prefix[p - gap - base];
            double rise = 10 * Math.log10((now + floor) / (before + floor));
            if (rise > bestRise) {
                bestRise = rise;
                bestAt = p;
            }
        }
        return bestAt < 0 || bestRise < 3 ? approxSec : (double) bestAt / sr;
    }

    /** 起音曲线里够强（≥ 最大值 15%）且相距 ≥ 100ms 的峰数；持续音只有开头一个。 */
    static int strongPeaks(double[] o, double fps) {
        double max = 0;
        for (double v : o) max = Math.max(max, v);
        if (max <= 0) return 0;
        int spacing = (int) Math.round(0.1 * fps);
        int count = 0;
        int last = -spacing;
        for (int i = 1; i + 1 < o.length; i++) {
            if (o[i] >= 0.15 * max && o[i] >= o[i - 1] && o[i] >= o[i + 1] && i - last >= spacing) {
                count++;
                last = i;
            }
        }
        return count;
    }

    // ───────────────────────────── 分段 ─────────────────────────────

    /** 0.5 秒窗口响度包络粗分段。 */
    static List<Segment> segments(float[] x, int sr) {
        long durationMs = Math.round(x.length * 1000.0 / sr);
        int win = sr / 2;
        int n = x.length / win + (x.length % win >= win / 2 ? 1 : 0);
        if (n < 2) {
            return durationMs <= 0 ? List.of()
                    : List.of(new Segment(0, durationMs, "steady", round1(db(rms(x, 0, x.length)))));
        }
        double[] level = new double[n];
        for (int i = 0; i < n; i++) level[i] = db(rms(x, i * win, win));
        double[] smooth = new double[n];
        for (int i = 0; i < n; i++) {
            double s = 0;
            int c = 0;
            for (int j = Math.max(0, i - 1); j <= Math.min(n - 1, i + 1); j++) {
                s += level[j];
                c++;
            }
            smooth[i] = s / c;
        }
        double[] sorted = smooth.clone();
        Arrays.sort(sorted);
        double loud = sorted[(int) Math.floor(0.9 * (n - 1))];
        /* 安静段用未平滑的响度判断：平滑会把前奏与正文的边界糊开。 */
        double[] rawSorted = level.clone();
        Arrays.sort(rawSorted);
        double rawLoud = rawSorted[(int) Math.floor(0.9 * (n - 1))];
        String[] kind = new String[n];
        List<Double> active = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            if (level[i] < -50 || level[i] < rawLoud - 12) kind[i] = "quiet";
            else active.add(smooth[i]);
        }
        double range = 0;
        if (!active.isEmpty()) {
            double[] a = active.stream().mapToDouble(Double::doubleValue).sorted().toArray();
            range = a[(int) Math.floor(0.9 * (a.length - 1))] - a[(int) Math.floor(0.1 * (a.length - 1))];
        }
        for (int i = 0; i < n; i++) {
            if (kind[i] != null) continue;
            if (range < 4) {
                kind[i] = "steady";
                continue;
            }
            if (smooth[i] >= loud - 3) {
                kind[i] = "climax";
                continue;
            }
            int a = Math.max(0, i - 2);
            int b = Math.min(n - 1, i + 2);
            double slope = (smooth[b] - smooth[a]) / Math.max(0.5, (b - a) * 0.5);
            kind[i] = slope > 1.5 ? "rising" : slope < -1.5 ? "falling" : "steady";
        }
        /* 合并相邻同类，再把短于 1 秒的段并入前一段（第一段则并入后一段），直到稳定。 */
        List<int[]> runs = new ArrayList<>();
        List<String> kinds = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            if (!kinds.isEmpty() && kinds.getLast().equals(kind[i])) runs.getLast()[1] = i + 1;
            else {
                runs.add(new int[] { i, i + 1 });
                kinds.add(kind[i]);
            }
        }
        boolean changed = true;
        while (changed && runs.size() > 1) {
            changed = false;
            for (int r = 0; r < runs.size(); r++) {
                if (runs.get(r)[1] - runs.get(r)[0] >= 2) continue;
                int into = r == 0 ? 1 : r - 1;
                int[] target = runs.get(into);
                target[0] = Math.min(target[0], runs.get(r)[0]);
                target[1] = Math.max(target[1], runs.get(r)[1]);
                runs.remove(r);
                kinds.remove(r);
                for (int k = runs.size() - 1; k > 0; k--) {
                    if (kinds.get(k).equals(kinds.get(k - 1))) {
                        runs.get(k - 1)[1] = runs.get(k)[1];
                        runs.remove(k);
                        kinds.remove(k);
                    }
                }
                changed = true;
                break;
            }
        }
        List<Segment> out = new ArrayList<>();
        for (int r = 0; r < runs.size(); r++) {
            int[] run = runs.get(r);
            double s = 0;
            for (int i = run[0]; i < run[1]; i++) s += level[i];
            long start = Math.round(run[0] * 500.0);
            long end = r == runs.size() - 1 ? durationMs : Math.round(run[1] * 500.0);
            out.add(new Segment(start, Math.max(start, end), kinds.get(r), round1(s / (run[1] - run[0]))));
        }
        return out;
    }

    // ───────────────────────────── 工具 ─────────────────────────────

    private static double localMax(double[] o, int at, int radius) {
        double best = 0;
        for (int i = Math.max(0, at - radius); i <= Math.min(o.length - 1, at + radius); i++) best = Math.max(best, o[i]);
        return best;
    }

    private static double rms(float[] x, int from, int length) {
        int start = Math.max(0, from);
        int end = Math.min(x.length, from + length);
        if (end <= start) return 0;
        double s = 0;
        for (int i = start; i < end; i++) s += (double) x[i] * x[i];
        return Math.sqrt(s / (end - start));
    }

    private static double db(double amplitude) {
        return amplitude <= 1e-6 ? -120 : 20 * Math.log10(amplitude);
    }

    private static double round1(double v) {
        return Math.round(v * 10) / 10.0;
    }

    private static double mean(double[] v) {
        if (v.length == 0) return 0;
        double s = 0;
        for (double d : v) s += d;
        return s / v.length;
    }

    private static double std(double[] v) {
        if (v.length == 0) return 0;
        double m = mean(v);
        double s = 0;
        for (double d : v) s += (d - m) * (d - m);
        return Math.sqrt(s / v.length);
    }

    private static double slope(double[] x, long[] y) {
        double mx = mean(x);
        double my = 0;
        for (long v : y) my += v;
        my /= y.length;
        double num = 0;
        double den = 0;
        for (int i = 0; i < x.length; i++) {
            num += (x[i] - mx) * (y[i] - my);
            den += (x[i] - mx) * (x[i] - mx);
        }
        return den <= 0 ? Double.NaN : num / den;
    }

    /** 原地基 2 复数 FFT。 */
    static final class Fft {
        private final int n;
        private final int[] reverse;
        private final double[] cos;
        private final double[] sin;

        Fft(int n) {
            this.n = n;
            int bits = Integer.numberOfTrailingZeros(n);
            reverse = new int[n];
            for (int i = 0; i < n; i++) reverse[i] = Integer.reverse(i) >>> (32 - bits);
            cos = new double[n / 2];
            sin = new double[n / 2];
            for (int i = 0; i < n / 2; i++) {
                cos[i] = Math.cos(-2 * Math.PI * i / n);
                sin[i] = Math.sin(-2 * Math.PI * i / n);
            }
        }

        void transform(double[] re, double[] im) {
            for (int i = 0; i < n; i++) {
                int j = reverse[i];
                if (j > i) {
                    double t = re[i]; re[i] = re[j]; re[j] = t;
                    t = im[i]; im[i] = im[j]; im[j] = t;
                }
            }
            for (int size = 2; size <= n; size <<= 1) {
                int halfSize = size >> 1;
                int stride = n / size;
                for (int start = 0; start < n; start += size) {
                    for (int k = 0; k < halfSize; k++) {
                        double wr = cos[k * stride];
                        double wi = sin[k * stride];
                        int a = start + k;
                        int b = a + halfSize;
                        double tr = re[b] * wr - im[b] * wi;
                        double ti = re[b] * wi + im[b] * wr;
                        re[b] = re[a] - tr;
                        im[b] = im[a] - ti;
                        re[a] += tr;
                        im[a] += ti;
                    }
                }
            }
        }
    }

    // ───────────────────────────── 缓存 ─────────────────────────────

    private void remember(String key, AudioBeatAnalysis result) {
        if (memory.size() >= MEMORY_LIMIT) memory.clear();
        memory.put(key, result);
    }

    private AudioBeatAnalysis readDisk(String key) {
        if (cacheDir == null || json == null) return null;
        Path file = cacheDir.resolve(key + ".json");
        try {
            if (!Files.isRegularFile(file)) return null;
            AudioBeatAnalysis cached = json.readValue(file.toFile(), AudioBeatAnalysis.class);
            return cached != null && VERSION.equals(cached.version()) ? cached : null;
        } catch (IOException | RuntimeException unreadable) {
            log.debug("节拍分析缓存不可读，重新分析：{}", unreadable.getMessage());
            return null;
        }
    }

    private void writeDisk(String key, AudioBeatAnalysis result) {
        if (cacheDir == null || json == null) return;
        try {
            Files.createDirectories(cacheDir);
            Path temporary = Files.createTempFile(cacheDir, ".beat-", ".tmp");
            try {
                json.writeValue(temporary.toFile(), result);
                Files.move(temporary, cacheDir.resolve(key + ".json"),
                        java.nio.file.StandardCopyOption.REPLACE_EXISTING, java.nio.file.StandardCopyOption.ATOMIC_MOVE);
            } finally {
                Files.deleteIfExists(temporary);
            }
        } catch (IOException | RuntimeException failure) {
            log.debug("节拍分析缓存写入失败：{}", failure.getMessage());
        }
    }

    private static void deleteQuietly(Path file) {
        if (file == null) return;
        try {
            Files.deleteIfExists(file);
        } catch (IOException ignored) {
            // 临时文件删不掉不影响结果
        }
    }
}
