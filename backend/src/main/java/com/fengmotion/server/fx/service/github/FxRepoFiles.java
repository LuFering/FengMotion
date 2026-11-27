package com.fengmotion.server.fx.service.github;

import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 仓库文件的识别规则（第九轮 N-FE-C）：哪些文件可导入、TSX 是组件 / 演示 / 入口、开头注释里的说明。
 *
 * <p>为什么要分角色：开源组件库通常同时带演示页（demo/、examples/）和注册合成的入口（Root.tsx），
 * 这些文件导进特效库对 Agent 没用，还会被误当成组件。扫描时如实标出来、默认不勾选，用户仍可手动选。</p>
 *
 * <p>只看路径与源码文本，不执行任何代码。</p>
 */
public final class FxRepoFiles {
    private FxRepoFiles() { }

    public enum FileType { TSX, SKILL, STYLE }

    public enum Role {
        COMPONENT(null),
        DEMO("演示文件：展示组件用法，通常不需要导入"),
        ENTRY("入口文件：注册合成用，不是可复用的组件");

        private final String note;
        Role(String note) { this.note = note; }
        public String note() { return note; }
        public String wire() { return name().toLowerCase(Locale.ROOT); }
    }

    /** 不进候选、也不进缓存的目录 */
    private static final Pattern IGNORED_DIR =
            Pattern.compile("(^|/)(node_modules|__tests__|__mocks__|test|tests|dist|build|out|coverage|\\.git|\\.github)/", Pattern.CASE_INSENSITIVE);
    private static final Pattern TEST_FILE = Pattern.compile("(?i).*\\.(test|spec|stories)\\.tsx$");
    private static final Set<String> DEMO_DIRS = Set.of("demo", "demos", "example", "examples", "stories", "playground",
            "showcase", "sandbox", "sample", "samples", "docs", "website", "site", "preview", "previews");
    private static final Pattern DEMO_NAME = Pattern.compile("(?i).*(demo|example|showcase|playground)s?\\.tsx$");
    private static final Set<String> ENTRY_NAMES = Set.of("root.tsx", "index.tsx", "main.tsx", "app.tsx");
    private static final Pattern REGISTER_ROOT = Pattern.compile("registerRoot\\s*\\(");
    private static final Pattern REGISTERS = Pattern.compile("<Composition[\\s>]|<Folder[\\s>]");
    private static final Pattern DOC = Pattern.compile("/\\*\\*([\\s\\S]*?)\\*/");

    /** 缓存里保留的文件：组件可能引用到的代码 / 数据，加上技能说明 */
    public static boolean cached(String path) {
        if (IGNORED_DIR.matcher(path).find()) return false;
        String base = base(path);
        if (base.equals("SKILL.md")) return true;
        String lower = base.toLowerCase(Locale.ROOT);
        return lower.endsWith(".tsx") || lower.endsWith(".ts") || lower.endsWith(".jsx") || lower.endsWith(".js")
                || lower.endsWith(".mjs") || lower.endsWith(".cjs") || lower.endsWith(".json");
    }

    /** 可导入的文件类型；不可导入时为 null（与 FxGithubImportController.validate 同口径） */
    public static FileType typeOf(String path) {
        if (IGNORED_DIR.matcher(path).find()) return null;
        String base = base(path);
        if (base.toLowerCase(Locale.ROOT).endsWith(".tsx")) {
            if (TEST_FILE.matcher(base).matches() || base.toLowerCase(Locale.ROOT).endsWith(".d.tsx")) return null;
            return FileType.TSX;
        }
        if (base.equals("SKILL.md")) return FileType.SKILL;
        if (base.equals("style.json")) return FileType.STYLE;
        return null;
    }

    /** TSX 的角色：入口优先于演示（演示目录里的 Root.tsx 也是入口）。SKILL.md / style.json 一律当组件（可导入） */
    public static Role roleOf(String path, String code) {
        if (typeOf(path) != FileType.TSX) return Role.COMPONENT;
        String base = base(path).toLowerCase(Locale.ROOT);
        /* 先认真正的入口（固定文件名 / registerRoot），再认演示目录；演示目录里注册 <Composition> 的文件仍算演示 */
        if (ENTRY_NAMES.contains(base) || (code != null && REGISTER_ROOT.matcher(code).find())) return Role.ENTRY;
        String[] segments = path.toLowerCase(Locale.ROOT).split("/");
        for (int i = 0; i < segments.length - 1; i++) {
            if (DEMO_DIRS.contains(segments[i])) return Role.DEMO;
        }
        if (DEMO_NAME.matcher(base).matches()) return Role.DEMO;
        if (code != null && REGISTERS.matcher(code).find()) return Role.ENTRY;
        return Role.COMPONENT;
    }

    /**
     * 第一个导出之前的 JSDoc 第一句，作为说明；没有就空串（不从正文里编）。
     * 去掉 {@code @param} 之类的标签行，最长 120 字。
     */
    public static String leadingDoc(String code) {
        if (code == null) return "";
        int export = code.indexOf("export ");
        Matcher m = DOC.matcher(code);
        while (m.find()) {
            if (export >= 0 && m.start() > export) break;
            StringBuilder text = new StringBuilder();
            for (String line : m.group(1).split("\\R")) {
                String clean = line.strip().replaceFirst("^\\*\\s?", "").strip();
                if (clean.startsWith("@")) break;
                if (clean.isEmpty()) {
                    if (!text.isEmpty()) break;
                    continue;
                }
                if (!text.isEmpty()) text.append(' ');
                text.append(clean);
            }
            String result = text.toString().strip();
            if (result.isEmpty() || result.startsWith("eslint") || result.startsWith("@ts-")) continue;
            return result.length() <= 120 ? result : result.substring(0, 120) + "…";
        }
        return "";
    }

    private static String base(String path) {
        return path.substring(path.lastIndexOf('/') + 1);
    }
}
