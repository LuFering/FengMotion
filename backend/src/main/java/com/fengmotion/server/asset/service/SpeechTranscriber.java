package com.fengmotion.server.asset.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Stream;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.asset.domain.SpeechTranscript;
import com.fengmotion.server.common.ProcessOutput;

/**
 * 本地离线转写：把音频（或视频音轨）里的人声识别成带逐字时间的字幕，交给 Agent 做口播字幕与按句剪辑。
 *
 * <p><strong>做法</strong>：ffmpeg 解码成 16 kHz 单声道 wav（写临时文件），再用 node 调
 * {@code tools/asr/transcribe.mjs}（sherpa-onnx：silero-vad 分段 + FireRedASR2-CTC 逐字时间，标点按停顿推断）。
 * 工具把结果写进文件而不是 stdout，避免长音频时管道互等。模型选型与许可见
 * {@code docs/decisions/2026-11-27-口播转写模型选型与许可.md}。</p>
 *
 * <p><strong>模型按需下载</strong>：模型压缩包约 500MB、解压后约 740MB，不随安装包分发；第一次需要时在后台调
 * {@code tools/asr/fetch-models.mjs} 下到数据目录（校验 sha256），本次返回 {@code capability_unavailable}
 * 并写明原因，不阻塞创作；下载完成后的上传即可转写。同一进程只发起一次下载，失败的原因保留到下次重试。</p>
 *
 * <p><strong>失败不影响创作</strong>：其余异常、超时返回 {@code failed}，从不抛出。结果按 sha256 + 版本 + 模型
 * 缓存在内存与数据目录，失败与未就绪不缓存。转写很吃 CPU，同一时刻只跑一个，排队期间命中缓存直接返回。</p>
 */
@Service
public class SpeechTranscriber {

    private static final Logger log = LoggerFactory.getLogger(SpeechTranscriber.class);

    /** 结果格式版本；改字段或切句规则时升级，旧缓存随之失效。 */
    public static final String VERSION = "asr-v3";
    /** 识别模型；换模型同样让缓存失效（与 tools/asr/fetch-models.mjs 的清单一致）。 */
    public static final String MODEL = "fire-red-asr2-ctc-int8-2026-02-25";
    static final String MODEL_DIR = "sherpa-onnx-fire-red-asr2-ctc-zh_en-int8-2026-02-25";
    static final String VAD_FILE = "silero_vad_v5.onnx";
    static final int SAMPLE_RATE = 16000;
    /** 只转写前 10 分钟，与节拍分析一致。 */
    static final int MAX_SECONDS = 600;
    private static final int DECODE_TIMEOUT_SECONDS = 60;
    /** 模型下载上限：约 500MB 压缩包，慢网也够。 */
    private static final int DOWNLOAD_TIMEOUT_MINUTES = 60;
    private static final int MEMORY_LIMIT = 64;
    private static final int RESULT_MAX_BYTES = 32 * 1024 * 1024;

    private final String ffmpeg;
    private final String node;
    private final Path toolDir;
    private final Path modelsDir;
    private final Path cacheDir;
    private final ObjectMapper json;
    private final int threads;
    private final int timeoutSeconds;
    private final boolean autoDownload;
    private final Map<String, SpeechTranscript> memory = new ConcurrentHashMap<>();
    private final Semaphore running = new Semaphore(1);
    private final AtomicBoolean downloading = new AtomicBoolean();
    /** 最近一次后台下载失败的原因；成功或未下载过时为 null。 */
    private final AtomicReference<String> downloadFailure = new AtomicReference<>();

    @Autowired
    public SpeechTranscriber(@Value("${fengmotion.asset.ffmpeg:ffmpeg}") String ffmpeg,
                             @Value("${fengmotion.remotion.node:node}") String node,
                             @Value("${fengmotion.asr.tool-dir:}") String toolDir,
                             @Value("${fengmotion.asr.models-dir:}") String modelsDir,
                             @Value("${fengmotion.asr.threads:2}") int threads,
                             @Value("${fengmotion.asr.timeout-seconds:300}") int timeoutSeconds,
                             @Value("${fengmotion.asr.auto-download:true}") boolean autoDownload,
                             @Value("${fengmotion.data-dir:}") String dataDir, ObjectMapper json) {
        this(ffmpeg, node,
                blank(toolDir) ? locateTool() : Path.of(toolDir).toAbsolutePath().normalize(),
                !blank(modelsDir) ? Path.of(modelsDir).toAbsolutePath().normalize()
                        : blank(dataDir) ? null : Path.of(dataDir).resolve("models").resolve("asr"),
                blank(dataDir) ? null : Path.of(dataDir).resolve("cache").resolve("transcripts"),
                json, threads, timeoutSeconds, autoDownload);
    }

    public SpeechTranscriber(String ffmpeg, String node, Path toolDir, Path modelsDir, Path cacheDir,
                             ObjectMapper json, int threads, int timeoutSeconds, boolean autoDownload) {
        this.ffmpeg = ffmpeg;
        this.node = node;
        this.toolDir = toolDir;
        this.modelsDir = modelsDir;
        this.cacheDir = cacheDir;
        this.json = json;
        this.threads = Math.max(1, Math.min(8, threads));
        this.timeoutSeconds = Math.max(10, timeoutSeconds);
        this.autoDownload = autoDownload;
    }

    /** 开发态按 user.dir 找 tools/asr；打包态由壳传 fengmotion.asr.tool-dir。 */
    static Path locateTool() {
        Path cwd = Path.of(System.getProperty("user.dir")).toAbsolutePath().normalize();
        for (Path directory : List.of(cwd.resolve("tools/asr"), cwd.resolve("backend/tools/asr"),
                cwd.resolve("FengMotion-desktop/backend/tools/asr"))) {
            if (Files.isRegularFile(directory.resolve("transcribe.mjs"))) return directory;
        }
        return cwd.resolve("tools/asr");
    }

    /**
     * 转写工具与依赖是否就绪（不含模型）。
     *
     * @return null 表示就绪；否则为中文原因
     */
    String toolMissing() {
        if (toolDir == null || !Files.isRegularFile(toolDir.resolve("transcribe.mjs"))) return "转写工具缺失";
        if (!Files.isDirectory(toolDir.resolve("node_modules").resolve("sherpa-onnx-node"))) {
            return "转写工具依赖未安装";
        }
        return null;
    }

    /** 模型文件是否齐全（只看存在与非空；完整 sha256 在下载时已核对）。 */
    boolean modelsReady() {
        if (modelsDir == null) return false;
        Path model = modelsDir.resolve(MODEL_DIR);
        return nonEmpty(model.resolve("model.int8.onnx")) && nonEmpty(model.resolve("tokens.txt"))
                && nonEmpty(modelsDir.resolve(VAD_FILE));
    }

    /**
     * 转写能力是否就绪；模型缺失且允许自动下载时，顺手在后台发起下载。
     *
     * @return null 表示工具、依赖、模型齐全；否则为中文原因
     */
    public String unavailableReason() {
        String tool = toolMissing();
        if (tool != null) return tool;
        if (modelsDir == null) return "未配置转写模型目录";
        if (modelsReady()) return null;
        if (!autoDownload) return "转写模型未下载";
        String failure = downloadFailure.get();
        if (startDownload()) return "转写模型首次使用需要下载（约 500MB），已在后台开始下载，完成后新上传的文件即可转写";
        if (downloading.get()) return "转写模型正在后台下载，完成后新上传的文件即可转写";
        return "转写模型下载失败（" + (failure == null ? "原因未知" : failure) + "）";
    }

    public record ModelStatus(boolean ready, boolean downloading, boolean failed, boolean canDownload) {}

    /** 删除和下载只触及模型清单，不能与转写并行。查询状态不会触发按需下载。 */
    public synchronized ModelStatus manageModels(String action) throws IOException {
        boolean canDownload = modelsDir != null && toolMissing() == null && Files.isRegularFile(toolDir.resolve("fetch-models.mjs"));
        switch (action) {
            case "status" -> { }
            case "download" -> {
                if (!canDownload) throw new IOException();
                if (!modelsReady() && !downloading.get()) {
                    if (running.availablePermits() == 0) throw new IllegalStateException();
                    startDownload();
                }
            }
            case "delete" -> {
                if (modelsDir == null) throw new IOException();
                if (downloading.get() || !running.tryAcquire()) throw new IllegalStateException();
                try {
                    Path model = modelsDir.resolve(MODEL_DIR);
                    if (Files.isSymbolicLink(modelsDir) || Files.isSymbolicLink(model)) throw new IOException();
                    for (Path file : List.of(model.resolve("model.int8.onnx"), model.resolve("tokens.txt"), modelsDir.resolve(VAD_FILE))) {
                        if (Files.isRegularFile(file, java.nio.file.LinkOption.NOFOLLOW_LINKS)) Files.delete(file);
                    }
                    downloadFailure.set(null);
                } finally {
                    running.release();
                }
            }
            default -> throw new IllegalArgumentException();
        }
        return new ModelStatus(modelsReady(), downloading.get(), downloadFailure.get() != null, canDownload);
    }

    public SpeechTranscript cachedTranscript(String hash) {
        if (hash == null || !hash.matches("[0-9a-f]{64}")) return null;
        return cached(hash + "-" + VERSION + "-" + MODEL);
    }

    /** 导入预热在后台等待首次按需下载，前台创作仍立即返回能力状态。 */
    void warm(Path file, String hash) throws InterruptedException {
        if (cachedTranscript(hash) != null || toolMissing() != null) return;
        synchronized (this) {
            if (!modelsReady() && autoDownload && !downloading.get() && downloadFailure.get() == null) startDownload();
            while (downloading.get()) wait();
        }
        if (modelsReady() && Files.isRegularFile(file)) transcribe(file, hash);
    }

    /** 发起后台下载；已在下载或无法下载时返回 false。 */
    synchronized boolean startDownload() {
        if (!downloading.compareAndSet(false, true)) return false;
        downloadFailure.set(null);
        Thread worker = new Thread(() -> {
            try {
                String failure = fetchModels();
                downloadFailure.set(failure);
                if (failure == null) log.info("转写模型已下载到数据目录");
                else log.warn("转写模型下载失败：{}", failure);
            } finally {
                synchronized (this) { downloading.set(false); notifyAll(); }
            }
        }, "fengmotion-asr-download");
        worker.setDaemon(true);
        worker.start();
        return true;
    }

    /** 同步下载模型（后台线程里调用）；成功返回 null，否则返回原因。 */
    String fetchModels() {
        Path script = toolDir.resolve("fetch-models.mjs");
        if (!Files.isRegularFile(script)) return "下载脚本缺失";
        Path err = null;
        Process process = null;
        try {
            Files.createDirectories(modelsDir);
            err = Files.createTempFile("fengmotion-asr-fetch-", ".txt");
            process = new ProcessBuilder(node, script.toString(), "--dir", modelsDir.toString())
                    .directory(toolDir.toFile())
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                    .redirectError(err.toFile())
                    .start();
            if (!process.waitFor(DOWNLOAD_TIMEOUT_MINUTES, TimeUnit.MINUTES)) return "下载超时";
            if (process.exitValue() != 0) return ProcessOutput.redact(toolError(ProcessOutput.tail(err, 8192)));
            return modelsReady() ? null : "下载后模型文件仍不完整";
        } catch (IOException failure) {
            return "无法运行下载脚本";
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return "下载被中断";
        } finally {
            if (process != null) ProcessOutput.terminate(process);
            deleteQuietly(err);
        }
    }

    /**
     * 转写一个音频或视频文件的音轨。
     *
     * @param file   文件
     * @param sha256 文件内容摘要（缓存键；为 null 时不缓存）
     * @return 转写结果，从不为 null，也从不抛出
     */
    public SpeechTranscript transcribe(Path file, String sha256) {
        String key = sha256 != null && sha256.matches("[0-9a-fA-F]{64}")
                ? sha256.toLowerCase(Locale.ROOT) + "-" + VERSION + "-" + MODEL : null;
        SpeechTranscript cached = cached(key);
        if (cached != null) return cached;
        String missing = unavailableReason();
        if (missing != null) return SpeechTranscript.unavailable(VERSION, "capability_unavailable", missing);
        long started = System.nanoTime();
        SpeechTranscript result;
        boolean acquired = false;
        try {
            running.acquire();
            acquired = true;
            if (!modelsReady() || downloading.get()) return SpeechTranscript.unavailable(VERSION, "capability_unavailable", "转写模型不可用");
            // 排队期间别的请求可能已经转完同一个文件
            cached = cached(key);
            if (cached != null) return cached;
            started = System.nanoTime();
            result = run(file);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            result = SpeechTranscript.unavailable(VERSION, "failed", "转写被中断");
        } catch (RuntimeException | OutOfMemoryError failure) {
            log.warn("转写出错：{}", failure.toString());
            result = SpeechTranscript.unavailable(VERSION, "failed", "转写出错，已跳过");
        } finally {
            if (acquired) running.release();
        }
        result = result.stamped(VERSION, MODEL, TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started));
        if (key != null && result.cacheable()) {
            remember(key, result);
            writeDisk(key, result);
        }
        return result;
    }

    private SpeechTranscript cached(String key) {
        if (key == null) return null;
        SpeechTranscript hit = memory.get(key);
        if (hit != null) return hit;
        SpeechTranscript disk = readDisk(key);
        if (disk != null) remember(key, disk);
        return disk;
    }

    // ───────────────────────────── 解码与识别 ─────────────────────────────

    private SpeechTranscript run(Path file) {
        Path work = null;
        try {
            work = Files.createTempDirectory("fengmotion-asr-");
            Path wav = work.resolve("audio.wav");
            SpeechTranscript decodeFailure = decode(file, wav, work.resolve("ffmpeg.txt"));
            if (decodeFailure != null) return decodeFailure;
            return recognize(wav, work.resolve("result.json"), work.resolve("node.txt"));
        } catch (IOException failure) {
            log.warn("转写读写临时文件失败：{}", failure.toString());
            return fail("转写读写临时文件失败，已跳过");
        } finally {
            deleteTree(work);
        }
    }

    /** 解码成 16 kHz 单声道 wav；成功返回 null，否则返回带原因的结果。 */
    SpeechTranscript decode(Path file, Path wav, Path err) throws IOException {
        List<String> command = List.of(ffmpeg, "-nostdin", "-y", "-v", "error",
                "-i", file.toAbsolutePath().toString(), "-map", "0:a:0", "-vn", "-sn", "-dn",
                "-ac", "1", "-ar", String.valueOf(SAMPLE_RATE), "-t", String.valueOf(MAX_SECONDS),
                "-c:a", "pcm_s16le", wav.toString());
        Process process;
        try {
            process = new ProcessBuilder(command)
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                    .redirectError(err.toFile())
                    .start();
        } catch (IOException failure) {
            return fail("无法运行 ffmpeg，已跳过转写");
        }
        try {
            if (!process.waitFor(DECODE_TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                return fail("解码超过 " + DECODE_TIMEOUT_SECONDS + " 秒，已跳过转写");
            }
            if (process.exitValue() != 0) {
                String tail = ProcessOutput.tail(err, 4096);
                if (tail.contains("matches no streams") || tail.contains("does not contain any stream")) {
                    return SpeechTranscript.unavailable(VERSION, "no_audio", "文件里没有音轨");
                }
                log.debug("转写解码失败（{}）：{}", process.exitValue(), ProcessOutput.redact(tail).strip());
                return fail("音频解码失败，已跳过转写");
            }
            // 44 字节 wav 头之外至少要有一个采样
            if (!Files.isRegularFile(wav) || Files.size(wav) <= 46) {
                return SpeechTranscript.unavailable(VERSION, "no_audio", "文件里没有可解码的音频");
            }
            return null;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return fail("转写被中断");
        } finally {
            ProcessOutput.terminate(process);
        }
    }

    SpeechTranscript recognize(Path wav, Path out, Path err) throws IOException {
        List<String> command = new ArrayList<>(List.of(node, toolDir.resolve("transcribe.mjs").toString(),
                "--wav", wav.toString(),
                "--model", modelsDir.resolve(MODEL_DIR).toString(),
                "--vad", modelsDir.resolve(VAD_FILE).toString(),
                "--out", out.toString(), "--threads", String.valueOf(threads)));
        Process process;
        try {
            process = new ProcessBuilder(command)
                    .directory(toolDir.toFile())
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                    .redirectError(err.toFile())
                    .start();
        } catch (IOException failure) {
            return SpeechTranscript.unavailable(VERSION, "capability_unavailable", "无法运行 node，已跳过转写");
        }
        try {
            if (!process.waitFor(timeoutSeconds, TimeUnit.SECONDS)) {
                return fail("转写超过 " + timeoutSeconds + " 秒，已跳过");
            }
            if (process.exitValue() != 0) {
                String message = toolError(ProcessOutput.tail(err, 8192));
                log.warn("转写工具失败（{}）：{}", process.exitValue(), ProcessOutput.redact(message));
                return fail("转写失败，已跳过");
            }
            if (!Files.isRegularFile(out)) return fail("转写工具没有写出结果，已跳过");
            return parse(ProcessOutput.read(out, RESULT_MAX_BYTES));
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return fail("转写被中断");
        } finally {
            ProcessOutput.terminate(process);
        }
    }

    /** 工具约定 stderr 末行是 {"error": "..."}；不是 JSON 时取末行原文。 */
    String toolError(String stderr) {
        String[] lines = stderr == null ? new String[0] : stderr.strip().split("\\R");
        String last = lines.length == 0 ? "" : lines[lines.length - 1].strip();
        try {
            JsonNode node = json.readTree(last);
            if (node != null && node.hasNonNull("error")) return node.get("error").asText();
        } catch (IOException | RuntimeException ignored) { }
        return last;
    }

    /** 工具输出 → 结果。工具的 elapsedMs 是分阶段对象，这里去掉，换成后端统计的总耗时。 */
    SpeechTranscript parse(String text) throws IOException {
        JsonNode root = json.readTree(text);
        if (!(root instanceof ObjectNode object)) return fail("转写结果格式不对，已跳过");
        JsonNode elapsed = object.remove("elapsedMs");
        if (elapsed != null) log.debug("转写分阶段耗时：{}", elapsed);
        String status = object.path("status").asText("");
        if (!"ok".equals(status) && !"no_speech".equals(status)) return fail("转写结果状态未知，已跳过");
        return json.treeToValue(object, SpeechTranscript.class);
    }

    private static SpeechTranscript fail(String reason) {
        return SpeechTranscript.unavailable(VERSION, "failed", reason);
    }

    // ───────────────────────────── 缓存 ─────────────────────────────

    private void remember(String key, SpeechTranscript result) {
        if (memory.size() >= MEMORY_LIMIT) memory.clear();
        memory.put(key, result);
    }

    private SpeechTranscript readDisk(String key) {
        if (cacheDir == null || json == null) return null;
        Path file = cacheDir.resolve(key + ".json");
        if (!Files.isRegularFile(file)) return null;
        try {
            SpeechTranscript cached = json.readValue(file.toFile(), SpeechTranscript.class);
            return cached != null && VERSION.equals(cached.version()) && MODEL.equals(cached.model()) ? cached : null;
        } catch (IOException | RuntimeException failure) {
            log.debug("转写缓存损坏，已丢弃：{}", failure.toString());
            deleteQuietly(file);
            return null;
        }
    }

    private void writeDisk(String key, SpeechTranscript result) {
        if (cacheDir == null || json == null) return;
        Path temporary = null;
        try {
            Files.createDirectories(cacheDir);
            temporary = Files.createTempFile(cacheDir, ".asr-", ".tmp");
            json.writeValue(temporary.toFile(), result);
            try {
                Files.move(temporary, cacheDir.resolve(key + ".json"),
                        StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } catch (IOException atomic) {
                Files.move(temporary, cacheDir.resolve(key + ".json"), StandardCopyOption.REPLACE_EXISTING);
            }
            temporary = null;
        } catch (IOException | RuntimeException failure) {
            log.debug("写转写缓存失败：{}", failure.toString());
        } finally {
            deleteQuietly(temporary);
        }
    }

    private static boolean nonEmpty(Path file) {
        try {
            return Files.isRegularFile(file) && Files.size(file) > 0;
        } catch (IOException unreadable) {
            return false;
        }
    }

    private static void deleteTree(Path root) {
        if (root == null) return;
        try (Stream<Path> paths = Files.walk(root)) {
            paths.sorted(Comparator.reverseOrder()).forEach(SpeechTranscriber::deleteQuietly);
        } catch (IOException | RuntimeException ignored) { }
    }

    private static void deleteQuietly(Path file) {
        if (file == null) return;
        try {
            Files.deleteIfExists(file);
        } catch (IOException ignored) { }
    }

    private static boolean blank(String value) {
        return value == null || value.isBlank();
    }
}
