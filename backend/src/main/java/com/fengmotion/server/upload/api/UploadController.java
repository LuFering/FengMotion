package com.fengmotion.server.upload.api;

import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Locale;
import java.util.Map;

import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.upload.domain.UploadedFile;
import com.fengmotion.server.upload.service.UploadService;

import lombok.RequiredArgsConstructor;

/**
 * 附件上传端点。
 *
 * <p>契约（{@code upload/package-info.java}）：{@code POST /api/uploads}，multipart，
 * 返回 {@code { fileId, name, size, kind }}。响应里**不含**落盘路径与绝对目录，
 * 调用方只拿 {@code fileId} 去引用。</p>
 */
@RestController
@RequestMapping("/api/uploads")
@RequiredArgsConstructor
public class UploadController {

    private final UploadService uploads;

    /**
     * 上传一个附件。
     *
     * @param file multipart 字段 {@code file}
     * @return 201 与附件描述
     */
    @PostMapping
    public ResponseEntity<UploadResponse> upload(@RequestParam("file") MultipartFile file) {
        UploadedFile stored = uploads.store(file);
        return ResponseEntity.status(HttpStatus.CREATED).body(UploadResponse.from(stored));
    }

    /**
     * 能按 id 读回的类型：只有四种栅格图片，给历史消息里的图片附件显示缩略图用。
     *
     * <p>按落盘扩展名映射（与 {@code UploadService.extensionFor} 一一对应），
     * 不用 {@code MediaTypeFactory}：它依赖 Spring 自带的 mime.types，是否收录 webp 随版本变。</p>
     */
    private static final Map<String, MediaType> READABLE_IMAGES = Map.of(
            ".png", MediaType.IMAGE_PNG,
            ".jpg", MediaType.IMAGE_JPEG,
            ".webp", MediaType.parseMediaType("image/webp"),
            ".gif", MediaType.IMAGE_GIF);

    /**
     * 读回一张已上传的图片。
     *
     * <p>历史消息里的图片附件只有 {@code fileId}，没有地址，只能画成文件卡片。
     * 路径走 {@link UploadService#resolve}（校验 id 格式、限定在附件目录内、不跟随软链）；
     * 不是图片或文件不在时一律 404，不说明原因，也不暴露路径。</p>
     *
     * @param fileId 附件标识
     * @return 图片内容
     */
    @GetMapping("/{fileId}")
    public ResponseEntity<Resource> read(@PathVariable String fileId) {
        Path file = uploads.resolve(fileId);
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "附件不存在");
        }
        String name = file.getFileName().toString().toLowerCase(Locale.ROOT);
        int dot = name.lastIndexOf('.');
        MediaType type = dot > 0 ? READABLE_IMAGES.get(name.substring(dot)) : null;
        if (type == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "附件不存在");
        }
        return ResponseEntity.ok()
                .contentType(type)
                /* 附件按 id 落盘后不再改写，可以长缓存 */
                .cacheControl(CacheControl.maxAge(Duration.ofDays(30)).cachePrivate())
                .header("X-Content-Type-Options", "nosniff")
                .body(new FileSystemResource(file));
    }

    /**
     * 上传结果。
     *
     * <p>只暴露契约要求的四个字段：{@code fileId} / {@code name} / {@code size} / {@code kind}。
     * {@code mimeType} 与 {@code sha256} 给前端做类型判断与去重；不含路径。</p>
     *
     * @param fileId   附件标识，后续用它在消息里引用
     * @param name     原始文件名（仅展示）
     * @param size     字节数
     * @param kind     image / video / audio / file
     * @param mimeType 规范化后的 MIME
     * @param sha256   内容摘要
     */
    public record UploadResponse(
            String fileId,
            String name,
            long size,
            String kind,
            String mimeType,
            String sha256) {

        /**
         * 由领域对象转换。
         *
         * @param file 已落盘的附件
         * @return 响应体
         */
        static UploadResponse from(UploadedFile file) {
            return new UploadResponse(
                    file.id(), file.name(), file.sizeBytes(), file.kind(), file.mimeType(), file.sha256());
        }
    }
}
