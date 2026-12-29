package com.fengmotion.server.creation.service;

import com.fengmotion.server.creation.store.CreationProgressStore;
import com.fengmotion.server.harness.client.ApprovalHandler;
import com.fengmotion.server.harness.client.DshDirectTextModel;
import com.fengmotion.server.harness.domain.PermissionMode;
import com.fengmotion.server.harness.client.CodexTurnTools;
import com.fengmotion.server.project.service.ProjectEnvironmentService;
import com.fengmotion.server.project.service.ProjectFilmConfig;
import com.fengmotion.server.project.service.ProjectSourceFingerprint;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.harness.client.DshLauncher;
import com.fengmotion.server.harness.client.DshProcess;
import com.fengmotion.server.harness.client.DshSdkSession;
import com.fengmotion.server.harness.config.HarnessProperties;
import com.fengmotion.server.harness.domain.HarnessEngine;
import com.fengmotion.server.harness.service.HarnessService;
import com.fasterxml.jackson.databind.ObjectMapper;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * 让创作 agent 在项目目录里改 Remotion 工程。
 *
 * <p><strong>它做什么、不做什么</strong>：agent 读 {@code prompt.original.md} 与
 * {@code corrections.md}，改 {@code src/} 里的源码，使画面符合要求。
 * <strong>渲染由后端做</strong>，不由 agent 调接口 —— 渲染是受控操作
 * （超时、进程清理、产物登记），交给模型自己调用会把这三件事都变成不可控。</p>
 *
 * <p><strong>工作目录就是项目目录</strong>：agent 通过 DSH 的 {@code cwd} 落在项目里，
 * 这样它看到的就是真实文件（含自动加载的 {@code AGENTS.md} 项目指引），
 * 不需要我们把文件内容再抄进 prompt —— 抄一份就等于有两份事实。</p>
 *
 * <p><strong>这一轮没有进程/网络隔离</strong>：agent 写的代码以当前用户权限运行。
 * 所以这里只做「让它改文件」，不主动要求它执行任意命令；
 * 真正的隔离手段到位之前，不要把「禁止联网」当成本轮已实现的事实。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class CreateAgentRunner {

    private final CreationReferenceService references;
    private final DshLauncher launcher;
    private final com.fengmotion.server.harness.client.NativeHarnesses nativeHarnesses;
    private final com.fengmotion.server.harness.service.HarnessService harnesses;
    private final ThreadLocal<com.fengmotion.server.harness.client.NativeHarnesses.Selection> selection = new ThreadLocal<>();
    private final HarnessProperties properties;
    private final ObjectMapper json;
    private final CreationProgressStore progressStore;
    private final com.fengmotion.server.creation.store.CreationTaskStore creationTasks;
    /** DSH 热进程会话池（可选注入，便于旧单测直接构造 CreateAgentRunner）。 */
    private com.fengmotion.server.harness.client.DshSessionPool sessionPool;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setSessionPool(com.fengmotion.server.harness.client.DshSessionPool sessionPool) {
        this.sessionPool = sessionPool;
    }
    /** 本线程这一轮创作的阶段回写；不属于创作作业（如单测直接调用）时为 null。 */
    private final ThreadLocal<java.util.function.Consumer<String>> phaseSink = new ThreadLocal<>();
    /** 本线程这一轮创作的思考/工具过程记录器；不属于创作作业时为 null。 */
    private final ThreadLocal<ActivitySink> activitySink = new ThreadLocal<>();
    /** 本线程持久原生会话上下文（由 SourceDraftService 在自然对话创作时注入）；为 null 时沿用无状态单次会话。 */
    private final ThreadLocal<PersistentSession> persistentSession = new ThreadLocal<>();
    /** 本线程正在执行的创作 requestId，用于把底层引擎进程登记进 ActiveProcessRegistry 支持真中断。 */
    private final ThreadLocal<String> currentRequestId = new ThreadLocal<>();
    /** 本线程是否为只提问 / Plan（只读）模式：透传给原生引擎 readOnlyPlan，跳过 prompt.original.md 强校验与写盘。 */
    private final ThreadLocal<Boolean> readOnlyTurn = new ThreadLocal<>();
    /** 本线程这一轮用户是否选了「不用技能」：外围检索不再召回技能，免得把技能流程从检索里拉回来。 */
    private final ThreadLocal<Boolean> skillsOffTurn = new ThreadLocal<>();

    public record PersistentSession(Path projectRoot, String chatSessionId, String resumePrompt, CodexTurnTools tools) {
        public PersistentSession(Path root, String sessionId, String prompt) { this(root, sessionId, prompt, null); }
    }

    /** 在本线程执行期间启用或关闭只读 Plan 模式（对标 T3 Code interactionMode=plan）。 */
    public <T> T withReadOnly(boolean readOnly, java.util.function.Supplier<T> body) {
        readOnlyTurn.set(readOnly);
        try {
            return body.get();
        } finally {
            readOnlyTurn.remove();
        }
    }

    /** 标记本线程这一轮是否不用技能（{@link SkillBrief.Mode#NONE}）；调用方在本轮结束后传 false 清掉。 */
    public void markSkillsOff(boolean skillsOff) {
        if (skillsOff) skillsOffTurn.set(true);
        else skillsOffTurn.remove();
    }

    /**
     * 在本线程执行期间绑定持久原生会话上下文，使 DSH / Claude Code / Codex 在同一对话内跨轮原生 resume。
     */
    public <T> T withPersistentSession(Path projectRoot, String chatSessionId, String resumePrompt,
                                       java.util.function.Supplier<T> body) {
        return withPersistentSession(projectRoot, chatSessionId, resumePrompt, null, body);
    }

    <T> T withPersistentSession(Path projectRoot, String chatSessionId, String resumePrompt,
                                CodexTurnTools tools, java.util.function.Supplier<T> body) {
        if (projectRoot == null || chatSessionId == null || chatSessionId.isBlank()) {
            return body.get();
        }
        persistentSession.set(new PersistentSession(projectRoot.toAbsolutePath().normalize(), chatSessionId, resumePrompt, tools));
        try {
            return body.get();
        } finally {
            persistentSession.remove();
        }
    }

    interface ActivitySink {
        default ApprovalHandler approvals() { return null; }
        void onThinking(String text);
        void onToolCall(String callId, String name, String arguments);
        void onToolResult(String callId, boolean isError);
        default void onDiagnostic(String kind, String detail) { }
        default void onUsage(DshSdkSession.Listener.TokenUsage usage) { }
        default void onContextUsed(long tokens) { }
        default void onContextWindow(long contextWindow) { }
    }

    /**
     * 还没有任何源码时的指纹。
     *
     * <p>新建工程在 agent 动手前根本没有 {@code src/}。这时指纹是一个确定的「空」值，
     * 而不是「读取失败」—— 否则 agent 从零建出整个工程也会被判成「没有改动」。</p>
     */

    /**
     * agent 单次创作总时长上限（秒）。
     *
     * <p>0 或负数表示不设总时长硬上限（复杂外部技能与多轮自检不再被 20 分钟硬切，
     * 仍随时响应用户手动停止）；需要硬上限时可通过 {@code FENGMOTION_AGENT_TIMEOUT} 配置正整数秒数。</p>
     */
    @Value("${fengmotion.workflow.agent-timeout-seconds:0}")
    private long timeoutSeconds;

    private Duration agentTimeout() {
        return timeoutSeconds > 0 ? Duration.ofSeconds(timeoutSeconds) : null;
    }

    /**
     * 让 agent 按需求与纠正修改项目工程。
     *
     * @param projectRoot 项目根目录（agent 的工作目录）
     * @param intent      这一轮要做什么；null 表示按现有需求与纠正自主推进
     * @return 结果摘要
     */
    public void validateSelection(com.fengmotion.server.harness.client.NativeHarnesses.Selection selected) {
        if (selected == null) return;
        try {
            if (selected.nativeEngine()) nativeHarnesses.validate(selected);
            else {
                if (!harnesses.isAvailable()) throw new IllegalArgumentException("DeepSeek Harness 不可用");
                HarnessService.requireSelection(harnesses.listModels(HarnessService.DSH_ID),
                        selected.model() == null ? properties.getModel() : selected.model(), selected.reasoningEffort(), false);
            }
        } catch (IllegalArgumentException failure) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", failure.getMessage());
        }
    }

    public AgentOutcome run(Path projectRoot, String intent, ResourceContextBuilder.ResourceContext resources) {
        return run(projectRoot, intent, resources, null);
    }

    public AgentOutcome run(Path projectRoot, String intent, ResourceContextBuilder.ResourceContext resources, String previewImage) {
        return run(projectRoot, intent, resources, previewImage, ignored -> { });
    }

    public AgentOutcome run(Path root, String intent, ResourceContextBuilder.ResourceContext resources, String image,
                            String projectId, String sessionId, String requestId,
                            com.fengmotion.server.harness.client.NativeHarnesses.Selection selected) {
        selection.set(selected);
        try { return run(root, intent, resources, image, projectId, sessionId, requestId); }
        finally { selection.remove(); }
    }

    public AgentOutcome run(Path projectRoot, String intent, ResourceContextBuilder.ResourceContext resources, String previewImage,
                            String projectId, String sessionId, String requestId) {
        progressStore.begin(projectId, sessionId, requestId);
        phaseSink.set(phaseWriter(requestId));
        activitySink.set(activityWriter(projectId, requestId));
        currentRequestId.set(requestId);
        CreationProgressFrames.register(requestId, projectRoot);
        try {
            return run(projectRoot, intent, resources, previewImage, text -> progressStore.append(projectId, requestId, text));
        } finally {
            CreationProgressFrames.release(requestId);
            currentRequestId.remove();
            activitySink.remove();
            phaseSink.remove();
            progressStore.finish(projectId, requestId);
        }
    }

    AgentOutcome runShotFilm(Path root, String intent, ResourceContextBuilder.ResourceContext resources, String image,
                             String projectId, String sessionId, String requestId,
                             com.fengmotion.server.harness.client.NativeHarnesses.Selection selected) {
        selection.set(selected);
        progressStore.begin(projectId, sessionId, requestId);
        phaseSink.set(phaseWriter(requestId));
        activitySink.set(activityWriter(projectId, requestId));
        currentRequestId.set(requestId);
        CreationProgressFrames.register(requestId, root);
        try {
            return run(root, intent, resources, image, text -> progressStore.append(projectId, requestId, text), true);
        } finally {
            CreationProgressFrames.release(requestId);
            currentRequestId.remove();
            activitySink.remove();
            phaseSink.remove();
            progressStore.finish(projectId, requestId);
            selection.remove();
        }
    }

    public AgentOutcome run(Path projectRoot, String intent, ResourceContextBuilder.ResourceContext resources, String previewImage,
                            java.util.function.Consumer<String> onProgress) {
        return run(projectRoot, intent, resources, previewImage, onProgress, false);
    }

    private AgentOutcome run(Path projectRoot, String intent, ResourceContextBuilder.ResourceContext resources, String previewImage,
                             java.util.function.Consumer<String> onProgress, boolean shotTimeline) {
        var images = previewImages(previewImage);
        boolean readOnly = Boolean.TRUE.equals(readOnlyTurn.get());
        if (!Files.isDirectory(projectRoot)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "项目目录不存在");
        }
        if (!readOnly && !Files.isRegularFile(projectRoot.resolve("prompt.original.md"))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "workflow_not_initialized",
                    "项目还没有 prompt.original.md：请先写下原始创作需求。");
        }

        /* 对比上一轮 resources-in-use.md，判断本轮资源清单是否未变（供原生持久会话续轮去重，不再每轮重倒 7KB 节拍/歌词）。 */
        boolean resourcesUnchanged = isResourceBriefUnchanged(projectRoot, resources);

        /* 资源清单与已注入环境摘要同时写进项目目录：agent 在会话里能读到，
           下一个人接手（或换个会话再来）也还能看到用户当初指定了什么。
           只塞进这一轮的 prompt，等于这些信息随会话消失。只提问模式不落盘写入项目目录。 */
        if (!readOnly) writeResourceBrief(projectRoot, resources);
        String envBrief = ProjectEnvironmentService.buildPromptBrief(projectRoot);
        boolean envUnchanged = isEnvBriefUnchanged(projectRoot, envBrief);
        if (!readOnly) {
            ProjectEnvironmentService.syncBriefFile(projectRoot);
        }

        /* 动手之前先留一份源码指纹，用来判断这一轮到底有没有改到画面。 */
        String beforeHash = ProjectSourceFingerprint.compute(projectRoot);
        if (beforeHash.startsWith("error:")) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "source_unreadable", "无法读取当前工程，创作尚未开始");
        }

        // 懒加载首轮/回退完整指令：命中原生持久会话续接（DSH / Codex / Claude resume）时跳过昂贵的外部向量检索，
        // 仅在首轮或旧会话失效降级新会话时才调用 references.resolveCandidates 并组装首轮指令。
        // 仅在启用技能且项目根真正存在 skill-guide.md 时才拼 SKILL_GUIDE_STEP；用户选「不用技能」时忽略旧残留，避免引入矛盾约束。
        boolean hasSkillGuide = !Boolean.TRUE.equals(skillsOffTurn.get()) && Files.isRegularFile(projectRoot.resolve("skill-guide.md"));
        boolean externalSkillFlow = isExternalSkillFlow(intent);
        boolean narrationInGuide = com.fengmotion.server.harness.client.DshNarration.inGuide(projectRoot);
        final String[] cachedFull = new String[1];
        java.util.function.Supplier<String> fullInstructionSupplier = () -> {
            if (cachedFull[0] == null) {
                if (readOnly) {
                    String resourceBlock = resources != null && resources.available()
                            ? "\n\n用户本轮指定的参考资源：\n" + resources.description()
                            : "";
                    String envBlock = envBrief.isBlank() ? "" : "\n\n" + envBrief.strip();
                    cachedFull[0] = (intent == null || intent.isBlank() ? "请回答用户的问题。" : intent) + resourceBlock + envBlock;
                } else {
                    // 命中显式外部技能工作流（如 music-mv）时跳过外围语义检索，避免把无关 Remotion/软件宣传片风格塞进提示词串味。
                    String candidates;
                    if (externalSkillFlow) {
                        references.ensureTool(projectRoot);
                        candidates = "";
                    } else {
                        candidates = references.resolveCandidates(projectRoot, intent, Boolean.TRUE.equals(skillsOffTurn.get()));
                    }
                    String built = buildInstruction(intent, resources, candidates, hasSkillGuide, narrationInGuide, shotTimeline);
                    if (!envBrief.isBlank()) {
                        built = built + "\n\n" + envBrief.strip();
                    }
                    // 仅在无外部技能的通用新项目首轮附带克制的对齐提示，不再用正则硬命令压过外部技能自身的流程
                    if (!shotTimeline && !hasSkillGuide && !externalSkillFlow && firstRound(projectRoot, intent)) {
                        built = """
                                这是新项目的第一轮：超过 60 秒的 MV 或长片要一次问清是否上同步歌词/字幕、先做 30 秒样片还是全片。只问未说明的部分。
                                如果用户需求已足够清晰或明确要求直接做，请直接开始制作；
                                如果画幅、时长或核心风格等关键决定缺失且会显著改变成片方向，先用简短提问或结构化提问卡问清再动手。

                                """ + built;
                    }
                    cachedFull[0] = built;
                }
            }
            return cachedFull[0];
        };
        // 续轮只发干净的用户原话与本轮新增/变更资源；环境上下文首次注入或发生变化时下发完整指引，未变化时仅保留单行索引
        String baseResumed = buildResumedInstruction(persistentSession.get(), resources, "", resourcesUnchanged);
        String resumedInstruction = appendEnvToResumedInstruction(baseResumed, envBrief, envUnchanged);
        Instant startedAt = Instant.now();
        var session = persistentSession.get();
        String reply;
        if (session == null || session.tools() == null) {
            reply = ask(projectRoot, fullInstructionSupplier, resumedInstruction, images, onProgress);
        } else {
            boolean codex = "codex".equals(selection.get() == null ? null : selection.get().harness());
            String envAccess = !envBrief.isBlank() && session.tools().supports("env_read")
                    ? "\n可用 env_list(envId,subdir?,maxEntries?)、env_read(envId,relativePath,startLine?,endLine?)、"
                    + "env_search(envId,query,subdir?,maxHits?) 直接核验原件。任务回执附上游需求与证据，建议仅作参考。\n" : "";
            reply = BotToolAdapter.run(json, session.tools(), codex, (instructions, feedback) ->
                    ask(projectRoot, () -> fullInstructionSupplier.get() + envAccess + instructions + feedback,
                            feedback.isEmpty() ? resumedInstruction == null ? null : resumedInstruction + envAccess + instructions
                                    : feedback + envAccess + instructions,
                            feedback.isEmpty() ? images : java.util.List.of(), onProgress), activitySink.get());
        }
        long elapsedMs = Duration.between(startedAt, Instant.now()).toMillis();

        /* 判断 agent 到底动没动工程：没改动就如实说，不要假装完成。
           用户点了一次「让 agent 改」，结果什么都没变，必须能看出来。

           注意：不能只看 src/index.tsx 和 film.config.json 是否存在 ——
           对已有工程，这两个文件本来就在，agent 什么都不做也会「存在」，
           于是旧工程被重渲一遍，用户却以为改好了。所以比内容指纹。 */
        boolean hasEntry = new ProjectFilmConfig(json).tryRead(projectRoot).isPresent();
        boolean hasConfig = Files.isRegularFile(projectRoot.resolve(ProjectFilmConfig.FILE_NAME));
        String afterHash = ProjectSourceFingerprint.compute(projectRoot);
        if (afterHash.startsWith("error:")) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "source_unreadable", "无法读取 agent 修改后的工程，未渲染，请检查项目文件");
        }
        boolean changed = didChange(beforeHash, afterHash);

        log.info("创作 agent 完成：project={} 耗时={}ms entry={} config={} changed={}",
                projectRoot.getFileName(), elapsedMs, hasEntry, hasConfig, changed);
        return new AgentOutcome(reply, elapsedMs, hasEntry, hasConfig, changed, beforeHash, afterHash);
    }

    /**
     * 这一轮是否真的改到了工程。
     *
     * <p>判据是内容指纹变化，而不是「文件存在」。对已有工程，
     * {@code src/index.tsx} 与 {@code film.config.json} 本来就存在，
     * 用存在性判断会把「agent 只提问」记成「已完成」。</p>
     *
     * <p>指纹读取失败（null / error）时返回 false：宁可让用户多点一次，
     * 也不能把没改的东西报成改好了。</p>
     *
     * @param before 动手前指纹
     * @param after  动手后指纹
     * @return 内容真的变了为 true
     */
    static boolean didChange(String before, String after) {
        if (before == null || after == null) return false;
        if (before.startsWith("error:") || after.startsWith("error:")) return false;
        return !before.equals(after);
    }

    /**
     * 这部片的第一轮：还没有源码，也还没有和用户沟通过方向。
     *
     * <p>只有这一轮需要先判断「需求够不够具体」（见 AGENTS.md「先对齐方向」）。已有工程的修改、
     * 或者指令里已经带着此前的方向沟通（用户答过了），都不再提醒 —— 避免一轮轮反复盘问。</p>
     */
    static boolean firstRound(Path projectRoot, String intent) {
        if (Files.isDirectory(projectRoot.resolve("src"))) return false;
        return intent == null || !intent.contains(DirectionContext.HEADING);
    }

    /** 指令里属于用户原话的部分：切掉系统拼接的技能清单、需求清单与工作稿说明。 */
    static String userWords(String instruction) {
        if (instruction == null) return "";
        int cut = instruction.length();
        for (String marker : List.of("\n\n## 可用技能", "\n\n必须满足的具体项", "\n本轮在独立工作稿副本中执行",
                "\n\n本轮仅修改工作稿")) {
            int at = instruction.indexOf(marker);
            if (at >= 0 && at < cut) cut = at;
        }
        return instruction.substring(0, cut);
    }

    /** 项目选用了从 skill 生成的视频类型时追加的一步。优先级规则在指引文件开头也写了一遍，这里再重申。 */
    static final String SKILL_GUIDE_STEP = """
               再读 skill-guide.md：这是本项目选用的视频类型的方法指引，按它的方法做。
               与 prompt.original.md、corrections.md 冲突时，以原文和纠正为准。
               原生 HTML/Canvas/React/GSAP 来源按 AGENTS.md 原生分支保留构建、素材分析和检查脚本；正式出片和版本登记仍由平台完成。
               其他通用映射指引中的外部渲染脚本不要执行，需要检查时用本项目检查入口。
               .fengmotion/skill-sources/ 里的历史组件源码只读；本轮绑定来源和原生页面优先，不得用旧摘要替换它们。
            """;

    /**
     * 真实多轨制作与改稿的统一约束，随首轮指令提供；AGENTS.md 也会写同一套事实。
     *
     * <p>只描述现有 Remotion Sequence 采集与原生 timeline 契约已支持的能力：
     * 不要求空轨或假轨，旧工程不主动迁移，用户主动要求多轨化时只重构不改帧时序。</p>
     */
    static final String MULTITRACK_RULES = """
               多轨规则（工程为 Remotion 或原生网页时；单层简单画面不为凑轨拆假层）：
               - 新制作默认把可独立控制的叠层（背景、主体/角色、前景、图形/卡片、字幕/文字、图片/视频/音频素材）按真实存在的层拆成命名且稳定可辨的轨道：Remotion 用各自同级 `<Sequence name="…" from={…} durationInFrames={…}>`，`name` 用稳定语义名；原生网页用 `window.fengmotionTimeline`（schemaVersion 1、timeUnit seconds、durationSeconds 与 Composition 一致，track/clip 用唯一稳定 id、可辨名称、kind 与真实 start/duration，同轨不重叠，最多 60 轨/400 片段）。不要把无关层全塞进一个大 Sequence 或手写假清单。
               - 只保留真实存在的层：不要求也不生成空轨、空 Sequence、空 clips 或假轨；母带混音不拆假音轨。
               - 旧工程默认不改轨道结构；只有用户主动要求多轨化时才拆分或补声明，且只重构分组与命名，保持原画面内容、总时长、帧时序、叠放顺序与动画不变，不重新卡点。
               - 目标改稿只改指定时间段/区域/JSX 片段，保留其他轨道、叠层、音频、字幕、样式与时间轴不动。
               """;

    /**
     * 组装给 agent 的指令。
     *
     * <p>不重复 {@code AGENTS.md} 里的创作方法 —— 那份文件会被自动加载。
     * 这里只说这一轮要做什么，以及交付判据（入口在哪、配置怎么写）。</p>
     *
     * @param intent        这一轮的意图
     * @param hasSkillGuide 项目里有 skill-guide.md（选用了从 skill 生成的视频类型）
     * @param narrationInGuide 项目 AGENTS.md 已写有交流方式；否则把同一份规则拼进指令兜底
     * @return 指令
     */
    static String buildInstruction(String intent, ResourceContextBuilder.ResourceContext resources,
                                   String candidates, boolean hasSkillGuide, boolean narrationInGuide) {
        return buildInstruction(intent, resources, candidates, hasSkillGuide, narrationInGuide, false);
    }

    static String buildInstruction(String intent, ResourceContextBuilder.ResourceContext resources,
                                   String candidates, boolean hasSkillGuide, boolean narrationInGuide, boolean shotTimeline) {
        String task = (intent == null || intent.isBlank())
                ? "按 prompt.original.md 与 corrections.md 推进这部片子"
                : intent;

        String resourceBlock = resources.available()
                ? """
                用户这次明确指定了下列资源，用途已经写明，**不要自行更改用途**：
                %s

                注意：
                - 「仅参考」的资源不要出现在成片画面里。
                - 参考片只借鉴手法与节奏，不要复用它的画面。
                - 用法不清楚时先问，不要猜。
                """.formatted(resources.description())
                : "";

        boolean externalSkillFlow = isExternalSkillFlow(intent);
        String delivery = (shotTimeline ? """
                2. 这次采用镜头装配试点。这个交付契约优先于 AGENTS.md 或技能中自建入口的旧要求。
                   每个镜头组件放在 src/shots/<sourceId>.tsx，命名导出 Shot，不注册 Composition。
                   镜头内部可自由用 Remotion/React 做图表、动效和排版；用镜头本地帧驱动动画。
                   可共享只读配色、字体与纯数据；不要在镜头内放音频、发网络请求或修改全局样式。
                3. 写 film.config.json，例如：
                   {"format":"shot-timeline-v1","width":1280,"height":720,"fps":30,"shots":[{"id":"intro","sourceId":"chart","label":"咖啡因对比","frames":120},{"id":"end","sourceId":"outro","label":"片尾","frames":90}],"voiceover":"voiceover.wav"}
                   镜头按数组顺序硬切，后端计算起点和总时长并生成入口。id 是唯一实例名，sourceId 对应组件文件，均用小写字母开头及小写数字、下划线或短横线。
                   如有可用旁白，将它独立放在 public/voiceover.wav（也支持 mp3、m4a），让画面节奏对齐旁白；无旁白需求时省略 voiceover。不要伪造配音，如缺少必要素材则先问。
                   不要写 entry、compositionId 或自建总装入口。
                """ : externalSkillFlow ? """
                2. 按所选技能的流程完成真实产出；只有确实缺少必要素材或信息、或需要用户在几个方向中选一个时才停下提问。
                   技能自带画风范例源码（如 `examples/<风格>/scene.html`）时，动手画这种画风前完整读完对应范例，保持同等的代码工艺与画面层次。
                   技能自己的出图、试片、成片与自检脚本照常使用；技能渲染并配好音的成片就是交付物，用户可在工作台直接登记为版本。
                """ : """
                2. 修改 src/ 里的 Remotion 源码，让画面符合要求。可以新增或调整组件。
                3. 确保 src/index.tsx 里 registerRoot 注册了一个 Composition，
                   并在 film.config.json 写清 entry 与 compositionId（两个名字必须与实际一致）。
                """) + (shotTimeline ? "" : MULTITRACK_RULES);
        String acceptance = shotTimeline ? "合法的镜头清单、每个命名导出的 Shot 能通过装配与渲染。"
                : externalSkillFlow ? "按所选技能完成本轮真实产出；确实缺少必要信息时清楚地提问。"
                : "src/index.tsx 存在且能通过打包；film.config.json 的 entry 指向真实文件，compositionId 与代码里的 id 一致；"
                        + "源码里不再有起步骨架的占位标记 fengmotion:starter-placeholder。";

        String stepOne = externalSkillFlow
                ? "1. 用户原文在 prompt.original.md，之后的纠正在 corrections.md（较新的优先）。"
                : "1. 按 prompt.original.md（用户原文）与 corrections.md（较新的纠正优先）推进；仅当项目里已有用户确认过的规划笔记（如 decisions.md）时沿用。";

        String stepFour = externalSkillFlow
                ? "4. 不要自己调用平台渲染接口或伪造假视频文件（技能自身的出图、试片与自检脚本照常可用）。"
                : "4. 不要自己调用平台渲染接口或伪造视频文件 —— 正式出片由后端完成。";

        return """
                这一轮要做的事：%s
                %s
                %s

                %s

                请在这个项目目录里工作：
                %s
                %s%s%s

                交付判据：%s

                做完后用画面语言简明回复创作者：做了什么、改了什么；只有真没做到的项才平实说明。不要在回复里提内部校验、占位标记、入口文件名或这些系统说明本身。
                """.formatted(task, resourceBlock, candidates,
                        narrationInGuide ? "" : "交流方式：\n" + com.fengmotion.server.harness.client.DshNarration.WORK_BLOCKS,
                        stepOne, hasSkillGuide && !externalSkillFlow ? SKILL_GUIDE_STEP : "", delivery, stepFour, acceptance);
    }

    static boolean isExternalSkillFlow(String intent) {
        return intent != null && (intent.contains("## 可用技能") || intent.contains("## 技能接入说明"));
    }

    private static String resourceBriefContent(ResourceContextBuilder.ResourceContext resources) {
        return """
                # 本次使用的资源

                用户在这一轮创作里明确指定的资源与用途。改动工程时必须遵守这些用途。

                """ + resources.description() + "\n";
    }

    static boolean isEnvBriefUnchanged(Path projectRoot, String envBrief) {
        if (projectRoot == null || envBrief == null || envBrief.isBlank()) return false;
        Path file = projectRoot.resolve(ProjectEnvironmentService.BRIEF_FILE);
        if (!Files.isRegularFile(file)) return false;
        try {
            return Files.readString(file, java.nio.charset.StandardCharsets.UTF_8).equals(envBrief);
        } catch (IOException ignored) {
            return false;
        }
    }

    static String appendEnvToResumedInstruction(String baseResumed, String envBrief, boolean envUnchanged) {
        if (baseResumed == null) return null;
        if (envBrief == null || envBrief.isBlank()) return baseResumed;
        if (envUnchanged) {
            return baseResumed + "\n\n（项目已注入只读外部环境上下文，清单见根目录 `"
                    + ProjectEnvironmentService.BRIEF_FILE + "`。）";
        }
        return baseResumed + "\n\n" + envBrief.strip();
    }

    static boolean isResourceBriefUnchanged(Path projectRoot, ResourceContextBuilder.ResourceContext resources) {
        if (projectRoot == null || resources == null || !resources.available()) return false;
        Path file = projectRoot.resolve("resources-in-use.md");
        if (!Files.isRegularFile(file)) return false;
        try {
            return Files.readString(file).equals(resourceBriefContent(resources));
        } catch (IOException ignored) {
            return false;
        }
    }

    /**
     * 把资源清单写进项目目录。
     *
     * @param projectRoot 项目根
     * @param resources   资源上下文
     */
    private void writeResourceBrief(Path projectRoot, ResourceContextBuilder.ResourceContext resources) {
        Path file = projectRoot.resolve("resources-in-use.md");
        try {
            if (!resources.available()) {
                /* 没有资源时删掉旧清单：留着上一轮的清单会误导 ——
                   agent 会以为用户这轮还指定了那些资源。 */
                Files.deleteIfExists(file);
                return;
            }
            Files.writeString(file, resourceBriefContent(resources));
        } catch (IOException failed) {
            log.warn("写入资源清单失败：{}", failed.getMessage());
        }
    }

    /**
     * 起一次 dsh 会话跑这一轮创作。
     *
     * @param workdir     工作目录
     * @param instruction 指令
     * @return agent 的最后一段回复
     */
    static java.util.List<DshSdkSession.InlineImage> previewImages(String image) {
        if (image == null) return java.util.List.of();
        boolean png = image.startsWith("data:image/png;base64,");
        if (image.length() > 5_000_000 || (!png && !image.startsWith("data:image/jpeg;base64,"))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "画面图片格式无效或超过大小限制");
        }
        String data = image.substring((png ? "data:image/png;base64," : "data:image/jpeg;base64,").length());
        try {
            byte[] bytes = java.util.Base64.getDecoder().decode(data);
            boolean valid = png ? bytes.length >= 8 && java.util.Arrays.equals(java.util.Arrays.copyOf(bytes,8),new byte[]{(byte)137,80,78,71,13,10,26,10})
                    : bytes.length >= 3 && (bytes[0] & 255) == 255 && (bytes[1] & 255) == 216 && (bytes[2] & 255) == 255;
            if (!valid)
                throw new IllegalArgumentException();
        } catch (IllegalArgumentException failure) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "画面图片数据无效");
        }
        return java.util.List.of(new DshSdkSession.InlineImage(data, png ? "image/png" : "image/jpeg"));
    }

    /**
     * 续接原生持久会话时的精简续轮指令（对标 T3 Code）：
     * Agent 本身已保留前序完整上下文、技能说明书与已产出文件记忆，不再重复灌入历史套壳与首轮模板。
     */
    static String buildResumedInstruction(PersistentSession session, ResourceContextBuilder.ResourceContext resources, String candidates) {
        return buildResumedInstruction(session, resources, candidates, false);
    }

    static String buildResumedInstruction(PersistentSession session, ResourceContextBuilder.ResourceContext resources,
                                          String candidates, boolean resourcesUnchanged) {
        if (session == null) return null;
        String userText = (session.resumePrompt() == null || session.resumePrompt().isBlank())
                ? "请继续推进。"
                : session.resumePrompt().strip();
        StringBuilder out = new StringBuilder(userText);
        if (resources != null && resources.available()) {
            if (resourcesUnchanged) {
                out.append("\n\n（本轮沿用上一轮已指定的资源，路径与用途见项目根目录 `resources-in-use.md`，未作变更。）");
            } else {
                out.append("\n\n本轮附带/指定的资源（用途不得更改）：\n").append(resources.description());
            }
        }
        if (candidates != null && !candidates.isBlank()) {
            out.append("\n\n").append(candidates.strip());
        }
        return out.toString();
    }

    private String ask(Path workdir, java.util.function.Supplier<String> fullInstructionSupplier, String resumedInstruction,
                       java.util.List<DshSdkSession.InlineImage> images,
                       java.util.function.Consumer<String> onProgress) {
        var selected = selection.get();
        var ps = persistentSession.get();
        String harnessKey = HarnessEngine.selected(selected == null ? null : selected.harness()).id;
        var existingBinding = ps == null ? java.util.Optional.<CreationAgentSessionStore.Binding>empty()
                : CreationAgentSessionStore.find(ps.projectRoot(), ps.chatSessionId(), harnessKey, workdir);

        if (selected != null && selected.nativeEngine()) {
            try {
                String reqId = currentRequestId.get();
                boolean readOnly = Boolean.TRUE.equals(readOnlyTurn.get());
                PermissionMode permission = readOnly ? PermissionMode.PLAN
                        : selected.permissionMode() == null ? PermissionMode.FULL_ACCESS : selected.permissionMode();
                ApprovalHandler approvals = activitySink.get() == null ? null : activitySink.get().approvals();
                if (ps != null) {
                    String resumeId = existingBinding.map(CreationAgentSessionStore.Binding::nativeSessionId).orElse(null);
                    boolean useResumed = resumeId != null && resumedInstruction != null && !resumedInstruction.isBlank();
                    String primaryPrompt = useResumed ? resumedInstruction : fullInstructionSupplier.get();
                    var listener = new ProgressListener(onProgress, phaseSink.get(), activitySink.get());
                    listener.tools = ps.tools();
                    /* 拿到会话 ID 立即保存绑定，不等本轮成功：首轮失败或被停止后，下一轮仍续接同一段上下文，
                       不会重新收到一整份首轮大包装（对齐 T3 Code 线程一建立就持久化）。 */
                    listener.onSessionId(id -> CreationAgentSessionStore.save(ps.projectRoot(), ps.chatSessionId(), harnessKey, workdir, id));
                    var result = nativeHarnesses.runCreationSessionLazy(selected, workdir, primaryPrompt, fullInstructionSupplier, images,
                            listener, agentTimeout(), ignored -> { }, resumeId, reqId, permission, approvals);
                    if (result.sessionId() != null && !result.sessionId().isBlank()) {
                        CreationAgentSessionStore.save(ps.projectRoot(), ps.chatSessionId(), harnessKey, workdir, result.sessionId());
                    }
                    log.info("原生引擎创作完成：harness={} resumed={} readOnly={} session={}", harnessKey, result.resumed(), readOnly,
                            result.sessionId() == null ? "none" : result.sessionId());
                    return result.answer();
                }
                return nativeHarnesses.runCreationSessionLazy(selected, workdir, fullInstructionSupplier.get(), fullInstructionSupplier, images,
                        new ProgressListener(onProgress, phaseSink.get(), activitySink.get()),
                        agentTimeout(), ignored -> { }, null, reqId, permission, approvals).answer();
            } catch (IOException | IllegalArgumentException failure) {
                /* RC7：超时 / 中途出错分开报，文案说白话。 */
                throw AgentFailure.from(failure, true, timeoutSeconds);
            }
        }
        if (Boolean.TRUE.equals(readOnlyTurn.get())) {
            // DSH SDK lacks a permission callback. Never launch its write-capable Agent for plan.
            if (!images.isEmpty()) throw new ApiException(HttpStatus.CONFLICT, "capability_unavailable", "DSH 只读规划仅支持文本，请切换引擎查看图片");
            try {
                String model = selected == null || selected.model() == null ? properties.getModel() : selected.model();
                var result = new DshDirectTextModel(properties, json).generate(new DshDirectTextModel.Request(
                        properties.getProvider(), model, "仅根据提供的上下文进行只读规划，不能调用工具。",
                        fullInstructionSupplier.get(), 8192, Math.min(600000L, timeoutSeconds > 0 ? timeoutSeconds * 1000L : 600000L)));
                onProgress.accept(result.text());
                return result.text();
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new ApiException(HttpStatus.CONFLICT, "cancelled", "规划已取消");
            } catch (IOException failure) {
                throw AgentFailure.from(failure, true, timeoutSeconds);
            }
        }
        if (existingBinding.isPresent() && resumedInstruction != null && !resumedInstruction.isBlank()) {
            String resumeId = existingBinding.get().nativeSessionId();
            try {
                String text = askDsh(workdir, resumeId, true, resumedInstruction, images, onProgress, selected);
                CreationAgentSessionStore.save(ps.projectRoot(), ps.chatSessionId(), harnessKey, workdir, resumeId);
                log.info("DSH 创作会话续接成功：chatSession={} nativeSession={}", ps.chatSessionId(), resumeId);
                return text;
            } catch (ResumeUnavailableException unavailable) {
                log.warn("DSH 原生会话续接失败（{}），自动降级开启新会话并附完整上下文：chatSession={}",
                        unavailable.getMessage(), ps.chatSessionId());
                CreationAgentSessionStore.clear(ps.projectRoot(), ps.chatSessionId(), harnessKey);
            }
        }
        String freshId = ps != null
                ? "fm-create-" + ps.chatSessionId() + "-" + java.util.UUID.randomUUID().toString().substring(0, 8)
                : "fm-create-" + java.util.UUID.randomUUID();
        String text = askDsh(workdir, freshId, false, fullInstructionSupplier.get(), images, onProgress, selected);
        if (ps != null) {
            CreationAgentSessionStore.save(ps.projectRoot(), ps.chatSessionId(), harnessKey, workdir, freshId);
        }
        return text;
    }

    private static final class ResumeUnavailableException extends RuntimeException {
        ResumeUnavailableException(String message, Throwable cause) { super(message, cause); }
    }

    private String askDsh(Path workdir, String sessionId, boolean resume, String instruction,
                          java.util.List<DshSdkSession.InlineImage> images,
                          java.util.function.Consumer<String> onProgress,
                          com.fengmotion.server.harness.client.NativeHarnesses.Selection selected) {
        String effectiveModel = selected == null || selected.model() == null ? properties.getModel() : selected.model();
        validateSelection(selected);
        String effectiveEffort = selected == null ? null : selected.reasoningEffort();

        // 优先走热进程会话池：同一会话第 2 轮起零冷启、零 initialize、零重复 session/resume
        String reqId = currentRequestId.get();
        if (sessionPool != null) {
            var poolKey = new com.fengmotion.server.harness.client.DshSessionPool.Key(
                    sessionId, workdir.toAbsolutePath().normalize().toString(),
                    properties.getProvider(), effectiveModel, effectiveEffort);
            com.fengmotion.server.harness.client.DshSessionPool.Lease lease = null;
            AutoCloseable cancelReg = () -> { };
            boolean initialized = false;
            boolean keepWarm = false;
            try {
                lease = sessionPool.borrow(poolKey, launcher, json, Duration.ofSeconds(20));
                initialized = true;
                final DshSdkSession driver = lease.driver();
                final var activeLease = lease;
                cancelReg = com.fengmotion.server.harness.client.ActiveProcessRegistry.register(
                        reqId, () -> driver.cancel(sessionId), () -> sessionPool.discard(activeLease));
                // 仅在冷借出（新进程）且需要续接历史时调 session/resume；热命中进程已在当前会话上
                if (resume && !lease.reused()) {
                    try {
                        driver.resume(sessionId, Duration.ofSeconds(30));
                    } catch (IOException resumeFailure) {
                        throw new ResumeUnavailableException(resumeFailure.getMessage(), resumeFailure);
                    }
                }
                DshSdkSession.Outcome outcome = driver.prompt(
                        sessionId, instruction, images,
                        new ProgressListener(onProgress, phaseSink.get(), activitySink.get()),
                        agentTimeout());
                if (outcome.failed()) {
                    throw new ApiException(HttpStatus.BAD_GATEWAY, "create_agent_failed",
                            "创作 agent 执行失败：" + (outcome.failure() == null ? "未知原因" : outcome.failure()));
                }
                keepWarm = true;
                return outcome.text() == null ? "" : outcome.text();
            } catch (IOException failure) {
                throw AgentFailure.from(failure, initialized, timeoutSeconds);
            } finally {
                try { cancelReg.close(); } catch (Exception ignored) { }
                if (lease != null) {
                    if (keepWarm) sessionPool.release(lease);
                    else sessionPool.discard(lease);
                }
            }
        }

        DshProcess process = null;
        AutoCloseable cancelReg = () -> { };
        /* RC7：初始化完成之前的失败才叫「没启动」；之后的超时原来也报成「无法启动创作 agent」。 */
        boolean initialized = false;
        try {
            process = launcher.startSdk();
            final DshProcess activeProcess = process;
            final DshSdkSession driver = new DshSdkSession(
                    process, json, properties.getProvider(), effectiveModel, effectiveEffort);
            cancelReg = com.fengmotion.server.harness.client.ActiveProcessRegistry.register(
                    reqId, () -> driver.cancel(sessionId), activeProcess::close);
            // stderr 必须排空，否则管道写满会阻塞子进程
            process.drainStderr(200, driver::acceptStreamFrame);

            /* cwd 指向项目工作目录：agent 看到的是真实文件，也会自动加载该项目里的 AGENTS.md 指引。 */
            driver.initialize(workdir.toString(), Duration.ofSeconds(20));
            initialized = true;

            if (resume) {
                try {
                    driver.resume(sessionId, Duration.ofSeconds(30));
                } catch (IOException resumeFailure) {
                    throw new ResumeUnavailableException(resumeFailure.getMessage(), resumeFailure);
                }
            }

            DshSdkSession.Outcome outcome = driver.prompt(
                    sessionId, instruction, images,
                    new ProgressListener(onProgress, phaseSink.get(), activitySink.get()),
                    agentTimeout());

            if (outcome.failed()) {
                throw new ApiException(HttpStatus.BAD_GATEWAY, "create_agent_failed",
                        "创作 agent 执行失败：" + (outcome.failure() == null ? "未知原因" : outcome.failure()));
            }
            return outcome.text() == null ? "" : outcome.text();
        } catch (IOException failure) {
            throw AgentFailure.from(failure, initialized, timeoutSeconds);
        } finally {
            try { cancelReg.close(); } catch (Exception ignored) { }
            if (process != null) {
                process.close();
            }
        }
    }

    /**
     * 创作 agent 的结果。
     *
     * @param reply        agent 的说明
     * @param elapsedMs    耗时
     * @param hasEntry     是否具有有效工程入口或镜头装配配置
     * @param hasConfig    是否产出 film.config.json
     */
    /**
     * 一轮创作的结果。
     *
     * @param reply      agent 的说明
     * @param elapsedMs  耗时
     * @param hasEntry   入口文件是否存在
     * @param hasConfig  工程配置是否存在
     * @param changed    源码内容是否真的变了（false = agent 只说了话没动手）
     * @param beforeHash 动手前的源码指纹
     * @param afterHash  动手后的源码指纹
     */
    public record AgentOutcome(String reply, long elapsedMs, boolean hasEntry, boolean hasConfig,
                               boolean changed, String beforeHash, String afterHash,
                               RequirementChecks.Result checks, int stillsUsed,
                               java.util.List<SketchCollector.Sketch> sketches, SkillBrief.Used skill,
                               RenderCheck.Result renderCheck, boolean awaitingSkillDecision) {
        public AgentOutcome(String reply,long elapsedMs,boolean hasEntry,boolean hasConfig,boolean changed,String beforeHash,String afterHash,
                            RequirementChecks.Result checks,int stillsUsed,java.util.List<SketchCollector.Sketch> sketches,SkillBrief.Used skill,RenderCheck.Result renderCheck){
            this(reply,elapsedMs,hasEntry,hasConfig,changed,beforeHash,afterHash,checks,stillsUsed,sketches,skill,renderCheck,false);
        }
        public AgentOutcome {
            sketches = sketches == null ? java.util.List.of() : java.util.List.copyOf(sketches);
        }
        /** 不带出片前检查的写法：只改工作稿、精确目标或旧调用方。 */
        public AgentOutcome(String reply, long elapsedMs, boolean hasEntry, boolean hasConfig,
                            boolean changed, String beforeHash, String afterHash,
                            RequirementChecks.Result checks, int stillsUsed,
                            java.util.List<SketchCollector.Sketch> sketches, SkillBrief.Used skill) {
            this(reply, elapsedMs, hasEntry, hasConfig, changed, beforeHash, afterHash, checks, stillsUsed, sketches, skill, null);
        }
        /** 不带技能记录的写法：本轮没有用技能。 */
        public AgentOutcome(String reply, long elapsedMs, boolean hasEntry, boolean hasConfig,
                            boolean changed, String beforeHash, String afterHash,
                            RequirementChecks.Result checks, int stillsUsed, java.util.List<SketchCollector.Sketch> sketches) {
            this(reply, elapsedMs, hasEntry, hasConfig, changed, beforeHash, afterHash, checks, stillsUsed, sketches, null);
        }
        /** 不带方向样张的写法：只提问又没做样张、或不经过工作副本的调用方。 */
        public AgentOutcome(String reply, long elapsedMs, boolean hasEntry, boolean hasConfig,
                            boolean changed, String beforeHash, String afterHash,
                            RequirementChecks.Result checks, int stillsUsed) {
            this(reply, elapsedMs, hasEntry, hasConfig, changed, beforeHash, afterHash, checks, stillsUsed, null, null);
        }
        /** 不带需求核对与自检计数的写法（旧调用方）：checks 为 null，自检次数未知记 -1。 */
        public AgentOutcome(String reply, long elapsedMs, boolean hasEntry, boolean hasConfig,
                            boolean changed, String beforeHash, String afterHash) {
            this(reply, elapsedMs, hasEntry, hasConfig, changed, beforeHash, afterHash, null, -1, null, null, null);
        }
    }

    /** Agent 还在读需求、查资料，尚未动工程。 */
    static final String PHASE_ANALYZING = "analyzing";
    /** Agent 正在运行环境检查、分析脚本或通用命令。 */
    static final String PHASE_WORKING = "working";
    /** Agent 正在写或改工程源码（含执行起步骨架脚本）。 */
    static final String PHASE_EDITING = "editing";
    /** Agent 正在渲染几帧静图或抽帧自检。 */
    static final String PHASE_CHECKING = "checking";

    /**
     * 由一次工具调用推断创作阶段。
     *
     * <p>写文件类工具算「改工程」，静图/抽帧自检命令算「自检」，其余命令执行算「执行工具/脚本」
     * （避免技能在跑 check_env / analyze_song / ffmpeg 时一直误显示为「正在读需求」）；
     * 纯读文件/搜索不改变阶段（返回 null）。阶段只用于展示，不参与任何判定。</p>
     *
     * @param name      工具名（DSH 为 read/write/edit/bash，原生引擎大小写不一）
     * @param arguments 工具参数原文，可为 null
     * @return 新阶段；无法判断时为 null
     */
    static String phaseForTool(String name, String arguments) {
        if (name == null) return null;
        String tool = name.toLowerCase(java.util.Locale.ROOT);
        String args = arguments == null ? "" : arguments;
        if (tool.equals("bash") || tool.equals("shell") || tool.contains("exec") || tool.contains("command")) {
            if ((args.contains("render-project.mjs") && args.contains("--stills"))
                    || (args.contains("render_frames.mjs") && args.contains("--times"))
                    || args.contains("contact_sheet.py")
                    || args.contains("video_rhythm.py")) return PHASE_CHECKING;
            if (args.contains("project-starter.mjs")) return PHASE_EDITING;
            return PHASE_WORKING;
        }
        if (tool.equals("imageview") || tool.equals("read_image") || tool.equals("view_image")) return PHASE_CHECKING;
        if (tool.equals("write") || tool.equals("edit") || tool.equals("filechange") || tool.contains("write_file") || tool.contains("edit_file")
                || tool.contains("apply_patch") || tool.contains("str_replace") || tool.contains("create_file")
                || tool.equals("multiedit")) return PHASE_EDITING;
        return null;
    }

    private java.util.function.Consumer<String> phaseWriter(String requestId) {
        if (requestId == null || requestId.isBlank() || creationTasks == null) return null;
        return phase -> creationTasks.updatePhase(requestId, phase);
    }

    private ActivitySink activityWriter(String projectId, String requestId) {
        if (projectId == null || projectId.isBlank() || requestId == null || requestId.isBlank() || progressStore == null) {
            return null;
        }
        return new ActivitySink() {
            @Override public ApprovalHandler approvals() { return progressStore.approvals(projectId, requestId); }
            @Override public void onThinking(String text) { progressStore.appendThinking(projectId, requestId, text); }
            @Override public void onToolCall(String callId, String name, String arguments) {
                progressStore.recordToolCall(projectId, requestId, callId, name, arguments);
            }
            @Override public void onToolResult(String callId, boolean isError) {
                progressStore.completeToolCall(projectId, requestId, callId, isError);
            }
            @Override public void onDiagnostic(String kind, String detail) {
                progressStore.recordDiagnostic(projectId, requestId, kind, detail);
            }
            @Override public void onUsage(DshSdkSession.Listener.TokenUsage usage) {
                if (usage != null) {
                    progressStore.recordUsage(projectId, requestId, usage.inputTokens(), usage.outputTokens(),
                            usage.cacheReadTokens(), usage.cacheWriteTokens(), usage.totalTokens());
                }
            }
            @Override public void onContextUsed(long tokens) {
                progressStore.recordContextUsed(projectId, requestId, tokens);
            }
            @Override public void onContextWindow(long contextWindow) {
                progressStore.recordContextWindow(projectId, requestId, contextWindow);
            }
        };
    }

    /** 实时传递 Agent 的公开文字、思考段与工具调用过程，同时按工具更新粗粒度阶段。 */
    static final class ProgressListener implements DshSdkSession.Listener {
        private final java.util.function.Consumer<String> progress;
        private final java.util.function.Consumer<String> phases;
        private final ActivitySink activities;
        private String phase = PHASE_ANALYZING;
        private boolean streamed;
        private boolean streamedThinking;
        ProgressListener(java.util.function.Consumer<String> progress) { this(progress, null, null); }
        ProgressListener(java.util.function.Consumer<String> progress, java.util.function.Consumer<String> phases) {
            this(progress, phases, null);
        }
        ProgressListener(java.util.function.Consumer<String> progress, java.util.function.Consumer<String> phases,
                         ActivitySink activities) {
            this.progress = progress;
            this.phases = phases;
            this.activities = activities;
        }

        private CodexTurnTools tools;
        @Override public CodexTurnTools codexTools() { return tools; }
        private java.util.function.Consumer<String> sessionSink;
        void onSessionId(java.util.function.Consumer<String> sink) { this.sessionSink = sink; }
        @Override public void onNativeSession(String sessionId) {
            if (sessionSink == null || sessionId == null || sessionId.isBlank()) return;
            try { sessionSink.accept(sessionId); } catch (RuntimeException ignored) { /* 绑定写不进去不影响本轮 */ }
        }

        @Override public void onTurnStarted(int turn) { }
        @Override public void onStepStarted(int turn, int step) { }
        @Override public void onToolCall(String callId, String name, String arguments) {
            if (streamed) progress.accept("\n");
            if (activities != null) {
                try { activities.onToolCall(callId, name, arguments); } catch (RuntimeException ignored) { }
            }
            String next = phaseForTool(name, arguments);
            if (next != null && !next.equals(phase) && phases != null) {
                phase = next;
                try { phases.accept(next); }
                catch (RuntimeException ignored) { /* 阶段只是展示，写不进去不影响创作 */ }
            }
        }
        @Override public void onToolResult(String callId, String text, boolean isError) {
            if (activities != null) {
                try { activities.onToolResult(callId, isError); } catch (RuntimeException ignored) { }
            }
        }
        @Override public void onTextDelta(String text) { streamed = true; progress.accept(text); }
        @Override public void onThinkingDelta(String text) {
            if (activities != null && text != null && !text.isEmpty()) {
                streamedThinking = true;
                try { activities.onThinking(text); } catch (RuntimeException ignored) { }
            }
        }
        @Override public void onAssistantMessage(String text, String reasoning) {
            if (!streamedThinking && activities != null && reasoning != null && !reasoning.isBlank()) {
                try { activities.onThinking(reasoning); } catch (RuntimeException ignored) { }
            }
            streamedThinking = false;
            if (streamed) progress.accept("\n");
            else if (text != null && !text.isBlank()) progress.accept(text + "\n");
            streamed = false;
        }
        @Override public void onDiagnostic(String kind, String detail) {
            if (activities != null) {
                try { activities.onDiagnostic(kind, detail); } catch (RuntimeException ignored) { }
            }
        }
        @Override public void onUsage(DshSdkSession.Listener.TokenUsage usage) {
            if (activities != null && usage != null) {
                try { activities.onUsage(usage); } catch (RuntimeException ignored) { }
            }
        }
        @Override public void onContextUsed(long tokens) {
            if (activities != null && tokens >= 0) {
                try { activities.onContextUsed(tokens); } catch (RuntimeException ignored) { }
            }
        }
        @Override public void onContextWindow(long contextWindow) {
            if (activities != null && contextWindow > 0) {
                try { activities.onContextWindow(contextWindow); } catch (RuntimeException ignored) { }
            }
        }
        @Override public void onTurnEnded(boolean failed, String reason) { }
        @Override public void onIdle() { }
    }
}
