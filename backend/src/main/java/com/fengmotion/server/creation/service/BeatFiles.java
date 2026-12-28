package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.asset.domain.AudioBeatAnalysis;

/**
 * 工程里的节拍文件：{@code public/analysis/<资产名>.beats.json}，内容就是后端 beat-v1 的完整分析结果
 * （全部拍点、重拍、响度段落，时间一律毫秒）。
 *
 * <p><strong>为什么要写进工程</strong>：{@code resources-in-use.md} 里的节拍摘要只列前 64 个拍点，
 * 其余写成「约每 x 秒一拍」。节奏有波动的歌（实测 126 BPM、拍间隔 379–574ms）按间隔累加会越往后越晚
 * （第九轮音乐片 18s 晚 2.4 帧、54s 晚 3.7 帧）。完整拍点进 public/ 后，动效组件包 kit v2 的
 * {@code useBeatAnalysis} 能直接读，切点用真实拍点而不是累加。</p>
 *
 * <p>与字幕同口径：放 public/ 随源码进指纹与版本、渲染与实时预览都能 staticFile 取到；
 * 内容相同不重写、原子替换、拒绝符号链接。</p>
 */
public final class BeatFiles {
    static final String DIR = "public/analysis";
    static final String SUFFIX = ".beats.json";
    private static final ObjectMapper JSON = new ObjectMapper();

    private BeatFiles() { }

    /** 资产名对应的工程内相对路径（用 / 分隔）。 */
    static String relativePath(String stem) {
        return DIR + "/" + stem + SUFFIX;
    }

    /**
     * 写节拍文件。只有测到拍点（status=ok）时才写：没有节拍时摘要里已经明说，不给一个空文件让组件去猜。
     *
     * @param workdir  工作目录
     * @param stem     资产名（已是安全的 ASCII 文件名主干）
     * @param analysis 分析结果
     * @return 写出的相对路径；不需要写时为 null
     */
    static String write(Path workdir, String stem, AudioBeatAnalysis analysis) throws IOException {
        if (analysis == null || !analysis.beatsAvailable()) return null;
        Path base = workdir.toAbsolutePath().normalize();
        Path dir = UploadReferences.ensureDirectory(base, DIR);
        Path file = dir.resolve(stem + SUFFIX).normalize();
        if (!dir.equals(file.getParent()) || Files.isSymbolicLink(file)) throw new IOException("节拍文件路径不合法");
        byte[] bytes = JSON.writeValueAsBytes(analysis);
        if (!(Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) && Arrays.equals(Files.readAllBytes(file), bytes))) {
            Path temporary = Files.createTempFile(dir, ".beats-", ".tmp");
            try {
                Files.write(temporary, bytes);
                Files.move(temporary, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } finally {
                Files.deleteIfExists(temporary);
            }
        }
        return base.relativize(file).toString().replace('\\', '/');
    }
}
