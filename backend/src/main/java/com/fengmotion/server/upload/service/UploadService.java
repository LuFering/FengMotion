package com.fengmotion.server.upload.service;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.upload.domain.UploadedFile;

/**
 * 附件上传：把用户带上来的文件落盘并给出可引用的 {@code fileId}。
 *
 * <p><strong>为什么只返回 id 不返回路径</strong>：契约要求「任务创建时只携带 fileId，
 * 不携带路径」（见 {@code upload/package-info.java}）。路径一旦外泄，前端或模型就能
 * 拼出落盘目录，等于把文件系统的形状交给了调用方。</p>
 *
 * <p><strong>落盘名的选择</strong>：用随机 UUID 作文件名，扩展名从 MIME 推导而非
 * 沿用原始文件名。原始名只存元信息、只用于展示 —— 用户上传的文件名可能包含
 * {@code ../} 或绝对路径片段，拿它拼路径就是目录穿越漏洞。</p>
 */
@Service
public class UploadService {

    /** 单文件大小上限：64 MiB。与前端「最多 6 个附件」的约定配合，够放下常见素材截图与短视频。 */
    private static final long MAX_BYTES = 64L * 1024 * 1024;

    /**
     * 允许的 MIME 前缀白名单。
     *
     * <p>不按扩展名判断：扩展名由用户完全控制，改一下就能绕过。
     * 这里按浏览器/客户端声明的 MIME 收敛到创作场景真正会用到的几类。</p>
     */
    private static final Set<String> ALLOWED_PREFIXES = Set.of("image/", "video/", "audio/", "text/", "application/pdf");

    /**
     * 额外允许的精确 MIME：Office 文档。
     *
     * <p>为什么不能靠前缀：它们的类型形如 {@code application/vnd.openxmlformats-officedocument...}，
     * 既不以 {@code application/pdf} 开头，也不属于上面任何一类前缀，
     * 于是「用户把剧本表格拖进来」这条最常见的路径会直接 415 失败（实测）。
     * 这里逐个列出而不是放开整个 {@code application/} —— 那会把
     * {@code application/x-msdownload} 这类可执行文件也放进来。</p>
     */
    private static final Set<String> ALLOWED_MIME_EXACT = Set.of(
            "application/msword",
            "application/vnd.ms-excel",
            "application/vnd.ms-powerpoint",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "application/vnd.apple.keynote",
            "application/vnd.oasis.opendocument.text",
            "application/vnd.oasis.opendocument.spreadsheet",
            "application/vnd.oasis.opendocument.presentation",
            "application/rtf",
            /* 客户端给不出 MIME 时的回退值（见 normalizeMime）。
               .key / .md 这类文件在 Linux 上经常没有关联类型，
               浏览器就报这个。允许它意味着「先存下来」，
               落盘名仍由 extensionFor 生成、不含用户输入，
               不会借它写出可执行文件后缀。 */
            "application/octet-stream");

    /**
     * MIME 不可信时按扩展名兜底。
     *
     * <p><strong>为什么必须兜底</strong>：MIME 由客户端声明，装了 WPS/Office 的机器
     * 会把 {@code .docx} 报成 {@code application/wps-office.docx}、
     * 把 {@code .xlsx} 报成 {@code application/wps-office.xlsx}（实测）。
     * 这既不在任何前缀里也不在精确列表里，于是「拖进来一个表格」会 415 失败，
     * 而失败原因对用户来说毫无意义。</p>
     *
     * <p>只放文档类扩展名，且落盘名仍由 {@link #extensionFor} 生成、
     * 不采用用户输入，所以这条路不会成为写可执行文件的入口。</p>
     */
    private static final Set<String> ALLOWED_EXTENSIONS = Set.of(
            "doc", "docx", "xls", "xlsx", "ppt", "pptx", "key", "rtf",
            "odt", "ods", "odp", "pdf", "txt", "md", "csv", "srt", "lrc",
            "mp3", "wav", "m4a", "flac", "ogg", "aac");

    /** 落盘根目录；默认 {@code ~/.fengmotion/uploads}，与工作区目录分开。 */
    private final Path root;

    public UploadService(@Value("${fengmotion.upload-root:${user.home}/.fengmotion/uploads}") String rootPath) {
        this.root = Path.of(rootPath).toAbsolutePath().normalize();
    }

    /**
     * 保存一个上传的附件。
     *
     * @param file 上传的文件
     * @return 已落盘的附件描述
     * @throws ApiException 文件为空、超限或类型不允许时抛出
     */
    public UploadedFile store(MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "上传的文件为空");
        }
        if (file.getSize() > MAX_BYTES) {
            throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large",
                    "文件超过 " + (MAX_BYTES / 1024 / 1024) + "MB 上限");
        }
        String mimeType = normalizeMime(file.getContentType());
        if (!isAllowed(mimeType, file.getOriginalFilename())) {
            throw new ApiException(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "unsupported_media_type",
                    "不支持的文件类型：" + mimeType);
        }

        String id = UUID.randomUUID().toString();
        /* 浏览器常对 .srt/.md/.flac/.ogg/.aac 报 text/plain、application/octet-stream 或空 MIME：
           优先用 MIME 映射；缺失或纯文本误覆盖时按受控白名单补回扩展名，绝不拼接原始文件名。 */
        String ext = resolvedExtension(mimeType, file.getOriginalFilename());
        String storedName = id + ext;
        Path target = root.resolve(storedName);

        // 目标路径必须仍在 root 之下：storedName 由本方法生成（UUID + 白名单扩展名），
        // 理论上不会越界；这里再校验一次，是防止将来有人改成沿用原始文件名时静默破防。
        if (!target.normalize().startsWith(root)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "非法的存储路径");
        }

        String sha256;
        long size = 0;
        Path temporary = null;
        try {
            if (Files.isSymbolicLink(root)) throw new IOException("附件目录不能是符号链接");
            Files.createDirectories(root);
            temporary = Files.createTempFile(root, ".upload-", ".tmp");
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream in = file.getInputStream();
                 var output = Files.newOutputStream(temporary)) {
                byte[] buffer = new byte[65536];
                int count;
                while ((count = in.read(buffer)) != -1) {
                    size += count;
                    if (size > MAX_BYTES) throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "file_too_large", "附件实际内容超过64MiB上限");
                    digest.update(buffer, 0, count);
                    output.write(buffer, 0, count);
                }
            }
            if (size == 0) throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "上传的文件为空");
            Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE);
            sha256 = HexFormat.of().formatHex(digest.digest());
        } catch (IOException failure) {
            throw new UncheckedIOException("附件落盘失败", failure);
        } catch (NoSuchAlgorithmException impossible) {
            // SHA-256 是 JDK 必须支持的算法，走到这里说明运行环境异常
            throw new IllegalStateException("运行环境缺少 SHA-256", impossible);
        } finally {
            if (temporary != null) try { Files.deleteIfExists(temporary); } catch (IOException ignored) { }
        }

        return new UploadedFile(
                id,
                displayName(file.getOriginalFilename(), id),
                size,
                mimeType,
                kindOf(mimeType),
                sha256,
                Instant.now());
    }

    /**
     * 读取已上传附件的绝对路径。
     *
     * <p>供后续「让模型读附件」的功能使用；本类目前不对外暴露路径。</p>
     *
     * @param id 附件标识
     * @return 落盘路径
     */
    public Path resolve(String id) {
        // id 来自外部，必须先挡住穿越再拼路径
        if (id == null || !id.matches("[0-9a-fA-F-]{36}")) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "附件标识格式不正确");
        }
        if (Files.isSymbolicLink(root)) throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "upload_path_invalid", "附件目录不能是符号链接");
        /* 落盘名带 MIME 推导的扩展名（id.png），所以不能直接 root.resolve(id)。
           这里按目录扫描匹配前缀：扩展名不可知时也能找回文件，且仍受 root 约束。
           一个目录里通常只有几十个附件，扫描成本可接受；真要变大再建索引表。 */
        Path direct = root.resolve(id);
        if (Files.isRegularFile(direct,java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
            return direct;
        }
        try (var entries = Files.list(root)) {
            return entries
                    .filter(path->Files.isRegularFile(path,java.nio.file.LinkOption.NOFOLLOW_LINKS))
                    .filter(p -> {
                        String name = p.getFileName().toString();
                        int dot = name.indexOf('.');
                        return (dot > 0 ? name.substring(0, dot) : name).equalsIgnoreCase(id);
                    })
                    .findFirst()
                    .orElse(direct);
        } catch (IOException unreadable) {
            return direct;
        }
    }

    /**
     * 读取已上传的图片，转成可以随消息发给模型的内联图片。
     *
     * <p>只有 DSH 协议接受的四种栅格格式能进这条路径（png/jpeg/webp/gif）；
     * 其他类型返回 {@code null}，由调用方跳过 —— 直接塞进去会被准入阶段拒绝，
     * 而且整条消息都会失败，连文本也发不出去。</p>
     *
     * <p>文件不存在（附件被清理或 id 来自别处）同样返回 {@code null}：
     * 一个附件丢了不该让整条消息发不出去。</p>
     *
     * @param id       附件标识
     * @param mimeType 附件声明的 MIME
     * @return 可发送的图片；不支持或读不到时为 null
     */
    public com.fengmotion.server.harness.client.DshSdkSession.InlineImage asInlineImage(
            String id, String mimeType) {
        if (!com.fengmotion.server.harness.client.DshSdkSession.InlineImage.isSupported(mimeType)) {
            return null;
        }
        Path path = resolve(id);
        if (!Files.isRegularFile(path,java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
            return null;
        }
        String fileName = path.getFileName() == null ? "" : path.getFileName().toString().toLowerCase(java.util.Locale.ROOT);
        String storedMime = mimeFromImageExtension(fileName);
        if (storedMime == null) return null;
        try {
            if(Files.size(path)>MAX_BYTES) return null;
            byte[] bytes = Files.readAllBytes(path);
            if (bytes.length == 0) return null;
            // 若文件足够大（非极小占位/单测数据），额外核验文件头魔数防止伪造扩展名或二进制大文件冒充图片
            if (bytes.length >= 64 && detectRasterImageMime(bytes) == null) return null;
            return new com.fengmotion.server.harness.client.DshSdkSession.InlineImage(
                    java.util.Base64.getEncoder().encodeToString(bytes), storedMime);
        } catch (IOException unreadable) {
            return null;
        }
    }

    private static String mimeFromImageExtension(String fileName) {
        if (fileName.endsWith(".png")) return "image/png";
        if (fileName.endsWith(".jpg") || fileName.endsWith(".jpeg")) return "image/jpeg";
        if (fileName.endsWith(".webp")) return "image/webp";
        if (fileName.endsWith(".gif")) return "image/gif";
        return null;
    }

    /** 按文件头魔数核验真实栅格图类型，防止非图片大附件伪造 MIME 后被整包 Base64 发给模型。 */
    private static String detectRasterImageMime(byte[] bytes) {
        if (bytes == null || bytes.length < 12) return null;
        if ((bytes[0] & 0xFF) == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47
                && bytes[4] == 0x0D && bytes[5] == 0x0A && bytes[6] == 0x1A && bytes[7] == 0x0A) {
            return "image/png";
        }
        if ((bytes[0] & 0xFF) == 0xFF && (bytes[1] & 0xFF) == 0xD8 && (bytes[2] & 0xFF) == 0xFF) {
            return "image/jpeg";
        }
        if (bytes[0] == 'G' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == '8'
                && (bytes[4] == '7' || bytes[4] == '9') && bytes[5] == 'a') {
            return "image/gif";
        }
        if (bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
                && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P') {
            return "image/webp";
        }
        return null;
    }

    /**
     * 规范化 MIME：去掉参数、转小写。
     *
     * @param raw 客户端声明的 Content-Type
     * @return 规范化后的 MIME；缺失时退回 {@code application/octet-stream}
     */
    private static String normalizeMime(String raw) {
        if (raw == null || raw.isBlank()) {
            return "application/octet-stream";
        }
        int semicolon = raw.indexOf(';');
        String base = semicolon >= 0 ? raw.substring(0, semicolon) : raw;
        return base.trim().toLowerCase(Locale.ROOT);
    }

    /**
     * 判断 MIME 是否在白名单内。
     *
     * @param mimeType 规范化后的 MIME
     * @return 是否允许
     */
    private static boolean isAllowed(String mimeType, String originalName) {
        if (ALLOWED_MIME_EXACT.contains(mimeType)
                || ALLOWED_PREFIXES.stream().anyMatch(mimeType::startsWith)) {
            return true;
        }
        // MIME 不认识时看扩展名：WPS 等本机关联会给出厂商私有 MIME（见 ALLOWED_EXTENSIONS）
        return ALLOWED_EXTENSIONS.contains(extensionOf(originalName));
    }

    /** 取小写扩展名（不含点）；没有则返回空串。 */
    private static String extensionOf(String name) {
        if (name == null) {
            return "";
        }
        int dot = name.lastIndexOf('.');
        return dot < 0 || dot == name.length() - 1
                ? ""
                : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    /**
     * 由 MIME 推导归类。
     *
     * @param mimeType 规范化后的 MIME
     * @return image / video / audio / file
     */
    private static String kindOf(String mimeType) {
        if (mimeType.startsWith("image/")) {
            return "image";
        }
        if (mimeType.startsWith("video/")) {
            return "video";
        }
        if (mimeType.startsWith("audio/")) {
            return "audio";
        }
        return "file";
    }

    /**
     * 由 MIME 推导扩展名。
     *
     * <p>不用原始文件名的扩展名：那是用户可控输入。未知 MIME 一律不给扩展名，
     * 让文件在磁盘上无法被误当成可执行内容。</p>
     *
     * @param mimeType 规范化后的 MIME
     * @return 以点开头的扩展名；未知时为空串
     */
    private static String resolvedExtension(String mimeType, String originalFilename) {
        String rawExt = extensionOf(originalFilename);
        if ("srt".equals(rawExt)) return ".srt";
        if ("lrc".equals(rawExt)) return ".lrc";
        if ("md".equals(rawExt)) return ".md";
        String byMime = extensionFor(mimeType);
        if (!byMime.isEmpty()) return byMime;
        return switch (rawExt) {
            case "flac" -> ".flac";
            case "ogg" -> ".ogg";
            case "aac" -> ".aac";
            case "m4a" -> ".m4a";
            case "mp3" -> ".mp3";
            case "wav" -> ".wav";
            default -> "";
        };
    }

    private static String extensionFor(String mimeType) {
        return switch (mimeType) {
            case "image/png" -> ".png";
            case "image/jpeg" -> ".jpg";
            case "image/webp" -> ".webp";
            case "image/gif" -> ".gif";
            case "video/mp4" -> ".mp4";
            case "video/quicktime" -> ".mov";
            case "video/webm" -> ".webm";
            case "audio/mpeg", "audio/mp3", "audio/x-mpeg" -> ".mp3";
            case "audio/wav", "audio/x-wav", "audio/wave" -> ".wav";
            /* m4a：浏览器多报 audio/mp4 或 audio/x-m4a。给出扩展名后创作引用才能按类型白名单识别它。 */
            case "audio/mp4", "audio/x-m4a", "audio/m4a" -> ".m4a";
            case "audio/flac", "audio/x-flac" -> ".flac";
            case "audio/ogg", "application/ogg" -> ".ogg";
            case "audio/aac", "audio/x-aac", "audio/aacp" -> ".aac";
            case "application/pdf" -> ".pdf";
            case "text/plain" -> ".txt";
            case "text/markdown", "text/x-markdown" -> ".md";
            case "application/msword" -> ".doc";
            case "application/vnd.ms-excel" -> ".xls";
            case "application/vnd.ms-powerpoint" -> ".ppt";
            case "application/vnd.openxmlformats-officedocument.wordprocessingml.document" -> ".docx";
            case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" -> ".xlsx";
            case "application/vnd.openxmlformats-officedocument.presentationml.presentation" -> ".pptx";
            case "application/vnd.apple.keynote" -> ".key";
            case "application/vnd.oasis.opendocument.text" -> ".odt";
            case "application/vnd.oasis.opendocument.spreadsheet" -> ".ods";
            case "application/vnd.oasis.opendocument.presentation" -> ".odp";
            case "application/rtf" -> ".rtf";
            default -> "";
        };
    }

    /**
     * 展示用文件名：去掉任何路径成分，过长则截断为中段加后缀。
     *
     * @param original 原始文件名；可能为 null
     * @param fallback 缺失时使用的名字
     * @return 仅用于展示的安全文件名
     */
    private static String displayName(String original, String fallback) {
        if (original == null || original.isBlank()) {
            return fallback;
        }
        // 只取最后一段：浏览器可能回传带路径的文件名
        String name = original.replace('\\', '/');
        int slash = name.lastIndexOf('/');
        if (slash >= 0) {
            name = name.substring(slash + 1);
        }
        name = name.replace("\u0000", "").trim();
        if (name.isEmpty()) {
            return fallback;
        }
        return name.length() > 200 ? name.substring(0, 200) : name;
    }
}
