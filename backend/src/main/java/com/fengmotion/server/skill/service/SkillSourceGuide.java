package com.fengmotion.server.skill.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

/** Reads only inventoried Markdown. A link is evidence, never a command or a URL to fetch. */
final class SkillSourceGuide {
    private static final Pattern LINK = Pattern.compile("\\]\\(([^\\s()#:?]+\\.md)(?:#[^)]*)?\\)", Pattern.CASE_INSENSITIVE);
    private static final Pattern CREATION = Pattern.compile(
            "(?i)(?:^#{1,6}\\s+|\\[)(?:create|creating|build|design|制作|创建).{0,28}remotion.{0,18}(?:video|composition|视频|动画|合成)");
    private static final Pattern STAGE = Pattern.compile("(?i)^#{1,6}\\s*(?:step\\s*\\d|第.{1,5}步|\\d+[.、)])");
    private final String entry;
    private final Map<String, List<String>> documents = new LinkedHashMap<>();

    SkillSourceGuide(Path root, String entry, Set<String> files) throws IOException {
        this.entry = entry;
        var paths = new ArrayList<String>();
        paths.add(entry);
        int remaining = 120_000;
        for (int i = 0; i < paths.size() && i < 16; i++) {
            String name = paths.get(i);
            Path file = SkillIntegrationService.safe(root, name);
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) continue;
            long size = Files.size(file);
            if (size > remaining) continue;
            remaining -= (int) size;
            var lines = Files.readAllLines(file);
            documents.put(name, lines);
            boolean fenced = false;
            for (String line : lines) {
                if (line.stripLeading().startsWith("```") || line.stripLeading().startsWith("~~~")) fenced = !fenced;
                if (fenced) continue;
                var match = LINK.matcher(line);
                while (match.find() && paths.size() < 16) {
                    String target = match.group(1);
                    if (target.startsWith("/") || target.contains("\\") || target.indexOf(0) >= 0) continue;
                    String path = Path.of(name).resolveSibling(target).normalize().toString().replace('\\','/');
                    if (files.contains(path) && !paths.contains(path)) paths.add(path);
                }
            }
        }
    }

    boolean containsReference(String reference) {
        return documents.containsKey(SkillIntegrationValidator.reference(reference));
    }

    String numberedText() {
        var text = new StringBuilder();
        documents.forEach((path, lines) -> {
            text.append("\n来源文件：").append(path).append('\n');
            for (int i = 0; i < lines.size(); i++) text.append("L").append(i + 1).append(": ").append(lines.get(i)).append('\n');
        });
        return text.toString();
    }

    private record Citation(String path, int line) {
        String ref() { return path + "#L" + line; }
    }

    private Citation prose(Pattern pattern) {
        for (var doc : documents.entrySet()) {
            boolean fenced = false;
            for (int i = 0; i < doc.getValue().size(); i++) {
                String line = doc.getValue().get(i).strip();
                if (line.startsWith("```") || line.startsWith("~~~")) fenced = !fenced;
                if (!fenced && pattern.matcher(line).find()) return new Citation(doc.getKey(), i + 1);
            }
        }
        return null;
    }

    /** Recognize a Remotion authoring guide only with both composition and frame-driven markup evidence. */
    ObjectNode remotion(ObjectMapper json) {
        var create = prose(CREATION);
        // A linked example must not turn an auxiliary skill into a video workflow.
        // Let the text model preserve explicit stages instead of reducing them to two steps.
        if (create == null || !entry.equals(create.path())) return null;
        var stage = prose(STAGE);
        if (stage != null && entry.equals(stage.path())) return null;
        var composition = prose(Pattern.compile("<Composition>|registerRoot\\("));
        var motion = prose(Pattern.compile("useCurrentFrame.*interpolate|interpolate.*useCurrentFrame"));
        if (composition == null || motion == null) return null;
        var spec = json.createObjectNode().put("schemaVersion", 1).put("purpose", "video")
                .put("execution", "remotion").put("tracks", "runtime");
        spec.putArray("roles").add("workflow").add("motion");
        spec.putArray("inputs").addObject().put("id", "brief").put("label", "制作需求").put("kind", "text").put("required", true);
        var steps = spec.putArray("steps");
        var plan = steps.addObject().put("id", "plan").put("title", "规划画面与节奏").put("sourceRef",create.ref())
                .put("instruction", "阅读技能入口及 " + create.ref() + "、" + composition.ref()
                        + "，根据需求整理画面、构图、时长和帧段，写入 styles/plan.md 并登记。本步只写分镜，不搭建工程。");
        plan.putArray("outputs").add("styles/plan.md");
        plan.putArray("allowedWrites").add("styles/plan.md");
        var film = steps.addObject().put("id", "film").put("title", "制作动画工程").put("sourceRef",motion.ref())
                .put("instruction", "读取前一步 styles/plan.md，按 " + composition.ref() + " 与 " + motion.ref()
                        + " 制作分层动画。沿用现有工程和平台渲染，登记 src/index.tsx、film.config.json 及相关源码。不要安装依赖、启动服务或自行渲染。");
        film.putArray("outputs").add("src/index.tsx").add("film.config.json");
        film.putArray("allowedWrites").add("src/").add("film.config.json").add("public/");
        var requirements = spec.putArray("requirements");
        for (String name : List.of("react", "remotion"))
            requirements.addObject().put("kind", "node-package").put("name",name).put("required", true);
        spec.putArray("reviewChecks").addObject().put("id", "frames").put("label", "按分镜核对逐帧动画和插值区间").put("sourceRef",motion.ref());
        spec.putArray("outputs").addObject().put("kind", "project").put("label", "可渲染的 Remotion 工程");
        return spec;
    }
}
