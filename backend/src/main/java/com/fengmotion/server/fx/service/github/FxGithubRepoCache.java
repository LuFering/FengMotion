package com.fengmotion.server.fx.service.github;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipException;
import java.util.zip.ZipInputStream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.skill.client.GithubArchiveClient;
import lombok.extern.slf4j.Slf4j;

/**
 * 特效库 GitHub 导入的仓库缓存（第九轮 N-FE-C）。
 *
 * <p>为什么由后端下载：原先浏览器逐个请求 api.github.com，未登录每小时 60 次很快用完，失败只显示「Failed to fetch」；
 * 也拿不到组件引用的同仓库文件，导入后只能「暂无预览」。现在按 commit 下载一次 zip（复用技能导入的
 * {@link GithubArchiveClient}，只访问 GitHub 两个固定地址），只保留代码 / 数据 / SKILL.md，扫描和导入都读这份缓存。</p>
 *
 * <p>缓存在 {@code <data-dir>/fx-github-repos/<owner>/<repo>/<commit>/}，解压到临时目录后整体改名，
 * 目录存在即完整；只保留最近 {@value #KEEP} 份。防线同技能包解压：拒绝 ..、绝对路径、反斜杠，大小按实际读出的字节计。</p>
 */
@Service
@Slf4j
public class FxGithubRepoCache {
    static final int KEEP = 6;
    static final int MAX_FILES = 4000;
    static final long MAX_FILE_BYTES = 1_000_000;
    static final long MAX_TOTAL_BYTES = 40_000_000;
    private static final String OWNER = "[A-Za-z0-9-]{1,39}";
    private static final String REPO = "[A-Za-z0-9_.-]{1,100}";

    private final GithubArchiveClient github;
    private final Path root;

    public FxGithubRepoCache(GithubArchiveClient github, @Value("${fengmotion.data-dir}") String dataDir) {
        this.github = github;
        this.root = Path.of(dataDir).resolve("fx-github-repos").toAbsolutePath().normalize();
    }

    /** 一份已解压的仓库快照；dir 下是仓库内相对路径。 */
    public record Snapshot(String owner, String repo, String commit, Path dir) { }

    /** 解析 ref（null = 默认分支）并确保缓存存在。 */
    public Snapshot fetch(String owner, String repo, String ref) {
        checkNames(owner, repo);
        if (ref != null && (ref.isBlank() || ref.length() > 200 || ref.contains(".."))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_request", "分支或标签名无效");
        }
        String commit = github.resolveCommit(owner, repo, ref == null || ref.isBlank() ? null : ref);
        return ensure(owner, repo, commit);
    }

    /** 已有缓存才返回（导入时用：扫描过的 commit 应当还在；被清掉时再下载一次）。 */
    public Optional<Snapshot> cached(String owner, String repo, String commit) {
        checkNames(owner, repo);
        Path dir = dirOf(owner, repo, commit);
        return Files.isDirectory(dir) ? Optional.of(new Snapshot(owner, repo, commit, dir)) : Optional.empty();
    }

    /** 按 commit 取缓存，没有就下载。 */
    public synchronized Snapshot ensure(String owner, String repo, String commit) {
        checkNames(owner, repo);
        if (commit == null || !commit.matches("[0-9a-f]{40}")) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_request", "commit 无效");
        }
        Path dir = dirOf(owner, repo, commit);
        if (Files.isDirectory(dir)) {
            touch(dir);
            return new Snapshot(owner, repo, commit, dir);
        }
        Path temp = null;
        try {
            Files.createDirectories(dir.getParent());
            temp = Files.createTempDirectory(dir.getParent(), ".part-");
            try (InputStream zip = github.openZip(owner, repo, commit)) {
                extract(zip, temp);
            }
            Files.move(temp, dir, StandardCopyOption.ATOMIC_MOVE);
            temp = null;
            prune();
            return new Snapshot(owner, repo, commit, dir);
        } catch (IOException failure) {
            log.warn("仓库缓存写入失败 {}/{}@{}：{}", owner, repo, commit, failure.getMessage());
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "internal_error", "仓库文件保存失败，请重试");
        } finally {
            if (temp != null) deleteTree(temp);
        }
    }

    /** 只解压 {@link FxRepoFiles#cached} 认的文件；单个超限的文件跳过（多半是数据大文件），总量超限整体失败。 */
    static int extract(InputStream zip, Path target) throws IOException {
        Path base = target.toAbsolutePath().normalize();
        int files = 0;
        long total = 0;
        byte[] buffer = new byte[64 * 1024];
        try (ZipInputStream in = new ZipInputStream(zip)) {
            ZipEntry entry;
            while ((entry = in.getNextEntry()) != null) {
                String name = entry.getName();
                rejectUnsafe(name);
                int slash = name.indexOf('/');
                if (slash < 0) continue;
                String relative = name.substring(slash + 1);
                if (relative.isEmpty() || entry.isDirectory() || relative.endsWith("/")) continue;
                if (!FxRepoFiles.cached(relative)) continue;
                Path destination = base.resolve(relative).normalize();
                if (!destination.startsWith(base) || destination.equals(base)) throw unsafe(name);
                if (++files > MAX_FILES) throw tooLarge("代码文件超过 " + MAX_FILES + " 个，请用子目录链接缩小范围");
                Files.createDirectories(destination.getParent());
                long written = 0;
                boolean skip = false;
                try (OutputStream out = Files.newOutputStream(destination, StandardOpenOption.CREATE_NEW)) {
                    int read;
                    while ((read = in.read(buffer)) > 0) {
                        written += read;
                        total += read;
                        if (total > MAX_TOTAL_BYTES) throw tooLarge("代码文件总量超过 " + MAX_TOTAL_BYTES / 1_000_000 + " MB");
                        if (written > MAX_FILE_BYTES) { skip = true; break; }
                        out.write(buffer, 0, read);
                    }
                }
                if (skip) {
                    Files.deleteIfExists(destination);
                    files--;
                }
            }
        } catch (ZipException corrupt) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "upstream_unavailable", "下载的仓库压缩包已损坏，请重试");
        }
        return files;
    }

    /** 只留最近使用的 KEEP 份（按目录修改时间）。 */
    private void prune() {
        try (Stream<Path> walk = Files.walk(root, 3)) {
            List<Path> snapshots = walk.filter(p -> root.relativize(p).getNameCount() == 3 && Files.isDirectory(p)
                            && p.getFileName().toString().matches("[0-9a-f]{40}"))
                    .sorted(Comparator.comparing(FxGithubRepoCache::modified).reversed()).toList();
            for (Path old : snapshots.stream().skip(KEEP).toList()) deleteTree(old);
        } catch (IOException | RuntimeException failure) {
            log.warn("清理仓库缓存失败：{}", failure.getMessage());
        }
    }

    private Path dirOf(String owner, String repo, String commit) {
        Path dir = root.resolve(owner.toLowerCase(Locale.ROOT)).resolve(repo.toLowerCase(Locale.ROOT)).resolve(commit).normalize();
        if (!dir.startsWith(root)) throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_request", "仓库信息无效");
        return dir;
    }

    private static void checkNames(String owner, String repo) {
        if (owner == null || repo == null || !owner.matches(OWNER) || !repo.matches(REPO) || repo.equals(".") || repo.equals("..")) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_request", "仓库地址无效");
        }
    }

    private static void rejectUnsafe(String name) {
        if (name.isEmpty() || name.startsWith("/") || name.contains("\\") || name.indexOf('\0') >= 0 || name.matches("^[A-Za-z]:.*")) {
            throw unsafe(name);
        }
        for (String segment : name.split("/")) {
            if (segment.equals("..") || segment.equals(".")) throw unsafe(name);
        }
    }

    private static ApiException unsafe(String name) {
        return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "package_unsafe", "仓库压缩包里有不安全的路径，已停止：" + name);
    }

    private static ApiException tooLarge(String reason) {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, "package_too_large", "仓库太大：" + reason);
    }

    private static java.nio.file.attribute.FileTime modified(Path p) {
        try { return Files.getLastModifiedTime(p); } catch (IOException e) { return java.nio.file.attribute.FileTime.fromMillis(0); }
    }

    private static void touch(Path dir) {
        try { Files.setLastModifiedTime(dir, java.nio.file.attribute.FileTime.fromMillis(System.currentTimeMillis())); }
        catch (IOException ignored) { /* 只影响清理顺序 */ }
    }

    static void deleteTree(Path dir) {
        try (Stream<Path> walk = Files.walk(dir)) {
            for (Path p : walk.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(p);
        } catch (IOException ignored) { /* 尽力清理 */ }
    }
}
