package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import com.fasterxml.jackson.databind.JsonNode;
import com.fengmotion.server.asset.domain.AudioBeatAnalysis;
import com.fengmotion.server.asset.domain.SpeechTranscript;
import com.fengmotion.server.asset.service.AudioBeatAnalyzer;
import com.fengmotion.server.asset.service.SilenceDetector;
import com.fengmotion.server.asset.service.SpeechTranscriber;
import com.fengmotion.server.asset.service.ThumbnailService;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.upload.service.UploadService;

import lombok.extern.slf4j.Slf4j;

/**
 * 用户上传的附件进入成片：校验引用、读出文件事实、复制进本轮 Agent 实际工作的目录。
 *
 * <p><strong>为什么要复制进工作目录而不是给绝对路径</strong>：渲染与实时预览只认工程
 * {@code public/} 下的静态文件（{@code staticFile()}），上传目录在工程之外，
 * Agent 拿到绝对路径也放不进画面；更重要的是附件必须随源码一起进入指纹与版本快照，
 * 否则旧版本重渲时文件已经不在了。</p>
 *
 * <p><strong>两个落点</strong>：用途是画面 / 音频的放进 {@code public/uploads/}，
 * 随改动写回工程；「仅参考」「仅资料」的放进工作目录的 {@code reference-uploads/}，
 * 这个目录不在源码清单里，Agent 可以读，但不会写回、不会进版本。</p>
 */
@Slf4j
@Component
public class UploadReferences {
    static final int MAX_UPLOADS = 6;
    static final long MAX_BYTES = 64L * 1024 * 1024;
    static final long MAX_TOTAL_BYTES = 256L * 1024 * 1024;
    static final String FILM_DIR = "public/uploads";
    static final String REFERENCE_DIR = "reference-uploads";
    private static final Set<String> PURPOSES = Set.of("visual", "reference", "audio", "information");
    /** 白名单按落盘扩展名（由上传服务从 MIME 推出，不取用户文件名），再核对文件头。不收 SVG：它可以携带脚本。 */
    private static final Map<String, Type> TYPES = Map.ofEntries(
            Map.entry("png", new Type("image", "PNG 图片")),
            Map.entry("jpg", new Type("image", "JPEG 图片")),
            Map.entry("webp", new Type("image", "WebP 图片")),
            Map.entry("gif", new Type("image", "GIF 图片")),
            Map.entry("mp4", new Type("video", "MP4 视频")),
            Map.entry("mov", new Type("video", "MOV 视频")),
            Map.entry("webm", new Type("video", "WebM 视频")),
            Map.entry("mp3", new Type("audio", "MP3 音频")),
            Map.entry("wav", new Type("audio", "WAV 音频")),
            Map.entry("m4a", new Type("audio", "M4A 音频")),
            Map.entry("flac", new Type("audio", "FLAC 无损音频")),
            Map.entry("ogg", new Type("audio", "OGG 音频")),
            Map.entry("aac", new Type("audio", "AAC 音频")),
            /* 用户自带字幕/歌词：不进画面，解析成 public/captions/ 下的 Caption[] JSON + SRT，不跑转写模型 */
            Map.entry("srt", new Type("subtitle", "SRT 字幕")),
            Map.entry("lrc", new Type("subtitle", "LRC 歌词")),
            /* 用户自带文本文档/发布说明：仅作资料放进 reference-uploads/，不进成片 */
            Map.entry("md", new Type("document", "Markdown 文档")),
            Map.entry("txt", new Type("document", "文本文档")));
    static final String SUPPORTED = "PNG/JPEG/WebP/GIF 图片、MP4/MOV/WebM 视频、MP3/WAV/M4A/FLAC/OGG/AAC 音频、SRT/LRC 字幕歌词、MD/TXT 文档";
    private static final long MAX_DOCUMENT_BYTES = 4L * 1024 * 1024;

    private final UploadService uploads;
    private final ThumbnailService probes;
    /** 节拍分析；为 null 时不分析（旧测试构造）。 */
    private final AudioBeatAnalyzer beatAnalyzer;
    /** 本地转写；为 null 时不转写（旧测试构造）。 */
    private final SpeechTranscriber transcriber;
    /** 声学静音检测；为 null 时不检测（旧测试构造）。 */
    private final SilenceDetector silenceDetector;

    public UploadReferences(UploadService uploads, ThumbnailService probes) {
        this(uploads, probes, null, null);
    }

    public UploadReferences(UploadService uploads, ThumbnailService probes, AudioBeatAnalyzer beatAnalyzer) {
        this(uploads, probes, beatAnalyzer, null);
    }

    public UploadReferences(UploadService uploads, ThumbnailService probes, AudioBeatAnalyzer beatAnalyzer,
                            SpeechTranscriber transcriber) {
        this(uploads, probes, beatAnalyzer, transcriber, null);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public UploadReferences(UploadService uploads, ThumbnailService probes, AudioBeatAnalyzer beatAnalyzer,
                            SpeechTranscriber transcriber, SilenceDetector silenceDetector) {
        this.uploads = uploads;
        this.probes = probes;
        this.beatAnalyzer = beatAnalyzer;
        this.transcriber = transcriber;
        this.silenceDetector = silenceDetector;
    }

    record Type(String kind, String label) { }

    /** 已校验、尚未放置的附件。 */
    public record Pending(String fileId, String name, String extension, String kind, String label, String purpose,
                          long sizeBytes, String sha256, Path source, Integer width, Integer height, Long durationMs,
                          AudioBeatAnalysis beats, SpeechTranscript speech, SilenceDetector.Result silences,
                          Map<String, String> mediaTags, List<CaptionFiles.LrcWordLine> wordLines) {
        public Pending {
            mediaTags = mediaTags == null ? Map.of() : Map.copyOf(mediaTags);
            wordLines = wordLines == null ? List.of() : List.copyOf(wordLines);
        }

        public Pending(String fileId, String name, String extension, String kind, String label, String purpose,
                       long sizeBytes, String sha256, Path source, Integer width, Integer height, Long durationMs,
                       AudioBeatAnalysis beats) {
            this(fileId, name, extension, kind, label, purpose, sizeBytes, sha256, source, width, height, durationMs,
                    beats, null, null, Map.of(), List.of());
        }

        public Pending(String fileId, String name, String extension, String kind, String label, String purpose,
                       long sizeBytes, String sha256, Path source, Integer width, Integer height, Long durationMs,
                       AudioBeatAnalysis beats, SpeechTranscript speech) {
            this(fileId, name, extension, kind, label, purpose, sizeBytes, sha256, source, width, height, durationMs,
                    beats, speech, null, Map.of(), List.of());
        }

        public Pending(String fileId, String name, String extension, String kind, String label, String purpose,
                       long sizeBytes, String sha256, Path source, Integer width, Integer height, Long durationMs,
                       AudioBeatAnalysis beats, SpeechTranscript speech, SilenceDetector.Result silences) {
            this(fileId, name, extension, kind, label, purpose, sizeBytes, sha256, source, width, height, durationMs,
                    beats, speech, silences, Map.of(), List.of());
        }

        boolean inFilm() { return "visual".equals(purpose) || "audio".equals(purpose); }
    }

    /** 已放进工作目录的附件；relativePath 相对工作目录，用 / 分隔；captions 为写进 public/captions 的字幕（没有时为 null）。 */
    public record Placed(Pending upload, String relativePath, CaptionFiles.Written captions) {
        public Placed(Pending upload, String relativePath) {
            this(upload, relativePath, null);
        }

        String staticPath() { return relativePath.startsWith("public/") ? relativePath.substring("public/".length()) : null; }
    }

    /** 解析一条 {@code kind=upload} 引用；不合法一律 400，不静默跳过。 */
    public Pending resolve(JsonNode ref) {
        return resolve(ref, false);
    }

    /**
     * 解析一条 {@code kind=upload} 引用。
     * {@code skipAudioSpeech=true} 表示同轮已附带用户字幕/歌词（.srt/.lrc），跳过对音频文件跑冗余口播转写。
     */
    public Pending resolve(JsonNode ref, boolean skipAudioSpeech) {
        String fileId = ref.path("fileId").asText("").trim();
        if (fileId.isBlank()) throw invalid("引用了上传文件但没有给出 fileId：无法确定是哪个文件");
        if (!fileId.matches("[0-9a-fA-F-]{36}")) throw invalid("上传文件标识格式不正确");
        Path source;
        try {
            source = uploads.resolve(fileId);
        } catch (ApiException failure) {
            throw invalid("上传文件不可用：" + failure.getMessage());
        }
        if (!Files.isRegularFile(source, LinkOption.NOFOLLOW_LINKS)) throw invalid("上传文件不存在或已被清理，请重新上传");
        String fileName = source.getFileName().toString();
        int dot = fileName.lastIndexOf('.');
        String extension = dot < 0 ? "" : fileName.substring(dot + 1).toLowerCase(Locale.ROOT);
        Type type = TYPES.get(extension);
        String name = displayName(ref.path("name").asText(ref.path("label").asText("")), fileId);
        if (type == null) throw invalid("「" + name + "」不能放进成片：只支持 " + SUPPORTED);
        long size;
        try {
            size = Files.size(source);
        } catch (IOException unreadable) {
            throw invalid("上传文件「" + name + "」读取失败，请重新上传");
        }
        if (size <= 0) throw invalid("上传文件「" + name + "」是空文件");
        if (size > MAX_BYTES) throw invalid("上传文件「" + name + "」超过 " + (MAX_BYTES >> 20) + "MB 上限");
        if ("subtitle".equals(type.kind())) return resolveSubtitle(fileId, name, extension, type, size, source);
        if ("document".equals(type.kind())) return resolveDocument(fileId, name, extension, type, size, source);
        if (!headerMatches(source, extension)) throw invalid("上传文件「" + name + "」的内容与类型不符，请重新导出后上传");
        String purpose = ref.path("purpose").asText("").trim();
        if (purpose.isEmpty() || "unspecified".equals(purpose)) purpose = "audio".equals(type.kind()) ? "audio" : "visual";
        if (!PURPOSES.contains(purpose)) throw invalid("上传文件的用途只能是 visual / reference / audio / information");
        if ("audio".equals(purpose) && "image".equals(type.kind())) throw invalid("图片「" + name + "」不能用作音频");
        if ("visual".equals(purpose) && "audio".equals(type.kind())) throw invalid("音频「" + name + "」不能用作画面，请改为音频用途");
        Integer width = null, height = null;
        Long durationMs = null;
        Map<String, String> mediaTags = Map.of();
        if ("image".equals(type.kind())) {
            int[] dims = imageSize(source);
            if (dims != null) { width = dims[0]; height = dims[1]; }
        }
        if ((width == null || !"image".equals(type.kind())) && probes != null) {
            var info = probes.probe(source);
            if (info != null) {
                if (width == null && info.width() != null && info.height() != null) { width = info.width(); height = info.height(); }
                if (!"image".equals(type.kind())) {
                    durationMs = info.durationMs();
                    if (info.tags() != null && !info.tags().isEmpty()) mediaTags = info.tags();
                }
            }
        }
        String sha = sha256Unchecked(source);
        /* 模型听不到音乐：音频（任何用途）与画面用途的视频，把节拍从文件本身测出来交给 Agent。
           分析失败只记原因，不影响本次创作。 */
        AudioBeatAnalysis beats = null;
        boolean wantsBeats = "audio".equals(type.kind()) || ("video".equals(type.kind()) && "visual".equals(purpose));
        if (beatAnalyzer != null && wantsBeats) beats = beatAnalyzer.analyze(source, sha);
        /* 模型也听不到人声：进成片的音频与画面视频（口播）转写出逐字时间，做字幕和按句剪辑用。
           仅参考 / 仅资料的不转写（不进成片，省 CPU）；同轮已提供 .srt/.lrc 字幕的音频也跳过口播转写。 */
        SpeechTranscript speech = null;
        boolean wantsSpeech = (("audio".equals(type.kind()) && "audio".equals(purpose) && !skipAudioSpeech)
                || ("video".equals(type.kind()) && "visual".equals(purpose)));
        if (transcriber != null && wantsSpeech) speech = transcriber.transcribe(source, sha);
        /* 声音本身的静音区间：剪口播停顿时以声音为准（转写的逐字时间把停顿并进了前一个字）。同样失败不阻断。 */
        SilenceDetector.Result silences = null;
        if (silenceDetector != null && wantsSpeech) silences = silenceDetector.detect(source, durationMs);
        return new Pending(fileId.toLowerCase(Locale.ROOT), name, extension, type.kind(), type.label(), purpose,
                size, sha, source, width, height, durationMs, beats, speech, silences, mediaTags, List.of());
    }

    /** 用户自带的字幕模型名：资源清单据此说明「时间来自用户字幕/歌词文件」。 */
    static final String USER_SRT_MODEL = "user-srt";
    static final String USER_LRC_MODEL = "user-lrc";

    /**
     * 用户上传的 .srt / .lrc：直接解析成 Caption[]（每条字幕一个 Caption，一条即一句），不跑转写模型。
     * 原文件作资料放进 reference-uploads/（不进成片），解析结果在放置时写进 public/captions/（原生技能同时写根 lyrics.srt）。
     */
    private Pending resolveSubtitle(String fileId, String name, String extension, Type type, long size, Path source) {
        if (size > CaptionFiles.MAX_SRT_BYTES) {
            throw invalid("字幕文件「" + name + "」超过 " + (CaptionFiles.MAX_SRT_BYTES >> 20) + "MB 上限");
        }
        List<SpeechTranscript.Caption> captions;
        List<CaptionFiles.LrcWordLine> wordLines = List.of();
        boolean isLrc = "lrc".equalsIgnoreCase(extension);
        try {
            byte[] raw = Files.readAllBytes(source);
            if (isLrc) {
                var parsed = CaptionFiles.parseLrc(raw);
                captions = parsed.captions();
                wordLines = parsed.wordLines();
            } else {
                captions = CaptionFiles.parseSrt(raw);
            }
        } catch (IOException unreadable) {
            throw invalid("字幕文件「" + name + "」读取失败，请重新上传");
        } catch (IllegalArgumentException malformed) {
            throw invalid("字幕文件「" + name + "」无法解析：" + malformed.getMessage());
        }
        List<SpeechTranscript.Sentence> sentences = new ArrayList<>();
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < captions.size(); i++) {
            SpeechTranscript.Caption c = captions.get(i);
            sentences.add(new SpeechTranscript.Sentence(c.text(), c.startMs(), c.endMs(), i, i));
            if (!text.isEmpty()) text.append(' ');
            text.append(c.text().replace('\n', ' '));
        }
        long end = captions.get(captions.size() - 1).endMs();
        SpeechTranscript speech = new SpeechTranscript(SpeechTranscriber.VERSION, "ok", null,
                isLrc ? USER_LRC_MODEL : USER_SRT_MODEL, null,
                end, null, null, null, text.toString(), captions, sentences, null, null);
        return new Pending(fileId.toLowerCase(Locale.ROOT), name, extension, type.kind(), type.label(), "information",
                size, sha256Unchecked(source), source, null, null, end, null, speech, null, Map.of(), wordLines);
    }

    /** 用户上传的 .md / .txt 资料文档：校验为纯文本后以 information 放进 reference-uploads/。 */
    private Pending resolveDocument(String fileId, String name, String extension, Type type, long size, Path source) {
        if (size > MAX_DOCUMENT_BYTES) {
            throw invalid("文档文件「" + name + "」超过 " + (MAX_DOCUMENT_BYTES >> 20) + "MB 上限");
        }
        try {
            byte[] bytes = Files.readAllBytes(source);
            for (byte b : bytes) {
                if (b == 0) throw invalid("文档文件「" + name + "」包含二进制内容，请导出为纯文本后上传");
            }
        } catch (IOException unreadable) {
            throw invalid("文档文件「" + name + "」读取失败，请重新上传");
        }
        return new Pending(fileId.toLowerCase(Locale.ROOT), name, extension, type.kind(), type.label(), "information",
                size, sha256Unchecked(source), source, null, null, null, null, null);
    }

    /** 数量、总量、重复引用的整体约束。 */
    static void checkLimits(List<Pending> pending) {
        if (pending.size() > MAX_UPLOADS) throw invalid("一次最多带 " + MAX_UPLOADS + " 个上传文件");
        long total = 0;
        Set<String> seen = new HashSet<>();
        for (Pending upload : pending) {
            if (!seen.add(upload.fileId())) throw invalid("同一个上传文件「" + upload.name() + "」被引用了两次");
            total += upload.sizeBytes();
        }
        if (total > MAX_TOTAL_BYTES) throw invalid("上传文件合计超过 " + (MAX_TOTAL_BYTES >> 20) + "MB 上限");
    }

    /**
     * 把附件放进 Agent 本轮的工作目录，并把描述并进资源上下文。
     * 没有附件时原样返回同一个对象，调用方据此判断是否要重新记基线指纹。
     */
    static ResourceContextBuilder.ResourceContext prepare(Path workdir, ResourceContextBuilder.ResourceContext resources) {
        return prepare(workdir, resources, false);
    }

    static ResourceContextBuilder.ResourceContext prepare(Path workdir, ResourceContextBuilder.ResourceContext resources,
                                                          boolean nativePage) {
        if (resources == null || resources.uploads().isEmpty()) return resources;
        try {
            return resources.withPlacedUploads(place(workdir, resources.uploads(), nativePage), nativePage);
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "upload_place_failed",
                    "上传文件没能放进工程：" + failure.getMessage());
        }
    }

    static List<Placed> place(Path workdir, List<Pending> pending) throws IOException {
        return place(workdir, pending, false);
    }

    static List<Placed> place(Path workdir, List<Pending> pending, boolean nativePage) throws IOException {
        Path base = workdir.toAbsolutePath().normalize();
        Map<String, Placed> placed = new LinkedHashMap<>();
        Map<String, Placed> byTargetKey = new LinkedHashMap<>();
        boolean rootLyricsWritten = false;
        for (Pending upload : pending) {
            if (placed.containsKey(upload.fileId())) continue;
            Path dir = ensureDirectory(base, upload.inFilm() ? FILM_DIR : REFERENCE_DIR);
            String name = chooseName(dir, upload);
            Path target = dir.resolve(name).normalize();
            if (!target.getParent().equals(dir) || !target.startsWith(base)) throw new IOException("目标路径越界");
            String relativePath = base.relativize(target).toString().replace('\\', '/');
            String targetKey = relativePath + "\0" + upload.purpose();
            Placed existing = byTargetKey.get(targetKey);
            if (existing != null) {
                placed.put(upload.fileId(), new Placed(upload, relativePath, existing.captions()));
                continue;
            }
            if (!Files.exists(target, LinkOption.NOFOLLOW_LINKS)) {
                Path temporary = Files.createTempFile(dir, ".upload-", ".tmp");
                try {
                    Files.copy(upload.source(), temporary, StandardCopyOption.REPLACE_EXISTING);
                    if (!upload.sha256().equals(sha256(temporary))) throw new IOException("复制后内容校验不一致");
                    Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE);
                } finally {
                    Files.deleteIfExists(temporary);
                }
            }
            writeBeats(base, target, upload);
            writeSilences(base, target, upload);
            var captions = writeCaptions(base, target, upload);
            if (nativePage && !rootLyricsWritten && "subtitle".equals(upload.kind()) && captions != null) {
                try {
                    rootLyricsWritten = CaptionFiles.writeRootLyrics(base, upload.speech(), upload.wordLines());
                } catch (IOException | RuntimeException failure) {
                    log.warn("根目录 lyrics.srt 同步失败：{}", failure.toString());
                }
            }
            Placed entry = new Placed(upload, relativePath, captions);
            byTargetKey.put(targetKey, entry);
            placed.put(upload.fileId(), entry);
        }
        return List.copyOf(placed.values());
    }

    /**
     * 有字幕（转写出人声，或用户自带 SRT）时写 {@code public/captions/<资产名>.json} 与 {@code .srt}。
     * 资产名取放进工程的文件名主干，与 {@code public/uploads/<资产名>.<扩展名>} 一一对应。
     * 用户自带 SRT 本身不进成片，但解析结果要进 public/ 才能被 staticFile 引用、随版本保留。
     * 写失败只记日志：字幕缺了不该让整轮创作失败，资源清单会如实说明。
     *
     * @return 写出的文件；没有字幕或没写成时为 null
     */
    static CaptionFiles.Written writeCaptions(Path base, Path target, Pending upload) {
        SpeechTranscript speech = upload.speech();
        if (speech == null || !speech.hasCaptions()) return null;
        if (!upload.inFilm() && !"subtitle".equals(upload.kind())) return null;
        try {
            return CaptionFiles.write(base, stemOf(target.getFileName().toString()), speech);
        } catch (IOException | RuntimeException failure) {
            log.warn("字幕文件没能写进工程：{}", failure.toString());
            return null;
        }
    }

    /** 放进工程的文件名主干（资产名），与 public/captions、public/analysis 下的文件一一对应。 */
    static String stemOf(String fileName) {
        int dot = fileName.lastIndexOf('.');
        return dot > 0 ? fileName.substring(0, dot) : fileName;
    }

    /**
     * 测到拍点的进成片附件写 {@code public/analysis/<资产名>.beats.json}（完整拍点，见 {@link BeatFiles}）。
     * 写失败只记日志：摘要里仍有前 64 拍，缺了完整文件不该让整轮创作失败。
     */
    static void writeBeats(Path base, Path target, Pending upload) {
        if (!upload.inFilm() || upload.beats() == null || !upload.beats().beatsAvailable()) return;
        try {
            BeatFiles.write(base, stemOf(target.getFileName().toString()), upload.beats());
        } catch (IOException | RuntimeException failure) {
            log.warn("节拍文件没能写进工程：{}", failure.toString());
        }
    }

    /** 进成片且检测成功的附件写 {@code public/analysis/<资产名>.silences.json}（见 {@link SilenceFiles}）；写失败只记日志。 */
    static void writeSilences(Path base, Path target, Pending upload) {
        if (!upload.inFilm() || upload.silences() == null || !upload.silences().ok()) return;
        try {
            SilenceFiles.write(base, stemOf(target.getFileName().toString()), upload.silences());
        } catch (IOException | RuntimeException failure) {
            log.warn("静音文件没能写进工程：{}", failure.toString());
        }
    }

    /** 逐级建目录并拒绝符号链接：工作目录里任何一级被换成链接，复制就可能写到工程之外。 */
    static Path ensureDirectory(Path base, String relative) throws IOException {
        Path current = base;
        for (Path part : Path.of(relative)) {
            current = current.resolve(part);
            if (Files.isSymbolicLink(current)) throw new IOException("目录不能是符号链接：" + relative);
            if (!Files.exists(current, LinkOption.NOFOLLOW_LINKS)) Files.createDirectory(current);
            else if (!Files.isDirectory(current, LinkOption.NOFOLLOW_LINKS)) throw new IOException("路径被同名文件占用：" + relative);
        }
        return current.normalize();
    }

    /**
     * 选文件名：同内容的文件已在目录里就复用它（重放或上一轮已放过），
     * 同名不同内容加 -2、-3 后缀，绝不覆盖工程里已有的文件。
     */
    static String chooseName(Path dir, Pending upload) throws IOException {
        try (var entries = Files.list(dir)) {
            for (Path existing : entries.sorted().toList()) {
                String fileName = existing.getFileName().toString();
                if (fileName.startsWith(".") || !Files.isRegularFile(existing, LinkOption.NOFOLLOW_LINKS)) continue;
                if (Files.size(existing) == upload.sizeBytes() && upload.sha256().equals(sha256(existing))) return fileName;
            }
        }
        String stem = safeStem(upload.name(), upload.fileId());
        for (int i = 1; i < 1000; i++) {
            String candidate = (i == 1 ? stem : stem + "-" + i) + "." + upload.extension();
            if (!Files.exists(dir.resolve(candidate), LinkOption.NOFOLLOW_LINKS)) return candidate;
        }
        throw new IOException("同名文件过多");
    }

    /** 只保留 ASCII 字母数字与 ._-：文件名会写进 staticFile('uploads/…')，非 ASCII 与空格在不同渲染端编码不一致。 */
    static String safeStem(String displayName, String fileId) {
        String name = displayName == null ? "" : displayName;
        int dot = name.lastIndexOf('.');
        if (dot > 0) name = name.substring(0, dot);
        name = Normalizer.normalize(name, Normalizer.Form.NFKC).replaceAll("[^A-Za-z0-9._-]+", "-")
                .replaceAll("-{2,}", "-").replaceAll("^[-._]+|[-._]+$", "");
        if (name.length() > 40) name = name.substring(0, 40).replaceAll("[-._]+$", "");
        return name.isEmpty() ? "upload-" + fileId.substring(0, 8) : name;
    }

    /** 给 Agent 读的一段描述：文件在哪、是什么、怎么用、必须怎样用。 */
    static String describe(Placed placed) {
        return describe(placed, false);
    }

    /**
     * 给 Agent 读的上传文件描述。
     * {@code nativePage=true} 时属于原生网页技能工作流，不注入 Remotion 的 {@code staticFile()/OffthreadVideo} 强指令，
     * 避免把参考视频或原曲误导成 Remotion 组件写法。
     */
    static String describe(Placed placed, boolean nativePage) {
        Pending upload = placed.upload();
        StringBuilder facts = new StringBuilder(upload.label());
        if (upload.width() != null && upload.height() != null) facts.append("，").append(upload.width()).append('×').append(upload.height());
        if (upload.durationMs() != null) facts.append("，时长 ").append(String.format(Locale.ROOT, "%.1f", upload.durationMs() / 1000.0)).append(" 秒");
        facts.append("，").append(humanSize(upload.sizeBytes()));
        StringBuilder sb = new StringBuilder();
        sb.append("- 用户上传的「").append(upload.name()).append("」：").append(switch (upload.purpose()) {
            case "visual" -> "用作画面素材（必须真的出现在成片画面里）";
            case "audio" -> "用作音频（配乐或声音，必须进入成片）";
            case "information" -> "仅作为资料阅读，不要出现在画面里";
            default -> "仅参考其风格/构图，不要直接放进成片";
        }).append('\n');
        if (upload.mediaTags() != null && !upload.mediaTags().isEmpty()) {
            List<String> tagParts = new ArrayList<>();
            if (upload.mediaTags().containsKey("title")) tagParts.add("曲名「" + upload.mediaTags().get("title") + "」");
            if (upload.mediaTags().containsKey("artist")) tagParts.add("艺人「" + upload.mediaTags().get("artist") + "」");
            if (upload.mediaTags().containsKey("album")) tagParts.add("专辑「" + upload.mediaTags().get("album") + "」");
            if (!tagParts.isEmpty()) {
                sb.append("  媒体标签：").append(String.join(" · ", tagParts)).append('\n');
            }
        }
        String staticPath = placed.staticPath();
        if (staticPath != null) {
            sb.append("  工程内文件：").append(placed.relativePath()).append("（").append(facts).append("），已放好，不要移动、改名或另存副本\n");
            if (nativePage) {
                sb.append("  用法：本技能为原生网页/脚本工作流，直接按当前技能规范读取 `").append(placed.relativePath())
                  .append("`（无需套用 Remotion 写法）\n");
            } else {
                String component = "audio".equals(upload.purpose()) ? "Audio" : "image".equals(upload.kind()) ? "Img" : "OffthreadVideo";
                sb.append("  代码用法：import { ").append(component).append(", staticFile } from 'remotion'; ")
                  .append('<').append(component).append(" src={staticFile('").append(staticPath).append("')} />\n");
                if ("visual".equals(upload.purpose())) {
                    sb.append("  要求：画面里出现的必须是这个文件本身；不要用代码、SVG、文字或占位图重画/仿制它，")
                      .append("需要做动画就对这个元素做位移、缩放、透明度等变换");
                    if ("image".equals(upload.kind())) sb.append("；保持原始宽高比，不要拉伸变形");
                    sb.append('\n');
                }
            }
        } else {
            sb.append("  只读文件：").append(placed.relativePath()).append("（").append(facts)
              .append("）。它作为参考/资料保存，不直接进入成片画面；可由技能脚本直接读取分析\n");
        }
        if (nativePage) {
            /* 原生网页技能（如 music-mv）自带听歌 / 分析脚本（analyze_song.py 等），平台不替它分析，也不要求「以平台为准」：
               只交代事实——文件在哪、歌词时间轴在哪；后端测的节拍只作为可选参考文件留在磁盘上（对齐 T3 Code 不做预处理）。
               实测：写「卡点以此为准」会让模型用后端的 5 段响度粗分覆盖技能自己按音色和和声分出的十几段结构。 */
            describeNativeFacts(sb, placed);
            return sb.toString().stripTrailing();
        }
        String beats = BeatBrief.describe(upload.beats(), "audio".equals(upload.kind()), nativePage);
        if (!beats.isEmpty()) {
            sb.append(beats).append('\n');
            if (staticPath != null && upload.inFilm() && upload.beats().beatsAvailable()) {
                String file = BeatFiles.relativePath(stemOf(Path.of(placed.relativePath()).getFileName().toString()));
                sb.append("  完整节拍数据（全部拍点、重拍、段落，毫秒）：").append(file);
                if (!nativePage) {
                    sb.append("；代码里用 fetch(staticFile('").append(file.substring("public/".length()))
                      .append("')) 读取，或用动效组件包（film.config.json 写 \"kit\": \"v2\"）的 useBeatAnalysis('")
                      .append(file.substring("public/".length())).append("') 读取，切点用 cutsOnBeats / BeatCut");
                }
                sb.append('\n');
            }
        }
        String speech = SpeechBrief.describe(upload.speech(), placed.captions(), upload.kind(), nativePage, !upload.inFilm());
        if (!speech.isEmpty()) sb.append(speech).append('\n');
        String stem = stemOf(Path.of(placed.relativePath()).getFileName().toString());
        if (placed.captions() != null && placed.captions().jsonPath() != null && placed.captions().jsonPath().startsWith("public/")) {
            if (nativePage) {
                sb.append("  已解析字幕文件：").append(placed.captions().jsonPath())
                  .append(placed.captions().srtPath() != null ? " / " + placed.captions().srtPath() : "");
                if ("subtitle".equals(upload.kind())) {
                    sb.append("（同时已在项目根目录同步好标准 `lyrics.srt`")
                      .append(upload.wordLines() != null && !upload.wordLines().isEmpty() ? " 与逐字时间 `lyrics-words.json`" : "")
                      .append("，原生技能脚本可直接读取，无需再用 Whisper 转写）");
                }
                sb.append('\n');
            } else if (upload.inFilm()) {
                sb.append("  动效组件包 kit v2：useCaptions('").append(placed.captions().jsonPath().substring("public/".length()))
                  .append("') 读字幕（毫秒，已校验），<TikTokCaptions captions={…} /> 逐字高亮显示，不要自己换算时间\n");
            } else {
                sb.append("  已解析字幕文件：").append(placed.captions().jsonPath())
                  .append(placed.captions().srtPath() != null ? " / " + placed.captions().srtPath() : "").append('\n');
            }
        }
        if (staticPath != null && upload.inFilm() && upload.silences() != null && upload.silences().ok()) {
            String file = SilenceFiles.relativePath(stem);
            sb.append("  声学静音区间（毫秒，").append(upload.silences().silences().size()).append(" 段）：").append(file);
            if (!nativePage) {
                sb.append("；剪口播停顿用 useSilences('").append(file.substring("public/".length()))
                  .append("') 读取后交给 buildTalkingCut(captions, {silences})，冲突时以声音为准");
            }
            sb.append('\n');
        }
        return sb.toString().stripTrailing();
    }

    /** 原生技能的上传说明：只有平台事实，不替技能做分析、不贴拍点与歌词全文。 */
    private static void describeNativeFacts(StringBuilder sb, Placed placed) {
        Pending upload = placed.upload();
        String stem = stemOf(Path.of(placed.relativePath()).getFileName().toString());
        if ("subtitle".equals(upload.kind()) && upload.speech() != null && upload.speech().hasCaptions()) {
            int count = upload.speech().captions().size();
            String kind = USER_LRC_MODEL.equals(upload.speech().model()) ? "LRC" : "SRT";
            sb.append("  用户提供的歌词时间轴（").append(kind).append("，").append(count).append(" 句，时间与文字以它为准，不要改动、不要另行转写）；")
              .append("已同步为项目根目录 `lyrics.srt`");
            if (!upload.wordLines().isEmpty()) sb.append(" 与逐字时间 `lyrics-words.json`");
            sb.append("\n");
            return;
        }
        if (upload.speech() != null && upload.speech().hasCaptions() && placed.captions() != null && placed.captions().srtPath() != null) {
            sb.append("  平台转写出的人声字幕（仅供参考，可能有误）：").append(placed.captions().srtPath()).append('\n');
        }
        if (upload.beats() != null && upload.beats().beatsAvailable() && upload.inFilm()) {
            sb.append("  平台另测了一份节拍数据，仅作可选参考：").append(BeatFiles.relativePath(stem))
              .append("（毫秒；技能自带分析工具时以技能的分析为准）\n");
        }
    }

    static ResourceContextBuilder.ResolvedResource resolved(Placed placed) {
        Pending upload = placed.upload();
        return new ResourceContextBuilder.ResolvedResource("upload", upload.fileId(), upload.name(), upload.purpose(),
                placed.relativePath(), null, null, null, null, null, null, BeatBrief.summary(upload.beats()),
                SpeechBrief.summary(upload.speech(), placed.captions()));
    }

    private static String humanSize(long bytes) {
        if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024.0)) + " KB";
        return String.format(Locale.ROOT, "%.1f MB", bytes / 1024.0 / 1024.0);
    }

    private static int[] imageSize(Path file) {
        try (var input = javax.imageio.ImageIO.createImageInputStream(file.toFile())) {
            if (input == null) return null;
            var readers = javax.imageio.ImageIO.getImageReaders(input);
            if (!readers.hasNext()) return null;
            var reader = readers.next();
            try {
                reader.setInput(input, true, true);
                return new int[] { reader.getWidth(0), reader.getHeight(0) };
            } finally {
                reader.dispose();
            }
        } catch (IOException | RuntimeException unreadable) {
            return null;
        }
    }

    /** 文件头核对：扩展名来自上传时声明的 MIME，仍可能与真实内容不符。 */
    static boolean headerMatches(Path file, String extension) {
        byte[] head = new byte[16];
        int read;
        try (InputStream in = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
            read = in.readNBytes(head, 0, head.length);
        } catch (IOException unreadable) {
            return false;
        }
        if (read < 4) return false;
        String box = read >= 8 ? ascii(head, 4, 8) : "";
        return switch (extension) {
            case "png" -> (head[0] & 255) == 0x89 && ascii(head, 1, 4).equals("PNG");
            case "jpg" -> (head[0] & 255) == 0xFF && (head[1] & 255) == 0xD8 && (head[2] & 255) == 0xFF;
            case "gif" -> ascii(head, 0, 4).equals("GIF8");
            case "webp" -> read >= 12 && ascii(head, 0, 4).equals("RIFF") && ascii(head, 8, 12).equals("WEBP");
            case "wav" -> read >= 12 && ascii(head, 0, 4).equals("RIFF") && ascii(head, 8, 12).equals("WAVE");
            case "mp4", "m4a" -> box.equals("ftyp");
            case "mov" -> List.of("ftyp", "moov", "mdat", "wide", "free", "skip", "pnot").contains(box);
            case "webm" -> (head[0] & 255) == 0x1A && (head[1] & 255) == 0x45 && (head[2] & 255) == 0xDF && (head[3] & 255) == 0xA3;
            case "mp3" -> ascii(head, 0, 3).equals("ID3") || ((head[0] & 255) == 0xFF && (head[1] & 0xE0) == 0xE0);
            case "flac" -> ascii(head, 0, 4).equals("fLaC");
            case "ogg" -> ascii(head, 0, 4).equals("OggS");
            case "aac" -> ((head[0] & 255) == 0xFF && (head[1] & 0xF6) == 0xF0) || ascii(head, 0, 4).equals("ADIF") || box.equals("ftyp");
            default -> false;
        };
    }

    private static String ascii(byte[] bytes, int from, int to) {
        StringBuilder sb = new StringBuilder();
        for (int i = from; i < to; i++) sb.append((char) (bytes[i] & 255));
        return sb.toString();
    }

    static String sha256(Path file) throws IOException {
        try (InputStream in = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[65536];
            int count;
            while ((count = in.read(buffer)) != -1) digest.update(buffer, 0, count);
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static String sha256Unchecked(Path file) {
        try { return sha256(file); } catch (IOException failure) { throw invalid("上传文件读取失败，请重新上传"); }
    }

    private static String displayName(String raw, String fileId) {
        String name = raw == null ? "" : raw.replace('\\', '/');
        name = name.substring(name.lastIndexOf('/') + 1).replace("\u0000", "").strip();
        if (name.isEmpty()) return "upload-" + fileId.substring(0, Math.min(8, fileId.length()));
        return name.length() > 120 ? name.substring(0, 120) : name;
    }

    static ApiException invalid(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, "reference_invalid", message);
    }

    /**
     * 对话流（/stream）的附件：消息已落库，这里不能再 400，放不进的如实写进说明。
     * {@code askOnly} 时一律按「仅参考」放进不写回的 reference-uploads/，供 Agent 只读查看。
     *
     * @return 追加到本轮指令后的说明；没有可放置的附件时为空串
     */
    public String placeChatAttachments(Path workdir, JsonNode attachments, boolean askOnly) {
        if (workdir == null || attachments == null || !attachments.isArray() || attachments.isEmpty()) return "";
        List<Pending> pending = new ArrayList<>();
        List<String> problems = new ArrayList<>();
        for (JsonNode item : attachments) {
            if (!item.hasNonNull("fileId")) continue;
            var ref = com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode();
            ref.put("fileId", item.path("fileId").asText());
            ref.put("name", item.path("name").asText(""));
            String purpose = askOnly ? "reference" : item.path("purpose").asText("");
            if (!purpose.isBlank()) ref.put("purpose", purpose);
            try {
                pending.add(resolve(ref));
            } catch (ApiException rejected) {
                problems.add("- 附件「" + displayName(item.path("name").asText(""), item.path("fileId").asText("upload"))
                        + "」没有放进工程：" + rejected.getMessage());
            }
        }
        if (pending.size() > MAX_UPLOADS) {
            problems.add("- 本条消息附件超过 " + MAX_UPLOADS + " 个，只放入了前 " + MAX_UPLOADS + " 个");
            pending = new ArrayList<>(pending.subList(0, MAX_UPLOADS));
        }
        List<String> lines = new ArrayList<>();
        try {
            for (Placed placed : place(workdir, pending)) lines.add(describe(placed));
        } catch (IOException failure) {
            log.warn("对话附件放置失败：{}", failure.getMessage());
            problems.add("- 附件没能放进当前工作目录：" + failure.getMessage());
        }
        if (lines.isEmpty() && problems.isEmpty()) return "";
        StringBuilder sb = new StringBuilder("\n\n用户随这条消息上传的文件（已由系统放进当前工作目录，用途已写明，不要自行更改用途）：\n");
        if (!lines.isEmpty()) sb.append(String.join("\n", lines)).append('\n');
        if (askOnly) sb.append("本轮只提问：这些文件只供查看，不要写进工程。\n");
        if (!problems.isEmpty()) sb.append("以下附件无法使用，回复里如实告诉用户：\n").append(String.join("\n", problems)).append('\n');
        return sb.toString();
    }

    static List<Pending> copyOf(List<Pending> pending) { return List.copyOf(new ArrayList<>(pending)); }
}
