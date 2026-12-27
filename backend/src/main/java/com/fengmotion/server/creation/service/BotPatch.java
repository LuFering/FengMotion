package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.service.ProjectSourceLayout;
import org.springframework.http.HttpStatus;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.HashSet;

/** 执行器只允许新增或替换已声明的文件。基线摘要保存在内部任务记录中。 */
final class BotPatch {
    private BotPatch() {}

    static void describe(Path base, Path edited, ObjectNode result) throws IOException {
        var allowed = new HashSet<String>();
        result.path("changedFiles").forEach(item -> allowed.add(item.asText()));
        var manifest = result.putObject("patch");
        var original = new HashSet<Path>();
        for (Path file : ProjectSourceLayout.files(base)) original.add(base.relativize(file));
        for (Path file : ProjectSourceLayout.files(edited)) {
            Path relative = edited.relativize(file);
            Path before = base.resolve(relative);
            boolean existed = original.remove(relative);
            if (existed && Files.mismatch(before, file) == -1) continue;
            String name = relative.toString().replace('\\','/');
            if (!allowed.contains(name)) throw new IOException("候选修改了委托范围以外的文件。");
            manifest.put(name, existed ? UploadReferences.sha256(before) : "");
        }
        if (!original.isEmpty() || manifest.isEmpty()) throw new IOException("候选缺少工程文件或没有可采用的改动。");
    }

    static void merge(Path workspace, Path candidate, JsonNode task) throws IOException {
        var manifest = task.path("patch");
        if (!manifest.isObject() || manifest.isEmpty()) throw new ApiException(HttpStatus.CONFLICT,
                "source_changed", "旧候选缺少文件基线，请重新委托。");
        ProjectSourceLayout.files(workspace);
        ProjectSourceLayout.files(candidate);
        // 断行会切换引用，补图会复制原件。源文件虽不在写集合中，内容变化也会使候选过期。
        for (String field : java.util.List.of("track", "replacement")) {
            if (!task.hasNonNull(field)) continue;
            String name = "public/" + task.get(field).asText();
            Path path = Path.of(name);
            if (!ProjectSourceLayout.contains(path)) throw new IOException("候选输入超出工程范围。");
            Path current = workspace.resolve(path);
            Path original = candidate.resolve(path);
            if (!Files.isRegularFile(current) || !Files.isRegularFile(original) || Files.mismatch(current, original) != -1)
                throw conflict(name);
        }
        for (var item : manifest.properties()) {
            Path path = Path.of(item.getKey());
            if (!ProjectSourceLayout.contains(path)) throw new IOException("候选路径超出工程范围。");
            Path target = workspace.resolve(path);
            Path file = candidate.resolve(path);
            boolean exists = Files.exists(target);
            if (exists && Files.isRegularFile(target) && Files.mismatch(target, file) == -1) continue;
            if (exists && !Files.isRegularFile(target) ||
                    !item.getValue().asText().equals(exists ? UploadReferences.sha256(target) : "")) {
                throw conflict(item.getKey());
            }
            Files.createDirectories(target.getParent());
            Files.copy(file, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static ApiException conflict(String file) {
        return new ApiException(HttpStatus.CONFLICT, "merge_conflict", "委托后 " + file + " 已变化，请核对后重新委托。", java.util.Map.of("file", file));
    }
}
