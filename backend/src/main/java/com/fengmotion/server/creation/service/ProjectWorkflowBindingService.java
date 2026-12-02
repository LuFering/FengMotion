package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.skill.service.BuiltinSkills;
import com.fengmotion.server.skill.service.SkillCatalog;
import com.fengmotion.server.skill.store.SkillPackageRepository;

/** 项目默认工作流的独立凭据；绑定和解绑只改变默认选择，不启动制作或改写已有工程。 */
@Service
public class ProjectWorkflowBindingService {
    static final Path FILE = Path.of(".fengmotion", "workflow-binding.json");
    private static final long MAX_BYTES = 32 * 1024;
    private static final ObjectMapper JSON = new ObjectMapper();

    private final ProjectRepository projects;
    private final SkillCatalog catalog;
    private final SkillPackageRepository packages;
    private final LocalStateStore documents;
    private final ProjectOperationLock operations;
    private final CreationJobs jobs;
    private final ObjectMapper json;
    private final BuiltinSkills builtins;
    private final Path packageRoot;
    private com.fengmotion.server.skill.service.SkillIntegrationService integrations;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    public void setIntegrations(com.fengmotion.server.skill.service.SkillIntegrationService service){integrations=service;}

    public ProjectWorkflowBindingService(ProjectRepository projects, SkillCatalog catalog, SkillPackageRepository packages,
            LocalStateStore documents, ProjectOperationLock operations, CreationJobs jobs, ObjectMapper json,
            BuiltinSkills builtins,
            @Value("${fengmotion.skill-packages.root:${fengmotion.data-dir}/skill-packages}") String packageRoot) {
        this.projects = projects;
        this.catalog = catalog;
        this.packages = packages;
        this.documents = documents;
        this.operations = operations;
        this.jobs = jobs;
        this.json = json;
        this.builtins = builtins;
        this.packageRoot = Path.of(packageRoot).toAbsolutePath().normalize();
    }

    public record Request(String workflowId, String workflowName, String skillId) { }

    /** 项目尚未绑定步骤工作流、但已选用多步外部视频技能时的轻量候选信息（只读）。 */
    public record CandidateSkill(String skillId, String skillName, int stepCount, long integrationRevision, boolean ready, String reason) { }

    /** available 每次读取重新核对；其余字段是绑定时由已保存工作流和 catalog 确认的来源快照。 */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Binding(String workflowId, String workflowName, String skillId, String name, String source,
                          String commitSha, String skillPath, String packageId, String boundAt,
                          boolean available, String unavailableReason, Long integrationRevision) {
        public Binding(String workflowId,String workflowName,String skillId,String name,String source,String commitSha,String skillPath,String packageId,String boundAt,boolean available,String unavailableReason){
            this(workflowId,workflowName,skillId,name,source,commitSha,skillPath,packageId,boundAt,available,unavailableReason,null);
        }
        Binding availability(boolean usable, String reason) {
            return new Binding(workflowId, workflowName, skillId, name, source, commitSha, skillPath, packageId,
                    boundAt, usable, reason,integrationRevision);
        }
    }

    public Binding read(String projectId) {
        try (var activity = operations.participate(projectId)) {
            return readStored(requireRoot(projectId)).map(binding -> availability(projectId, binding)).orElse(null);
        }
    }

    /**
     * 只读探测：当项目尚未绑定步骤工作流时，查看是否已选用某外部多步视频技能（优先入参，否则读 .fengmotion/skill-choice.json），
     * 供工作台决定是否展示「进入导演分步工作流」入口，不写磁盘、不触发制作。
     */
    public Optional<CandidateSkill> candidateSkill(String projectId, String requestedSkillId) {
        try (var activity = operations.participate(projectId)) {
            Path root = requireRoot(projectId);
            if (readStored(root).isPresent()) return Optional.empty();
            String skillId = (requestedSkillId != null && !requestedSkillId.isBlank())
                    ? requestedSkillId.strip() : readChosenSkillId(root).orElse(null);
            if (skillId == null || !SkillCatalog.validId(skillId)) return Optional.empty();
            var skillOpt = catalog.find(skillId);
            if (skillOpt.isEmpty()) return Optional.empty();
            var skill = skillOpt.get();
            if (skill.builtin() || !skill.enabled() || integrations == null) return Optional.empty();
            try {
                var desc = integrations.read(skill.id());
                if (desc == null || !"video".equals(desc.spec().path("purpose").asText())) return Optional.empty();
                int steps = desc.spec().path("steps").isArray() ? desc.spec().path("steps").size() : 0;
                if (steps < 2) return Optional.empty();
                boolean ready = "checked".equals(desc.status()) && desc.executionReady();
                String reason = ready ? null : "该技能的接入说明尚未通过运行条件检查";
                return Optional.of(new CandidateSkill(skill.id(), skill.name(), steps, desc.revision(), ready, reason));
            } catch (RuntimeException ignored) {
                return Optional.empty();
            }
        }
    }

    /**
     * 在工作台直接按技能激活多步工作流：若尚未有对应已保存工作流文档则自动落盘一份同源工作流并写入绑定凭据，
     * 使工作台导演条与左侧「工作流」画布共用同一份真实步骤台账（幂等）。
     */
    public Binding activateSkill(String projectId, String requestedSkillId) {
        operations.acquireIdleConfiguration(projectId);
        try {
            requireIdle(projectId);
            Path root = requireRoot(projectId);
            String skillId = (requestedSkillId != null && !requestedSkillId.isBlank())
                    ? requestedSkillId.strip() : readChosenSkillId(root).orElse(null);
            if (skillId == null || !SkillCatalog.validId(skillId)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "请先选择一个多步视频技能");
            }
            var skill = catalog.find(skillId).orElseThrow(() -> unavailable("来源技能已删除或不存在，请重新选择"));
            requireEnabled(skill);
            requireSkillFiles(skill);
            if (integrations == null) throw unavailable("接入说明服务不可用");
            var currentDesc = integrations.read(skill.id());
            if (currentDesc == null) throw unavailable("该技能还没有接入说明");
            var description = integrations.requireExecutable(skill.id(), currentDesc.revision());
            if (!"video".equals(description.spec().path("purpose").asText())) {
                throw mismatch("辅助技能请通过检索用于制作，不作为项目唯一的步骤流程");
            }
            if (!description.spec().path("steps").isArray() || description.spec().path("steps").isEmpty()) {
                throw mismatch("该技能接入说明未定义可执行步骤");
            }
            Binding previous = readStored(root).orElse(null);
            if (previous != null && skill.id().equals(previous.skillId())
                    && Objects.equals(previous.integrationRevision(), description.revision())) {
                Binding checked = availability(projectId, previous);
                if (checked.available()) return checked;
            }
            // 复用本项目下已有的同源同修订工作流，没有则创建一份真实工作流文档，确保工作流画布与工作台完全同源。
            String workflowId = null;
            String workflowName = skill.name() + "工作流";
            for (var doc : documents.list("workflow", projectId, 200)) {
                if (doc.deleted()) continue;
                JsonNode wf = doc.data();
                if (skill.id().equals(wf.path("sourceSkillId").asText())
                        && Objects.equals(description.revision(), integrationRevisionOrNull(wf))
                        && skill.commitSha().equals(wf.path("sourceSkillMeta").path("commitSha").asText())) {
                    workflowId = doc.id();
                    String existingName = wf.path("name").asText("").strip();
                    if (!existingName.isBlank()) workflowName = existingName;
                    break;
                }
            }
            if (workflowId == null) {
                workflowId = "wf-skill-" + UUID.randomUUID();
                var wfNode = json.createObjectNode();
                wfNode.put("id", workflowId);
                wfNode.put("name", workflowName);
                wfNode.put("description", "由工作台按来源技能「" + skill.name() + "」接入步骤自动建立");
                wfNode.put("projectId", projectId);
                wfNode.put("sourceSkillId", skill.id());
                wfNode.put("sourceIntegrationRevision", description.revision());
                var meta = wfNode.putObject("sourceSkillMeta");
                meta.put("packageId", skill.packageId());
                meta.put("source", skill.source());
                meta.put("commitSha", skill.commitSha());
                meta.put("skillPath", skill.skillPath());
                wfNode.put("updatedAt", Instant.now().toString());
                documents.put("workflow", workflowId, projectId, 0, wfNode, false);
            }
            Binding next = new Binding(workflowId, workflowName, skill.id(), skill.name(), skill.source(),
                    skill.commitSha(), skill.skillPath(), skill.packageId(), Instant.now().toString(),
                    true, null, description.revision());
            write(root, next);
            return next;
        } finally {
            operations.release(projectId);
        }
    }

    /**
     * 按所选技能统一同步项目工作流绑定（幂等）：
     * - 选中外部多步视频技能（已通过接入检查）：绑定其同源步骤工作流；
     * - 选中内置技能或其他已启用视频技能：绑定对应同源工作流文档（integrationRevision 为 null）；
     * - 未选技能（null / auto / none）：解绑技能工作流，使项目切回通用工作流。
     *
     * <p>与显式管理页的 {@link #put}/{@link #delete} 不同，本方法在用户发送消息时同步调用：
     * 1) 若目标绑定与当前完全一致，只读核验后直接返回，不触发写锁；
     * 2) 确实需要切换时仅要求当前无在途创作/出片/工作台作业（{@code operations.acquire} + {@code requireIdle}），
     *    不因工作台开着实时预览或并发 GET 轮询（{@code participate}）而误报 409。</p>
     */
    public Binding syncBySkill(String projectId, String requestedSkillId) {
        String normalized = requestedSkillId == null ? "" : requestedSkillId.strip();
        boolean clear = normalized.isEmpty() || "auto".equals(normalized) || "none".equals(normalized);
        if (clear) {
            try (var activity = operations.participate(projectId)) {
                if (readStored(requireRoot(projectId)).isEmpty()) return null;
            }
            operations.acquire(projectId);
            try {
                requireIdle(projectId);
                Path root = requireRoot(projectId);
                Files.deleteIfExists(safeFile(root));
                return null;
            } catch (IOException failure) {
                throw persistence(failure);
            } finally {
                operations.release(projectId);
            }
        }
        if (!SkillCatalog.validId(normalized)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "所选技能标识无效");
        }
        var skill = catalog.find(normalized).orElseThrow(() -> unavailable("来源技能已删除或不存在，请重新选择"));
        requireEnabled(skill);
        requireSkillFiles(skill);
        Long integrationRevision = null;
        if (!skill.builtin() && integrations != null) {
            var currentDesc = integrations.read(skill.id());
            if (currentDesc != null && "checked".equals(currentDesc.status()) && currentDesc.executionReady()) {
                String purpose = currentDesc.spec().path("purpose").asText("");
                if (!"video".equals(purpose)) {
                    throw mismatch("辅助技能请通过检索用于制作，不作为项目唯一的工作流");
                }
                integrationRevision = currentDesc.revision();
            }
        }
        // 已绑定到同一技能与修订：只读复用，不抢写锁
        try (var activity = operations.participate(projectId)) {
            Path root = requireRoot(projectId);
            Binding previous = readStored(root).orElse(null);
            if (previous != null && skill.id().equals(previous.skillId())
                    && Objects.equals(previous.integrationRevision(), integrationRevision)) {
                Binding checked = availability(projectId, previous);
                if (checked.available()) return checked;
            }
        }
        operations.acquire(projectId);
        try {
            requireIdle(projectId);
            Path root = requireRoot(projectId);
            Binding previous = readStored(root).orElse(null);
            if (previous != null && skill.id().equals(previous.skillId())
                    && Objects.equals(previous.integrationRevision(), integrationRevision)) {
                Binding checked = availability(projectId, previous);
                if (checked.available()) return checked;
            }
            String workflowId = null;
            String workflowName = skill.name() + "工作流";
            for (var doc : documents.list("workflow", projectId, 200)) {
                if (doc.deleted()) continue;
                JsonNode wf = doc.data();
                if (skill.id().equals(wf.path("sourceSkillId").asText())
                        && Objects.equals(integrationRevision, integrationRevisionOrNull(wf))
                        && skill.commitSha().equals(wf.path("sourceSkillMeta").path("commitSha").asText())) {
                    workflowId = doc.id();
                    String existingName = wf.path("name").asText("").strip();
                    if (!existingName.isBlank()) workflowName = existingName;
                    break;
                }
            }
            if (workflowId == null) {
                workflowId = "wf-skill-" + UUID.randomUUID();
                var wfNode = json.createObjectNode();
                wfNode.put("id", workflowId);
                wfNode.put("name", workflowName);
                wfNode.put("description", "按所选技能「" + skill.name() + "」自动绑定的工作流");
                wfNode.put("projectId", projectId);
                wfNode.put("sourceSkillId", skill.id());
                if (integrationRevision != null) wfNode.put("sourceIntegrationRevision", integrationRevision);
                var meta = wfNode.putObject("sourceSkillMeta");
                meta.put("packageId", skill.packageId());
                meta.put("source", skill.source());
                meta.put("commitSha", skill.commitSha());
                meta.put("skillPath", skill.skillPath());
                wfNode.put("updatedAt", Instant.now().toString());
                documents.put("workflow", workflowId, projectId, 0, wfNode, false);
            }
            Binding next = new Binding(workflowId, workflowName, skill.id(), skill.name(), skill.source(),
                    skill.commitSha(), skill.skillPath(), skill.packageId(), Instant.now().toString(),
                    true, null, integrationRevision);
            write(root, next);
            return next;
        } finally {
            operations.release(projectId);
        }
    }

    private static Long integrationRevisionOrNull(JsonNode workflow) {
        JsonNode value = workflow.path("sourceIntegrationRevision");
        return value.isIntegralNumber() && value.canConvertToLong() && value.asLong() >= 1 ? value.asLong() : null;
    }

    private static Optional<String> readChosenSkillId(Path root) {
        Path file = root.resolve(".fengmotion").resolve("skill-choice.json");
        try {
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(file) || Files.size(file) > 8192) {
                return Optional.empty();
            }
            JsonNode node = JSON.readTree(Files.readString(file));
            String id = node.path("skillId").asText("").strip();
            return id.isBlank() ? Optional.empty() : Optional.of(id);
        } catch (IOException | RuntimeException ignored) {
            return Optional.empty();
        }
    }

    public Binding put(String projectId, Request request) {
        validate(request);
        operations.acquireIdleConfiguration(projectId);
        try {
            requireIdle(projectId);
            Path root = requireRoot(projectId);
            var skill = catalog.find(request.skillId()).orElseThrow(() -> unavailable("来源技能已删除或不存在，请重新选择工作流"));
            requireEnabled(skill);
            requireSkillFiles(skill);
            var workflow = requireWorkflow(projectId, request.workflowId(), skill);
            Long integrationRevision=integrationRevision(workflow);
            if(integrationRevision!=null){
                if(integrations==null)throw unavailable("接入说明服务不可用");
                var description=integrations.requireExecutable(skill.id(),integrationRevision);
                if(!"video".equals(description.spec().path("purpose").asText()))throw mismatch("辅助技能请通过检索用于制作，不作为项目唯一的出片流程");
            }
            String workflowName = workflow.path("name").asText("").strip();
            if (!text(workflowName, 200)) throw mismatch("已保存的工作流没有有效名称，请重新保存后再绑定");

            Binding previous = readStored(root).orElse(null);
            Binding next = new Binding(request.workflowId(), workflowName, skill.id(), skill.name(), skill.source(),
                    skill.commitSha(), skill.skillPath(), skill.packageId(), Instant.now().toString(), true, null,integrationRevision);
            // 同一请求重试保持原凭据和时间；刷新也不会重复改变项目默认值。
            if (previous != null && sameBinding(previous, next)) return previous.availability(true, null);
            write(root, next);
            return next;
        } finally {
            operations.release(projectId);
        }
    }

    public void delete(String projectId) {
        operations.acquireIdleConfiguration(projectId);
        try {
            requireIdle(projectId);
            Path root = requireRoot(projectId);
            Path file = safeFile(root);
            Files.deleteIfExists(file);
        } catch (IOException failure) {
            throw persistence(failure);
        } finally {
            operations.release(projectId);
        }
    }

    private Binding availability(String projectId, Binding binding) {
        try {
            var skill = requireCatalogSkill(binding, catalog);
            requireSkillFiles(skill);
            var workflow=requireWorkflow(projectId, binding.workflowId(), skill);
            if(!Objects.equals(binding.integrationRevision(),integrationRevision(workflow)))throw mismatch("工作流接入说明已改变，请重新应用到项目");
            if(binding.integrationRevision()!=null){if(integrations==null)throw unavailable("接入说明服务不可用");integrations.requireExecutable(skill.id(),binding.integrationRevision());}
            return binding.availability(true, null);
        } catch (ApiException failure) {
            return binding.availability(false, failure.getMessage());
        } catch (RuntimeException failure) {
            return binding.availability(false, "来源技能暂时无法核对，请重试或更换项目工作流");
        }
    }

    /** 制作入口再次核对工作流仍存在并属于本项目；服务懒加载避免与 CreationJobs 形成装配环。 */
    public void requireForCreation(String projectId, Path root) {
        var binding = readStored(root).orElse(null);
        if (binding == null) return;
        Binding checked = availability(projectId, binding);
        if (!checked.available()) throw unavailable(checked.unavailableReason());
    }

    private void requireIdle(String projectId) {
        if (jobs.hasActive(projectId)) throw busy();
        // 覆盖已排队、尚未取得源码操作锁的出片与工作台任务；不触发任务恢复或执行。
        for (String namespace : List.of("creation-request", "source-render-request", "workbench-job")) {
            for (var document : documents.list(namespace, projectId, 200)) {
                if (List.of("accepted", "queued", "running").contains(document.data().path("state").asText())) throw busy();
            }
        }
    }

    private JsonNode requireWorkflow(String projectId, String workflowId, SkillCatalog.AvailableSkill skill) {
        var document = documents.find("workflow", workflowId).filter(item -> !item.deleted()).orElseThrow(() ->
                new ApiException(HttpStatus.CONFLICT, "workflow_not_synced", "工作流还没有同步到本机，请保存并等待同步完成后重试绑定"));
        JsonNode workflow = document.data();
        if (!Objects.equals(projectId, document.projectId()) || !workflowId.equals(workflow.path("id").asText())
                || !projectId.equals(workflow.path("projectId").asText())) {
            throw mismatch("工作流不属于这个项目，请重新保存后再绑定");
        }
        JsonNode source = workflow.path("sourceSkillMeta");
        if (!skill.id().equals(workflow.path("sourceSkillId").asText())
                || !skill.packageId().equals(source.path("packageId").asText())
                || !skill.source().equals(source.path("source").asText())
                || !skill.commitSha().equals(source.path("commitSha").asText())
                || !skill.skillPath().equals(source.path("skillPath").asText())) {
            throw mismatch("已保存的工作流与来源技能不一致，请等待最新工作流同步后重试");
        }
        return workflow;
    }

    private static Long integrationRevision(JsonNode workflow){
        JsonNode value=workflow.path("sourceIntegrationRevision");if(value.isMissingNode()||value.isNull())return null;
        if(!value.isIntegralNumber()||!value.canConvertToLong()||value.asLong()<1)throw mismatch("工作流接入修订号无效");return value.asLong();
    }

    private void requireSkillFiles(SkillCatalog.AvailableSkill skill) {
        if (skill.builtin()) {
            boolean present = builtins != null && builtins.entries().stream()
                    .anyMatch(entry -> entry.skillPath().equals(skill.skillPath()) && entry.files().containsKey("SKILL.md"));
            if (!present) throw unavailable("绑定的内置技能原文不可用，请修复安装或更换项目工作流");
            return;
        }
        var pkg = packages.findById(skill.packageId()).orElseThrow(() -> unavailable("绑定的来源技能包已删除，请重新导入或更换项目工作流"));
        try {
            if (pkg.rootDir() == null) throw unavailable("来源技能目录不存在，请重新导入技能包");
            Path root = Path.of(pkg.rootDir()).toAbsolutePath().normalize();
            if (!root.startsWith(packageRoot) || !Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)
                    || !root.toRealPath().startsWith(packageRoot.toRealPath())) throw unavailable("来源技能目录不存在或不安全，请重新导入技能包");
            Path relative = relativeSkillPath(skill.skillPath());
            Path entry = root.resolve(relative).normalize();
            Path current = root;
            for (Path part : relative) {
                current = current.resolve(part);
                if (Files.isSymbolicLink(current)) throw unavailable("来源技能路径包含符号链接，请重新导入技能包");
            }
            if (!entry.startsWith(root) || !Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS)
                    || !Files.isReadable(entry) || !entry.toRealPath().startsWith(root.toRealPath())) {
                throw unavailable("来源技能的完整 SKILL.md 路径不存在或不可读，请重新导入技能包");
            }
        } catch (IOException | IllegalArgumentException failure) {
            throw unavailable("来源技能的完整 SKILL.md 路径不存在或不安全，请重新导入技能包");
        }
    }

    /** 源码创作与旧预设均读同一个文件；损坏或不安全的凭据不能被当成“没有绑定”。 */
    public static Optional<Binding> readStored(Path root) {
        if (root == null) return Optional.empty();
        Path file = safeFile(root);
        if (!Files.exists(file, LinkOption.NOFOLLOW_LINKS)) return Optional.empty();
        try {
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > MAX_BYTES) throw corrupt();
            JsonNode data = JSON.reader().with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS,
                    com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY).readTree(Files.readString(file));
            Binding binding = JSON.treeToValue(data, Binding.class);
            if (binding == null || !text(binding.workflowId(), 200) || !text(binding.workflowName(), 200)
                    || !SkillCatalog.validId(binding.skillId()) || !text(binding.name(), 400)
                    || !text(binding.source(), 400) || !text(binding.commitSha(), 200) || !text(binding.packageId(), 200)
                    || !binding.skillId().startsWith(binding.packageId() + ".")) throw corrupt();
            relativeSkillPath(binding.skillPath());
            Instant.parse(binding.boundAt());
            return Optional.of(binding.availability(true, null));
        } catch (IOException | RuntimeException failure) {
            if (failure instanceof ApiException api) throw api;
            throw corrupt();
        }
    }

    static SkillCatalog.AvailableSkill requireCatalogSkill(Binding binding, SkillCatalog catalog) {
        if (catalog == null) throw unavailable("技能清单不可用，无法执行已绑定的工作流");
        SkillCatalog.AvailableSkill skill;
        try {
            skill = catalog.find(binding.skillId()).orElseThrow(() -> unavailable("绑定的来源技能已删除或不存在，请重新导入或更换项目工作流"));
        } catch (ApiException failure) {
            throw failure;
        } catch (RuntimeException failure) {
            throw unavailable("技能清单暂时不可用，无法执行已绑定的工作流，请重试");
        }
        requireEnabled(skill);
        if (!Objects.equals(binding.packageId(), skill.packageId()) || !Objects.equals(binding.source(), skill.source())
                || !Objects.equals(binding.commitSha(), skill.commitSha()) || !Objects.equals(binding.skillPath(), skill.skillPath())) {
            throw unavailable("绑定的来源技能已发生变化，请重新确认并绑定工作流");
        }
        return skill;
    }

    private static void requireEnabled(SkillCatalog.AvailableSkill skill) {
        if (!skill.enabled()) throw unavailable("绑定的来源技能已停用，请重新启用或更换项目工作流");
    }

    private Path requireRoot(String projectId) {
        var project = projects.findById(projectId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
        if (project.rootPath() == null || project.rootPath().isBlank()) throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "项目还没有目录");
        Path root = Path.of(project.rootPath()).toAbsolutePath().normalize();
        if (!Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "项目目录不存在或不安全");
        return root;
    }

    private static Path safeFile(Path projectRoot) {
        Path root = projectRoot.toAbsolutePath().normalize();
        Path directory = root.resolve(FILE.getParent());
        Path file = root.resolve(FILE);
        if (Files.isSymbolicLink(root) || Files.isSymbolicLink(directory) || Files.isSymbolicLink(file)
                || Files.exists(directory, LinkOption.NOFOLLOW_LINKS) && !Files.isDirectory(directory, LinkOption.NOFOLLOW_LINKS)) {
            throw new ApiException(HttpStatus.CONFLICT, "workflow_binding_unsafe", "工作流绑定路径不安全，已拒绝读写");
        }
        return file;
    }

    private void write(Path root, Binding binding) {
        Path file = safeFile(root);
        Path temp = null;
        try {
            Files.createDirectories(file.getParent());
            safeFile(root);
            temp = Files.createTempFile(file.getParent(), ".workflow-binding-" + UUID.randomUUID() + "-", ".tmp");
            // availability 是当前运行态，不持久化成可伪装成功的事实。
            var data = json.valueToTree(binding);
            ((com.fasterxml.jackson.databind.node.ObjectNode) data).remove(List.of("available", "unavailableReason"));
            Files.writeString(temp, json.writerWithDefaultPrettyPrinter().writeValueAsString(data), StandardCharsets.UTF_8);
            safeFile(root);
            // 文件系统不支持原子替换时明确失败；不降级成可能留下半截凭据的覆盖写。
            Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException failure) {
            throw persistence(failure);
        } finally {
            if (temp != null) {
                try { Files.deleteIfExists(temp); } catch (IOException ignored) { }
            }
        }
    }

    private static Path relativeSkillPath(String value) {
        if (!text(value, 2000) || value.contains("\\")) throw corrupt();
        Path path = Path.of(value);
        if (path.isAbsolute() || !path.normalize().equals(path) || path.getNameCount() == 0) throw corrupt();
        for (Path part : path) if (part.toString().equals("..") || part.toString().equals(".")) throw corrupt();
        if (!path.getFileName().toString().equalsIgnoreCase("SKILL.md")) throw corrupt();
        return path;
    }

    private static void validate(Request request) {
        if (request == null || !text(request.workflowId(), 200) || !text(request.workflowName(), 200)
                || !SkillCatalog.validId(request.skillId())) throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "工作流名称、身份或来源技能无效");
    }

    private static boolean text(String value, int max) {
        return value != null && !value.isBlank() && value.length() <= max && value.indexOf('\0') < 0;
    }

    private static boolean sameBinding(Binding a, Binding b) {
        return Objects.equals(a.integrationRevision(),b.integrationRevision()) && a.workflowId().equals(b.workflowId()) && a.workflowName().equals(b.workflowName())
                && a.skillId().equals(b.skillId()) && a.name().equals(b.name()) && a.source().equals(b.source())
                && a.commitSha().equals(b.commitSha()) && a.skillPath().equals(b.skillPath()) && a.packageId().equals(b.packageId());
    }

    static ApiException unavailable(String message) {
        return new ApiException(HttpStatus.CONFLICT, "workflow_binding_unavailable", message);
    }

    private static ApiException mismatch(String message) {
        return new ApiException(HttpStatus.CONFLICT, "workflow_binding_mismatch", message);
    }

    private static ApiException corrupt() {
        return new ApiException(HttpStatus.CONFLICT, "workflow_binding_corrupt", "项目的工作流绑定凭据损坏，请明确解绑或重新选择工作流");
    }

    private static ApiException busy() {
        return new ApiException(HttpStatus.CONFLICT, "project_busy", "项目仍有制作、出片或工作台任务，请等本轮结束后再更换工作流");
    }

    private static ApiException persistence(IOException failure) {
        return new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "workflow_binding_write_failed", "工作流绑定未能保存，请重试");
    }
}
