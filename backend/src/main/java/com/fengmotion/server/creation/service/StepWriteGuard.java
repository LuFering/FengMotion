package com.fengmotion.server.creation.service;

import java.nio.file.*;
import java.util.*;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.security.MessageDigest;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.service.ProjectSourceLayout;
import org.springframework.http.HttpStatus;

/** Enforces declared writes before candidate promotion. Layout/notes cannot silently rewrite a film. */
public final class StepWriteGuard {
    private static final Pattern DECLARED_PATH = Pattern.compile(
            "(?<![A-Za-z0-9_./-])([A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*(?:\\.(?:json|md|txt|srt|html|css|js|mjs|cjs|py|png|jpg|jpeg|webp|svg|wav|mp3|m4a|mp4|webm)|/))(?![A-Za-z0-9_./-])");
    private static final Set<String> CORE_PROTECTED = Set.of(
            "film.config.json", "package.json", "package-lock.json",
            "src/index.tsx", "src/Root.tsx", "src/index.ts", "src/main.tsx");

    private StepWriteGuard(){}

    /**
     * 合并步骤声明的 allowedWrites 与 outputs 中明确出现的非核心安全路径，
     * 避免接入说明里要求写出 public/poster.png、evidence/*.json 等文件却因 allowedWrites 遗漏而自相矛盾。
     * 核心入口源码（src/index.tsx、src/Root.tsx、film.config.json 等）绝不从 outputs 自动放行。
     */
    public static List<String> effectiveAllowed(List<String> allowed, List<String> outputs) {
        return effectiveAllowed(allowed, outputs, null, false);
    }

    /**
     * 完整步骤写范围计算：
     * <ul>
     *   <li>前期策划/调研/分镜步保持严格隔离，仅放行 {@code allowedWrites} 与 {@code outputs} 中非核心路径；</li>
     *   <li>工作流最后一步（{@code isLastStep == true}）自动放行平台出片桥接与收尾修补所需目录（{@code src/}、{@code public/}、{@code assets/}、{@code film.config.json}、{@code package.json}），
     *       避免 {@code allowedWrites=[]} 导致末步永远无法补齐 {@code film.config.json} 渲染入口；</li>
     *   <li>导出 / 审片修补步（如指令明确要求修改 {@code film.jsx}/{@code film.js}、重建首帧海报、重跑 {@code mix_audio.py} 或「报错必须改」「修改后重新导出」）
     *       且 {@code allowedWrites} 为空时，自动放行对应的安全制作与导出目录。</li>
     * </ul>
     */
    public static List<String> effectiveAllowed(List<String> allowed, List<String> outputs, String instruction, boolean isLastStep) {
        LinkedHashSet<String> merged = new LinkedHashSet<>();
        boolean declaredEmpty = allowed == null || allowed.stream().allMatch(item -> item == null || item.isBlank());
        if (allowed != null) {
            for (String item : allowed) {
                if (item != null && !item.isBlank()) merged.add(item.strip());
            }
        }
        if (merged.contains("*")) return List.copyOf(merged);
        if (outputs != null) {
            for (String output : outputs) {
                if (output == null || output.isBlank()) continue;
                Matcher matcher = DECLARED_PATH.matcher(output);
                while (matcher.find()) {
                    String candidate = matcher.group(1);
                    if (candidate.startsWith("/") || candidate.contains("..") || candidate.startsWith(".")) continue;
                    if (CORE_PROTECTED.contains(candidate) || candidate.startsWith("src/")) continue;
                    merged.add(candidate);
                }
            }
        }
        if (isLastStep) {
            merged.add("src/");
            merged.add("public/");
            merged.add("assets/");
            merged.add("styles/");
            merged.add("components/");
            merged.add("scenes/");
            merged.add("film.config.json");
            merged.add("package.json");
            merged.add("plan.json");
            merged.add("film.js");
            merged.add("film.jsx");
        } else if (declaredEmpty && requiresProductionWrite(instruction, outputs)) {
            merged.add("src/");
            merged.add("public/");
            merged.add("assets/");
            merged.add("styles/");
            merged.add("plan.json");
            merged.add("film.js");
            merged.add("film.jsx");
        }
        return List.copyOf(merged);
    }

    private static boolean requiresProductionWrite(String instruction, List<String> outputs) {
        String text = (instruction == null ? "" : instruction) + " "
                + (outputs == null ? "" : String.join(" ", outputs));
        return text.contains("film.jsx")
                || text.contains("film.js")
                || text.contains("mix_audio.py")
                || text.contains("重建首帧海报")
                || text.contains("修改后重新导出")
                || text.contains("报错必须改")
                || text.contains("native-adapter");
    }

    public static Map<String,String> capture(Path root){
        try{
            Set<Path> files=new HashSet<>(ProjectSourceLayout.files(root));
            try(var entries=Files.list(root)){entries.filter(p->Files.isRegularFile(p,LinkOption.NOFOLLOW_LINKS)&&p.getFileName().toString().endsWith(".md")
                    &&!Set.of("retrieval-agent-log.md","reference-usage.md","resources-in-use.md","environment-in-use.md","retrieval-log.md").contains(p.getFileName().toString())).forEach(files::add);}
            Map<String,String> hashes=new HashMap<>();for(Path file:files){
                var digest=MessageDigest.getInstance("SHA-256");try(var in=Files.newInputStream(file,LinkOption.NOFOLLOW_LINKS)){byte[] bytes=new byte[65536];int read;while((read=in.read(bytes))!=-1)digest.update(bytes,0,read);}
                hashes.put(root.relativize(file).toString().replace('\\','/'),HexFormat.of().formatHex(digest.digest()));
            }return Map.copyOf(hashes);
        }catch(Exception failure){throw new ApiException(HttpStatus.CONFLICT,"skill_step_scope_unverifiable","无法核对本步文件范围，未写回工程");}
    }
    public static void verify(Path root,Map<String,String> before,List<String> allowed){
        Map<String,String> after=capture(root);Set<String> files=new TreeSet<>(before.keySet());files.addAll(after.keySet());
        /* 根目录 .md 笔记（decisions.md、song.md 的补记等）是 agent 记录决定的正常方式，不算越界：
           真实 music-mv 运行里 s2-style 就写了 decisions.md，按白名单会把整步成果拒掉。 */
        var rejected=files.stream().filter(p->!Objects.equals(before.get(p),after.get(p)))
                .filter(p->!(p.endsWith(".md")&&!p.contains("/")))
                .filter(p->!allowed.stream().anyMatch(a->a.equals("*")||a.endsWith("/")&&p.startsWith(a)||p.equals(a))).limit(8).toList();
        if(!rejected.isEmpty())throw new ApiException(HttpStatus.CONFLICT,"skill_step_scope_violation","本步修改了范围之外的文件，原工程未改："+String.join("、",rejected));
    }
}
