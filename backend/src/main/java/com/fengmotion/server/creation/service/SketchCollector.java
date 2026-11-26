package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import lombok.extern.slf4j.Slf4j;

/**
 * 方向样张：模糊需求的首轮，Agent 在提问的同时做 2–3 张不同方向的静帧，让用户看图选方向。
 *
 * <p><strong>样张不是工程</strong>：Agent 把它们写在工作副本的 {@code sketches/NN/} 下
 * （入口 {@code index.tsx}、截帧出的 PNG 与清单 {@code sketches.json}）。{@code sketches/}
 * 不在源码条目里，不进指纹、不写回、不登记版本 —— 只做样张的一轮仍按「只提问」（awaiting_info）收尾。</p>
 *
 * <p><strong>为什么要后端收集</strong>：工作副本在本轮结束时整个删除，只有源码条目会写回项目。
 * 所以在副本关闭前，把清单里的图片逐张校验后复制到项目的 {@code .fengmotion/sketches/<requestId>/}，
 * 之后由读图接口按「任务 + 样张 id」读取，不接受任何路径参数。</p>
 *
 * <p>清单里的一切都来自模型输出，按不可信输入处理：id / 文件名白名单、只认同目录 PNG、
 * 校验 PNG 文件头、单张与张数上限；不合格的条目跳过，不让一张坏图拖垮整轮回复。</p>
 */
@Slf4j
public final class SketchCollector {

    /** 样张存放目录（相对项目根）。以点开头：不进源码指纹，也不会被渲染副本复制。 */
    public static final Path STORE = Path.of(".fengmotion", "sketches");
    /** 一轮最多展示几张：方向多了反而选不出来。 */
    static final int MAX_SKETCHES = 4;
    /** 单张上限：1080p 的 PNG 通常 1–3MB。 */
    static final long MAX_BYTES = 8L * 1024 * 1024;

    private static final Pattern ID = Pattern.compile("[a-z0-9][a-z0-9-]{0,39}");
    private static final Pattern FILE = Pattern.compile("[A-Za-z0-9._-]{1,80}\\.png");
    private static final Pattern PASS = Pattern.compile("\\d{1,3}");
    private static final Pattern REQUEST = Pattern.compile("[A-Za-z0-9._-]{1,120}");
    private static final byte[] PNG = {(byte) 137, 80, 78, 71, 13, 10, 26, 10};
    private static final ObjectMapper JSON = new ObjectMapper();

    private SketchCollector() { }

    /**
     * 一张样张。
     *
     * @param id          方向标识（用户点选后以 {@code [sketch — id]} 发回）
     * @param label       方向名（与提问表单的选项说法一致）
     * @param description 一句话说明这个方向的画面
     */
    public record Sketch(String id, String label, String description) { }

    /**
     * 从工作副本收集样张并存进项目。取编号最大的 {@code sketches/NN/}（同一轮改过再出，以最后一版为准）。
     *
     * @param workspace   Agent 的工作副本
     * @param projectRoot 项目根
     * @param requestId   本轮创作任务 ID；为空时不收集（没有地方挂）
     * @return 收集到的样张；没有或全部不合格时为空列表
     */
    public static List<Sketch> collect(Path workspace, Path projectRoot, String requestId) {
        if (requestId == null || !REQUEST.matcher(requestId).matches()) return List.of();
        Path pass = latestPass(workspace.resolve("sketches"));
        if (pass == null) return List.of();
        JsonNode manifest;
        try {
            Path file = pass.resolve("sketches.json");
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > 64 * 1024) return List.of();
            manifest = JSON.readTree(Files.readString(file));
        } catch (IOException | RuntimeException failure) {
            log.info("样张清单读不了，跳过：{}", failure.getMessage());
            return List.of();
        }
        if (manifest == null || !manifest.isArray()) return List.of();

        Path target = projectRoot.resolve(STORE).resolve(requestId);
        List<Sketch> out = new ArrayList<>();
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (JsonNode item : manifest) {
            if (out.size() >= MAX_SKETCHES) break;
            String id = text(item, "id", 40);
            String fileName = text(item, "file", 84);
            String label = text(item, "label", 40);
            if (id == null || !ID.matcher(id).matches() || !seen.add(id)) continue;
            if (fileName == null || !FILE.matcher(fileName).matches() || label == null || label.isBlank()) continue;
            Path image = pass.resolve(fileName);
            try {
                if (!Files.isRegularFile(image, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(image)) continue;
                long size = Files.size(image);
                if (size < PNG.length || size > MAX_BYTES) continue;
                byte[] bytes = Files.readAllBytes(image);
                if (!Arrays.equals(Arrays.copyOf(bytes, PNG.length), PNG)) continue;
                Files.createDirectories(target);
                Path temp = target.resolve(id + ".png.tmp");
                Files.write(temp, bytes);
                Files.move(temp, target.resolve(id + ".png"), java.nio.file.StandardCopyOption.REPLACE_EXISTING,
                        java.nio.file.StandardCopyOption.ATOMIC_MOVE);
            } catch (IOException | RuntimeException failure) {
                log.info("样张 {} 存不进项目，跳过：{}", id, failure.getMessage());
                continue;
            }
            String description = text(item, "description", 120);
            out.add(new Sketch(id, label.strip(), description == null ? "" : description.strip()));
        }
        if (!out.isEmpty()) log.info("收集方向样张 {} 张：request={}", out.size(), requestId);
        return List.copyOf(out);
    }

    /**
     * 读一张已收集的样张。
     *
     * @param projectRoot 项目根
     * @param requestId   任务 ID
     * @param id          样张 id
     * @return PNG 字节；格式不合法或不存在时为空
     */
    public static Optional<byte[]> read(Path projectRoot, String requestId, String id) {
        if (requestId == null || id == null || !REQUEST.matcher(requestId).matches() || !ID.matcher(id).matches()) {
            return Optional.empty();
        }
        Path file = projectRoot.resolve(STORE).resolve(requestId).resolve(id + ".png").normalize();
        if (!file.startsWith(projectRoot.resolve(STORE).normalize())) return Optional.empty();
        try {
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return Optional.empty();
            return Optional.of(Files.readAllBytes(file));
        } catch (IOException failure) {
            return Optional.empty();
        }
    }

    /** 编号最大的样张轮次目录；没有为 null。 */
    private static Path latestPass(Path dir) {
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return null;
        try (var entries = Files.list(dir)) {
            return entries.filter(p -> Files.isDirectory(p, LinkOption.NOFOLLOW_LINKS))
                    .filter(p -> PASS.matcher(p.getFileName().toString()).matches())
                    .max(java.util.Comparator.comparingInt(p -> Integer.parseInt(p.getFileName().toString())))
                    .orElse(null);
        } catch (IOException failure) {
            return null;
        }
    }

    private static String text(JsonNode item, String field, int max) {
        if (item == null || !item.isObject()) return null;
        JsonNode value = item.get(field);
        if (value == null || !value.isTextual()) return null;
        String s = value.asText();
        return s.length() > max ? s.substring(0, max) : s;
    }
}
