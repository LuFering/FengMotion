package com.fengmotion.server.creation.skillworkflow.service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.skillworkflow.domain.SkillWorkflowLedger;

/**
 * 步骤台账 `.fengmotion/skill-workflow.json` 的唯一读写入口。
 *
 * <p>与原包、源码、视频、版本无关：只记「哪一步由哪次作业做完 / 需要补充资料」，原子替换写入，
 * 目录或文件是符号链接时拒绝读写；损坏时明确报错，绝不当作「没有台账」重建。</p>
 */
@Service
public class SkillWorkflowLedgerStore {
    static final Path FILE = Path.of(".fengmotion", "skill-workflow.json");
    private static final long MAX_BYTES = 2 * 1024 * 1024;
    private final ObjectMapper json;

    public SkillWorkflowLedgerStore(ObjectMapper json) { this.json = json; }

    /** 台账或 null（尚未开始任何步骤）。 */
    public ObjectNode read(Path root) {
        Path file = safe(root);
        if (!Files.exists(file, LinkOption.NOFOLLOW_LINKS)) return null;
        try {
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > MAX_BYTES) throw corrupt();
            JsonNode data = json.reader().with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                    DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(Files.readString(file, StandardCharsets.UTF_8));
            if (!(data instanceof ObjectNode object) || !SkillWorkflowLedger.SCHEMA.equals(object.path("schema").asText())
                    || !object.path("revision").isIntegralNumber() || object.path("revision").asLong() < 1
                    || !object.path("steps").isArray() || object.path("steps").isEmpty()) throw corrupt();
            // 旧台账只在内存中转换：作业已结束、登记了产物且磁盘文件与登记 hash 一致才记为完成；
            // 否则需要补充。旧的「可直接确认」提示一并清掉，不推断后续步骤，也不启动作业。
            for (JsonNode item : object.path("steps")) {
                if (item instanceof ObjectNode step && "awaiting_confirmation".equals(step.path("state").asText())) {
                    var artifacts = SkillWorkflowLedger.artifacts(step.path("artifacts"));
                    boolean ready = "edited".equals(step.path("jobState").asText())
                            && !artifacts.isEmpty() && SkillStepProgressReport.unchanged(root, artifacts);
                    step.put("state", ready ? SkillWorkflowLedger.Status.COMPLETED : SkillWorkflowLedger.Status.NEEDS_INPUT);
                    if (ready) step.remove("message");
                    else step.put("message", "请补充本步所需信息或重新运行。");
                }
            }
            return object;
        } catch (IOException | RuntimeException failure) {
            if (failure instanceof ApiException api) throw api;
            throw corrupt();
        }
    }

    public void write(Path root, ObjectNode ledger) {
        Path file = safe(root);
        Path temp = null;
        try {
            Files.createDirectories(file.getParent());
            safe(root);
            temp = Files.createTempFile(file.getParent(), ".skill-workflow-" + UUID.randomUUID() + "-", ".tmp");
            byte[] bytes=json.writerWithDefaultPrettyPrinter().writeValueAsBytes(ledger);
            if(bytes.length>MAX_BYTES)throw new ApiException(HttpStatus.PAYLOAD_TOO_LARGE,"skill_workflow_too_large","步骤记录过大，原记录已保留");
            Files.write(temp,bytes);
            safe(root);
            Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "skill_workflow_write_failed", "步骤台账未能保存，请重试");
        } finally {
            if (temp != null) {
                try { Files.deleteIfExists(temp); } catch (IOException ignored) { }
            }
        }
    }

    /** Preserve the prior binding's progress before starting a fresh plan. */
    public void archive(Path root,ObjectNode ledger){
        Path directory=safe(root).getParent().resolve("skill-workflow-history");
        if(Files.isSymbolicLink(directory))throw corrupt();
        try{Files.createDirectories(directory);Files.writeString(directory.resolve(UUID.randomUUID()+".json"),json.writeValueAsString(ledger),StandardCharsets.UTF_8,java.nio.file.StandardOpenOption.CREATE_NEW);}
        catch(IOException failure){throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR,"skill_workflow_write_failed","旧步骤记录未能备份，未切换到新流程");}
    }

    private static Path safe(Path root) {
        Path base = root.toAbsolutePath().normalize();
        Path directory = base.resolve(FILE.getParent());
        Path file = base.resolve(FILE);
        if (Files.isSymbolicLink(base) || Files.isSymbolicLink(directory) || Files.isSymbolicLink(file)
                || Files.exists(directory, LinkOption.NOFOLLOW_LINKS) && !Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS)) {
            throw new ApiException(HttpStatus.CONFLICT, "skill_workflow_unsafe", "步骤台账路径不安全，已拒绝读写");
        }
        return file;
    }

    private static ApiException corrupt() {
        return new ApiException(HttpStatus.CONFLICT, "skill_workflow_corrupt", "步骤台账已损坏，请核对 .fengmotion/skill-workflow.json 后再继续");
    }
}
