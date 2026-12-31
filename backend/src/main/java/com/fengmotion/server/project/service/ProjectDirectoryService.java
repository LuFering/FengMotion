package com.fengmotion.server.project.service;
import com.fengmotion.server.common.ManagedPaths;
import java.io.IOException;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.Path;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
/** 提供项目目录的基础文件操作；异常由调用方处理。 */

@Service 
public class ProjectDirectoryService {

    /**
     * workflow-v0.1.1 目录的真实绝对路径。
     *
     * <p>指引里原先只写了「工具在 {@code workflow-v0.1.1/} 下」，而 agent 的工作目录是
     * 项目目录 —— 相对路径它根本找不到，于是那些校验工具从来没被调用过。
     * 这里注入安装/开发时的真实路径，写进指引让 agent 能直接执行。</p>
     */
    @Value("${fengmotion.workflow.dir:}")
    private String workflowDir = "";

    /**
     * 渲染运行时目录（含 render-project.mjs、project-starter.mjs）。
     *
     * <p>写进指引，让 Agent 能直接执行起步骨架与静图自检命令；
     * 没有这条路径时，实测 Agent 会自己用 esbuild/webpack/Playwright 搭截帧工具，反复失败。</p>
     */
    @Value("${fengmotion.remotion.project-dir:}")
    private String remotionDir = "";

    /** 共享渲染依赖目录；静图命令通过 FENGMOTION_NODE_MODULES 传给脚本。 */
    @Value("${fengmotion.remotion.node-modules:}")
    private String nodeModules = "";

    /** node 可执行文件。 */
    @Value("${fengmotion.remotion.node:node}")
    private String nodeBinary = "node";

    /**
     * 项目目录里的身份标记文件。
     *
     * <p><strong>为什么需要它</strong>：删除项目要删掉整个目录，而目录路径来自
     * 数据库的 {@code root_path} 一列 —— 那一列被改坏或来自旧迁移时可能指向
     * 任意位置。只有「这个目录确实属于这个项目」被证明过，才允许删。</p>
     *
     * <p>目录里原本没有任何可机器读取的身份信息：{@code AGENTS.md} 里的项目 ID
     * 是嵌在命令示例里的，格式随模板变化，不适合当判据。</p>
     */
    public static final String IDENTITY_FILE = "project.json";

    /**
     * 写入项目身份标记。
     *
     * <p>标记在项目 ID 生成之后才能写 —— ID 是后端生成的，而目录先于记录创建。</p>
     *
     * @param projectDir 项目目录
     * @param projectId  项目 ID
     * @param name       项目名（仅供人看与排查）
     * @throws IOException 写入失败
     */
    public void writeIdentity(Path projectDir, String projectId, String name) throws IOException {
        Path marker = ManagedPaths.child(projectDir, projectDir.resolve(IDENTITY_FILE));
        String json = new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode()
                .put("id", projectId).put("name", name == null ? "" : name).toString() + "\n";
        Path temporary = Files.createTempFile(projectDir, ".project-identity-", ".tmp");
        try {
            Files.writeString(temporary, json);
            Files.move(temporary, marker, java.nio.file.StandardCopyOption.ATOMIC_MOVE, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        } finally { Files.deleteIfExists(temporary); }
    }

    /**
     * 读取目录里的项目 ID。
     *
     * @param projectDir 项目目录
     * @return 标记里的项目 ID；没有标记或标记不可读时为空
     */
    public java.util.Optional<String> readIdentity(Path projectDir) {
        Path marker = projectDir.resolve(IDENTITY_FILE);
        if (!ManagedPaths.safe(projectDir, marker) || !Files.isRegularFile(marker, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
            return java.util.Optional.empty();
        }
        try {
            if (Files.size(marker) > 65536) return java.util.Optional.empty();
            var value = new com.fasterxml.jackson.databind.ObjectMapper().reader()
                    .with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY,
                            com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                    .readTree(com.fengmotion.server.common.ProcessOutput.read(marker, 65536));
            if (value == null || !value.isObject() || !value.path("id").isTextual()) return java.util.Optional.empty();
            String id = value.path("id").textValue();
            return id.matches("[a-zA-Z0-9_-]{1,200}") ? java.util.Optional.of(id) : java.util.Optional.empty();
        } catch (IOException unreadable) {
            return java.util.Optional.empty();
        }
    }

    /**
     * 确保工作区目录存在；必要时一并创建缺失的父目录。
     *
     * @param workspace 工作区目录路径
     * @return 工作区目录路径
     * @throws IOException 无法创建目录或路径已存在但不是目录
     */
    public Path ensureWorkspace(Path workspace) throws IOException {
        return Files.createDirectories(workspace);
    }

    /**
     * 创建项目目录；父目录必须存在，目标路径不得已存在。
     *
     * @param projectPath 要创建的项目目录
     * @return 创建的目录路径
     * @throws IOException 目录已存在或文件系统操作失败
     */
    public Path create(Path projectPath) throws IOException{
        Path created = Files.createDirectory(projectPath);
        writeAgentGuide(created);
        return created;
    }

    /**
     * 创建项目目录；同名时按需避让。
     *
     * <p><strong>为什么默认目录要避让</strong>：目录名由项目名推导，而「新建项目」
     * 本来就会重复用同一个默认名。一律报「目录已存在」，用户就再也建不出第二个。
     * 显式指定 rootPath 时不避让 —— 那是用户点名的位置，悄悄换到别处更糟。</p>
     *
     * <p>避让采用「名称-2、名称-3 …」：保留原名便于辨认，又不会盖掉已有目录。</p>
     *
     * @param projectPath 期望路径
     * @param failIfExists true 表示同名即失败（显式路径的情况）
     * @return 实际创建的目录
     * @throws IOException 无法创建，或显式路径已存在
     */
    public Path createAvoidingCollision(Path projectPath, boolean failIfExists) throws IOException {
        if (failIfExists || !Files.exists(projectPath)) {
            return create(projectPath);
        }
        String base = projectPath.getFileName().toString();
        Path parent = projectPath.getParent();
        /* 上限 1000：同名项目堆到上千个说明有别的毛病，
           继续试探只会让请求卡在这里。到上限后如实报冲突。 */
        for (int suffix = 2; suffix <= 1000; suffix++) {
            Path candidate = parent.resolve(base + "-" + suffix);
            if (Files.exists(candidate)) continue;
            try {
                return create(candidate);
            } catch (FileAlreadyExistsException raced) {
                // 并发下被别人抢先建走，继续试下一个后缀
            }
        }
        throw new FileAlreadyExistsException(projectPath.toString(), null, "同名项目目录过多");
    }

    /**
     * 在项目目录写入 {@code AGENTS.md}：告诉 Agent 这个项目怎么出片。
     *
     * <p><strong>为什么用 AGENTS.md 而不是别的方式</strong>：DSH 会自动加载工作目录
     * 及其上层的 {@code AGENTS.md} 作为工作区指引（{@code dsh-agent-instructions}），
     * 不需要在每条消息里重复交代。写文件也比改 SDK 协议干净 ——
     * {@code initialize} 没有注入系统提示的参数。</p>
     *
     * <p>写失败不影响建项目：没有这份指引，Agent 只是不知道渲染接口，
     * 但仍能正常对话与写文件。为此让整个建项目流程失败是不划算的。</p>
     *
     * @param projectDir 项目目录
     */
    /**
     * 框架生成指引的头部标记。
     *
     * <p>用来区分「这份 AGENTS.md 是框架写的」还是「用户自己改过」。
     * 只升级带标记的文件：用户改过的指引属于他的创作资产，
     * 框架无权覆盖 —— 那会把他写下的项目约定悄悄冲掉。</p>
     */
    static final String GENERATED_MARKER = "<!-- fengmotion:agent-guide:v37 -->";

    /**
     * 原生网页技能项目的指引标记（紧跟在版本标记之后）。
     *
     * <p>原生技能（如 music-mv）有自己完整的制作流程、范例与脚本；Remotion 起步、组件库、截帧自检、
     * 资源库接口这些平台通用写法对它只是噪声，还会和技能自身的画法抢注意力。带这个标记的项目只拿精简版指引，
     * 且一旦切换就保持，避免启动期升级又改回通用版。</p>
     */
    static final String NATIVE_PROFILE_MARKER = "<!-- fengmotion:agent-guide-profile:native -->";

    /**
     * 识别任意版本的框架标记。
     *
     * <p>用来判断「这份指引是框架生成的」，与「这是哪一版」无关。
     * 只看当前版本会导致每次升级都把所有旧项目当成用户自维护而跳过。</p>
     */
    private static final java.util.regex.Pattern FRAMEWORK_MARKER =
            java.util.regex.Pattern.compile("<!--\\s*fengmotion:agent-guide:v\\d+\\s*-->");

    private void writeAgentGuide(Path projectDir) {
        writeText(projectDir.resolve("AGENTS.md"), agentGuide(projectIdOf(projectDir), runtime(), false));
    }

    /**
     * 指引里展示的 workflow-v0.1.1 路径。
     *
     * <p>没配置时给一句人话，别写一个空路径让 agent 去猜。</p>
     *
     * @return 绝对路径或提示语
     */
    private static String effectiveWorkflowDir(String workflowDir) {
        return (workflowDir == null || workflowDir.isBlank())
                ? "（未配置 workflow-v0.1.1 目录，校验工具本轮不可用）"
                : workflowDir;
    }

    /**
     * 指引里要填入的运行时路径。
     *
     * <p>Agent 的工作目录是项目（工作稿）目录，相对路径找不到后端的脚本；
     * 这里把安装/开发态的真实路径写进指引，命令就能直接复制执行。</p>
     */
    record GuideRuntime(String workflowDir, String remotionDir, String nodeModules, String nodeBinary) { }

    private GuideRuntime runtime() {
        return new GuideRuntime(workflowDir, remotionDir, nodeModules, nodeBinary);
    }

    /** 单引号转义，路径里有空格、中文或引号时命令照样可执行。 */
    static String shellQuote(String value) {
        return "'" + value.replace("'", "'\"'\"'") + "'";
    }

    private static boolean blank(String value) {
        return value == null || value.isBlank();
    }

    private static String node(GuideRuntime runtime) {
        return blank(runtime.nodeBinary()) ? "node" : shellQuote(runtime.nodeBinary());
    }

    private static String script(GuideRuntime runtime, String name) {
        return shellQuote(Path.of(runtime.remotionDir()).toAbsolutePath().normalize().resolve(name).toString());
    }

    /** 起步骨架命令；运行时没配置时给一句人话，而不是一条跑不通的命令。 */
    static String starterCommand(GuideRuntime runtime) {
        if (blank(runtime.remotionDir())) {
            return "（未配置渲染运行时目录，起步脚本本轮不可用：按下面的约定手写这几个文件即可）";
        }
        return node(runtime) + " " + script(runtime, "project-starter.mjs")
                + " --project . --width 1920 --height 1080 --fps 30 --seconds 5";
    }

    /**
     * 动效组件包源码目录（含每个组件的参数注释），写进指引让 Agent 直接查看参数。
     * 版本目录与起步骨架写入的 kit 版本一致（remotion/kit/resolve.mjs 的 LATEST_KIT_VERSION）。
     */
    static String kitSourceDir(GuideRuntime runtime) {
        if (blank(runtime.remotionDir())) {
            return "（未配置渲染运行时目录，组件源码路径本轮不可用：按上表示例使用）";
        }
        return Path.of(runtime.remotionDir()).toAbsolutePath().normalize().resolve("kit").resolve("v2").toString();
    }

    /** 原生页面接入工具，只复制本轮原生源码并生成 NativeFilm 包装组件。 */
    static String nativeAdapterCommand(GuideRuntime runtime) {
        if (blank(runtime.remotionDir())) {
            return "（未配置渲染运行时目录，原生接入工具本轮不可用：先核对运行时，不要伪造成片）";
        }
        String modules = blank(runtime.nodeModules()) ? ""
                : "FENGMOTION_NODE_MODULES=" + shellQuote(Path.of(runtime.nodeModules()).toAbsolutePath().normalize().toString()) + " ";
        return modules + node(runtime) + " " + script(runtime, "kit/v2/native-adapter.mjs")
                + " --project . --source <原生页面目录> --name <主题> --html index.html --profile <music-mv|wallstreet-seek|guizang> --audio uploads/master.wav";
    }

    /** 原生技能项目用的接入命令：优先用技能接入说明给出的驱动文件，而不是按仓库名选 profile。 */
    static String nativeDriverAdapterCommand(GuideRuntime runtime) {
        if (blank(runtime.remotionDir())) {
            return "（未配置渲染运行时目录，原生接入工具本轮不可用：先核对运行时，不要伪造成片）";
        }
        String modules = blank(runtime.nodeModules()) ? ""
                : "FENGMOTION_NODE_MODULES=" + shellQuote(Path.of(runtime.nodeModules()).toAbsolutePath().normalize().toString()) + " ";
        return modules + node(runtime) + " " + script(runtime, "kit/v2/native-adapter.mjs")
                + " --project . --source <原生页面目录> --name <主题> --html index.html --driver-file .fengmotion/integrations/<技能>.driver.json --audio uploads/<音频>";
    }

    /** 渲染几帧静图自检的命令。 */
    static String stillsCommand(GuideRuntime runtime) {
        if (blank(runtime.remotionDir())) {
            return "（未配置渲染运行时，本轮无法自检静图：如实说明，不要自己搭打包或截图工具）";
        }
        String modules = blank(runtime.nodeModules()) ? ""
                : "FENGMOTION_NODE_MODULES=" + shellQuote(Path.of(runtime.nodeModules()).toAbsolutePath().normalize().toString()) + " ";
        return modules + node(runtime) + " " + script(runtime, "render-project.mjs")
                + " --project . --stills 0,75,149 --out-dir qa/passes/01";
    }

    /**
     * 渲染方向样张的命令：与自检同一个截帧入口，只是入口换成 sketches/01 下的独立 Composition、
     * 输出也落在 sketches/01。sketches/ 不在源码条目里，不进指纹、不写回、不登记版本。
     */
    static String sketchesCommand(GuideRuntime runtime) {
        if (blank(runtime.remotionDir())) {
            return "（未配置渲染运行时，本轮做不了样张：只发提问表单）";
        }
        String modules = blank(runtime.nodeModules()) ? ""
                : "FENGMOTION_NODE_MODULES=" + shellQuote(Path.of(runtime.nodeModules()).toAbsolutePath().normalize().toString()) + " ";
        return modules + node(runtime) + " " + script(runtime, "render-project.mjs")
                + " --project . --entry sketches/01/index.tsx --composition Sketches --stills 0,1,2 --out-dir sketches/01";
    }

    /**
     * 生成当前的 agent 指引正文。
     *
     * @param projectId 项目 ID（可能是占位符）
     * @param runtime   要填入的运行时路径
     * @return 指引全文
     */
    private static String agentGuide(String projectId, GuideRuntime runtime, boolean nativeSkill) {
        return nativeSkill ? nativeSkillGuide(runtime) : remotionGuide(projectId, runtime);
    }

    /** 统一的方向提问示例：不替用户预设画风，推荐项交给内容本身。 */
    private static final String QUESTION_FORM_EXAMPLE = """
            ```
            <question-form id="direction" title="先定个方向">
            {"questions":[
              {"id":"style","label":"想要哪种感觉？","type":"radio","options":["按内容由你来挑（推荐）","我有想要的风格（写在下面）"]},
              {"id":"format","label":"发在哪里？","type":"radio","options":["横屏 16:9（推荐）","抖音/视频号竖屏 9:16"]},
              {"id":"note","label":"还有什么要补充的？（选填）","type":"textarea","placeholder":"比如必须出现的画面或避雷项"}
            ]}
            </question-form>
            ```
            """;

    /**
     * 原生网页技能项目的精简指引：只写平台事实（创作依据、提问方式、交流方式、最终桥接与回复口径），
     * 画风、构图、步骤与自检全部交给技能自己的 SKILL.md、范例与脚本。
     */
    private static String nativeSkillGuide(GuideRuntime runtime) {
        return GENERATED_MARKER + NATIVE_PROFILE_MARKER + """
                # 这个项目怎么创作

                这是一个用原生网页技能（HTML / Canvas / WebGL / GSAP）制作的 FengMotion 项目。**制作方法、画风、范例与自检以所选技能为准**，本文件只交代平台事实。

                ## 创作依据

                - `prompt.original.md`：用户原始需求（逐字保存，不要改写）。
                - `corrections.md`：后续纠正（较新的优先）；`decisions.md`：关键决定；`resources-in-use.md`：本轮指定资源的路径、用途与音频节拍/字幕信息（**不要自行更改用途**）。

                ## 技能优先

                - 完整读取 `.fengmotion/skills/<目录>/SKILL.md`，再按它的指引读同目录的范例、参考与脚本；按技能原文的步骤顺序与用户自然对话推进；只在确实缺少必要信息或需要用户选方向时提问，不要为走流程而停下等确认。
                - 技能写的「工具目录」是它自己的目录，「输出目录 / 工作区」是本项目根目录；笔记与产物直接落在项目根目录，下一轮还能读到。

                - 超过 60 秒的 MV 或长片，首轮合并确认两个问题：是否需要同步歌词或字幕上屏，先做 30 秒样片还是直接做全片。只问用户尚未说明的部分，尊重已给答案和明确授权。
                - 语义检索命中仅供参考。未指定画风时，不要把高分风格视为用户指定，尊重用户排除的候选和自定视觉方向。
                - 渲染框架（DOM/SVG/Canvas2D/WebGL/Pixi/p5 等）自由选用。高频改字元素建议独立 DOM/SVG；非 DOM 主体可按需写 `el.__fmHitRegions` 或 `registerHitRegions` 供点击选中，多镜长片可配 `defineFilmManifest` / `film.shots.json` 加速多轨与增量预览。
                - 多幕长片开工 2–3 分钟内将第一幕最小可运行版本接入技能正式入口，每幕完成后立即更新。

                ## 提问方式

                需要用户多选/填写时，优先使用原生提问工具（如 `AskUserQuestion`），或在回复里输出结构化卡片（推荐项放第一并标「（推荐）」）：

                %s
                %s
                ## 运行环境

                - Python 与原生页面依赖（含 puppeteer-core）已通过 `FENGMOTION_SKILL_PYTHON`、`FENGMOTION_SKILL_NODE_MODULES`（已加入 `NODE_PATH`）预装，不要执行 `npm install` 或在项目里建 `node_modules`。

                ## 成片与工作台预览

                - 技能按自己的流程渲染、配好音交付的成片（例如 `mv-r1.mp4`）就是成果；用户可在工作台把它直接登记为版本，平台不会再重渲一遍。
                - 可选：想让工作台实时预览、拖动时间轴看整片网页时，再把原生页面接进平台（技能接入说明里给出本技能的驱动文件）：

                ```bash
                %s
                ```

                  它生成 `src/native/<主题>/NativeScene.tsx`（`<NativeFilm src="native/<主题>/index.html" ... />` 包装，HTML 内音频静音、母带用 `<Audio src={staticFile('uploads/<音频>')} />` 挂在根 Composition）；再写 `src/index.tsx` 注册渲染它的 Composition，并让 `film.config.json` 的 `entry` / `compositionId` 与之一致。页面有可独立控制的叠层/分段时默认导出 `window.fengmotionTimeline` 供工作台展示真实分段轨道（没有可独立分段时可省略，用默认整片轨），标准结构为 `{ schemaVersion: 1, timeUnit: 'seconds', durationSeconds: <总秒数>, tracks: [{ id, name, clips: [{ id, name, kind: 'shape'|'text'|'audio'|'image'|'video', start, duration }] }] }`；iframe 只开 `allow-scripts`。

                ## 真实多轨与改稿

                - 新制作默认把页面里可独立控制的叠层/分段（场景画面、主体/角色、前景、字幕文字、图形卡片、音视频素材）真实声明进 `window.fengmotionTimeline`：`schemaVersion: 1`、`timeUnit: 'seconds'`、`durationSeconds` 与 Composition 总时长一致；每条 track 用唯一稳定 `id` 与可辨 `name`，clips 用唯一稳定 `id`、可辨 `name`、`kind: 'shape'|'text'|'audio'|'image'|'video'` 与真实 `start`/`duration`，同轨按时间不重叠且不越界，最多 60 轨/400 片段。
                - 只声明真实存在的层，不要求也不写空轨、空 clips 或假轨；单层或无需分段时可省略元数据由默认整片轨呈现；母带混音不拆假音轨。遵循现有 schema，不改渲染脚本。
                - 旧工程默认保持现状，只有用户主动要求多轨化时才补声明；只重构分组与命名，保持原画面内容、总时长与帧时序不变。
                - 目标改稿只改指定时间段/区域/片段，保留其他轨道、叠层、音频、字幕、样式与时间轴不动。

                ## 出片与回复

                - 不要自己调用平台渲染接口或登记版本；技能自身的出图、试片、渲染成片与自检脚本照常按 `SKILL.md` 执行。
                - 最终回复面向创作者，用简洁画面语言说明做了什么、改了什么，不暴露内部脚本/校验/文件路径等工程细节。
                """.formatted(QUESTION_FORM_EXAMPLE, com.fengmotion.server.harness.client.DshNarration.guideSection(),
                nativeDriverAdapterCommand(runtime));
    }

    private static String remotionGuide(String projectId, GuideRuntime runtime) {
        return GENERATED_MARKER + """
                # 这个项目怎么创作

                你在一个 FengMotion 项目目录里工作。采用 Prompt-first 路径：**先想清画面，再写代码，渲染验证后修改**。不要把整部片退化成纯文字「场景 JSON」或字幕卡。

                ## 创作依据

                - `prompt.original.md`：用户原始需求（逐字保存，不要改写）。
                - `corrections.md`：后续纠正（较新的优先）；`decisions.md`：关键决定；`resources-in-use.md`：本轮指定资源的路径、用途与音频节拍/字幕信息（**不要自行更改用途**）。

                ## 对齐方向与提问

                - 超过 60 秒的 MV 或长片，首轮合并确认两个问题：是否需要同步歌词或字幕上屏，先做 30 秒样片还是直接做全片。只问用户尚未说明的部分，尊重已给答案和明确授权。
                - 语义检索命中仅供参考。未指定画风时，不要把高分风格视为用户指定，尊重用户排除的候选和自定视觉方向。
                - 渲染框架（DOM/SVG/Canvas2D/WebGL/Three.js/PixiJS/p5/GSAP/实拍素材等）按题材与审美自由选用或混用，不限制具体框架。
                - 标题、歌词、字幕、UI 卡片等高频直接改字/字号/配色的前景元素，建议独立为 DOM/SVG 层以获得所见即所得的点改体验；非 DOM 绘制层（Canvas2D/WebGL/Pixi/p5 等）若有明确局部交互修改价值的主体，可按需通过 `@fengmotion/kit` 的 `registerHitRegions` / `createHitCollector`（或 `el.__fmHitRegions`）上报当前帧 2D 包围盒与源码位置，工作台即可直接穿透画布点选物体（未上报时仍可用框选区域改稿）。
                - 多镜头或长片可按需用 `@fengmotion/kit` 的 `defineFilmManifest` / `useFilmManifest`（或在项目根提供 `film.shots.json`）声明镜头起止帧、轨道归属与 `contentKey`/`files`，便于多轨秒出与按镜头增量代理缓存。

                - 需求明确或用户说「直接做 / 你看着办」时直接制作；当画幅、时长、画风等关键决定缺失且会显著改变成片方向时，先简短沟通再动手。
                - 需要用户多选/填写时，优先使用原生提问工具（如 `AskUserQuestion`），或在回复里输出结构化卡片（推荐项放第一并标「（推荐）」）：

                %s
                - 可选做 2–3 张方向样张放 `sketches/01/`（用 `%s` 出图并写 `sketches/01/sketches.json`）；没生成 `sketches.json` 时不要在回复里提样张。
                - 长片或高视觉要求的叙事片，方向确认后可先精做 1–2 张代表整片水准的英雄帧（Lookdev，写进 `sketches/01/` 并用 `view_image` 反复打磨光影、质感与画风），等用户看图满意后再沿同一视觉底座铺开全片，避免单轮一口气盲铺整片。

                ## 技能与原生页面优先原则

                - 指令里有可用技能时，完整读取 `.fengmotion/skills/<目录>/SKILL.md` 及同目录 `references/`、`scripts/`、`templates/`，**按技能原文自身的步骤顺序与用户自然对话推进**（只在确实缺少必要信息或需要用户选方向时提问，不要为走流程而停下等确认）。
                - **原生 HTML / Canvas / WebGL / GSAP 技能**：保留原生页面、镜头与自带脚本（如 `render_frames.mjs`、`contact_sheet.py`、`video_rhythm.py`），不要强制改写为 Remotion。最终接入平台预览与出片时使用：

                ```bash
                %s
                ```

                  用 `<NativeFilm src="native/<主题>/index.html" timeUnit="seconds" />` 包装；有可独立控制的叠层/分段时默认导出 `window.fengmotionTimeline`（结构 `{ schemaVersion: 1, timeUnit: 'seconds', durationSeconds: <总秒数>, tracks: [{ id, name, clips: [{ id, name, kind: 'shape'|'text'|'audio'|'image'|'video', start, duration }] }] }`；真实层约束见「真实多轨与改稿」），没有可独立分段时可省略；iframe 保持只开 `allow-scripts`；最终母带音频统一在根 Composition 用 `<Audio src={staticFile('uploads/<音频>')} />` 挂载。

                %s
                ## 工程结构与组件（Remotion 路径）

                - 依赖（`remotion` / `react` / `@fengmotion/kit` / `three` / `simplex-noise` / `roughjs` / `gsap`）由共享运行时提供，**不要**执行 `npm install` 或在项目里建 `node_modules`。需要光影泛光、湿街倒影、景深粒子或手绘笔触时，可直接用 `<canvas>`（Canvas 2D / `three` WebGL 着色器，初始化 `WebGLRenderer` 时开启 `preserveDrawingBuffer: true`）、`roughjs`、`simplex-noise` 与 SVG 组合绘制，不必局限于纯 SVG。
                - **组件与视觉工具按需选用**：`@fengmotion/kit` 提供数据/排版/转场组件（`CountUp`、`BarChart`、`LineChart`、`TextReveal`、`StaggerIn`、`FeatureCard`、`LogoReveal`、`SceneSequence`、`SafeArea`、`CenterGrid`）、2D 光学后处理（`<FilmPostCanvas>`）、80s 赛璐璐动画引擎（`cel80`，工艺详见 kit 目录 `CEL80.md`）与真 3D 电影原语（`createCinema3DEngine`、`createCinema3DPost`，工艺详见 kit 目录 `CINEMA3D.md`），源码只读参考：`%s`；需要风格配方或镜头技法时可通过 `library.mjs` 按需检索 `lemo:*` 等能力库。
                - 新建 Remotion 项目尚无 `src/` 时先跑起步命令：

                ```bash
                %s
                ```

                  写完真实画面后删掉 `src/Scene.tsx` 首行的 `fengmotion:starter-placeholder`，确保 `film.config.json` 与 `src/index.tsx` 注册的 `compositionId` 和尺寸/帧率一致。

                - 多镜头或长片开工 2–3 分钟内，先将第一幕最小可编译版本接入 `src/Scene.tsx` 并确保正式入口引用它。每完成一幕立即增量接入，用正式入口截帧自检，避免长期只在 qa/ 或独立测试入口制作。

                ## 真实多轨与改稿

                - 新制作默认把可独立控制的叠层（背景、主体/角色、前景、图形/卡片、字幕/文字、图片/视频/音频素材）拆成真实、命名且稳定的轨道：用同级真实的 `<Sequence name="背景" from={…} durationInFrames={…}>` 等包住各自组件，`name` 写稳定可辨的语义名，`from`/`durationInFrames` 对齐真实帧段；不要把无关层全塞进一个大 Sequence。
                - 只保留真实存在的层：不要求也不生成空轨、空 Sequence 或假轨；单层或整片简单画面保留一条真实轨道即可；母带混音不拆假音轨；遵循现有采集上限（最多 60 轨/400 片段），不要手写伪造轨道清单代替真实 Sequence。
                - 旧工程默认不改轨道结构；只有用户主动要求多轨化时才拆分重构，且只调整 Sequence 分组与命名，保持原画面内容、总时长、帧时序、叠放顺序与动画不变，不重新卡点。
                - 目标改稿只改指定时间段/区域/JSX 片段，其他轨道、叠层、音频、字幕、样式与时间轴保持不动。

                ## 截帧自检与质量底线

                - 交付前至少截关键帧亲眼核对，确保无报错、无黑屏、无字幕重叠/裁切；叙事与角色镜头还应抽查核心动作段的短间隔连续帧（如 0.2s–0.4s 动作条），确认角色动作、视差位移与镜头衔接真实在演而非静态幻灯片：

                ```bash
                %s
                ```

                - 以上流程和校验工具（位于 `%s`，含 `validate-shot-plan.mjs`）是**按需采用的方法，不是必过门槛**，不必为简单需求强写整套 brief；**用户明确要求优先于流程建议**。

                ## 能力检索与三个资源库

                - 当前项目 ID 是 `%s`；环境变量 `FENGMOTION_API_URL` 指向当前本机后端（**不要自己猜端口，也不要写死 8080**）。
                - 可选参考工具：`.fengmotion/tools/library.mjs`（或 `curl -sG "$FENGMOTION_API_URL/retrieval/search" --data-urlencode "q=镜头感" --data-urlencode "limit=8"`，中文查询必须用 `--data-urlencode`）。
                - 三个资源库接口：
                  - `curl -s "$FENGMOTION_API_URL/assets?limit=20"`（素材库）
                  - `curl -s "$FENGMOTION_API_URL/reference-videos?limit=20"`（参考片库）
                  - `curl -s "$FENGMOTION_API_URL/fx-techniques?limit=100"`（特效库）
                - 音频节拍与 `public/captions/*.json`（`startMs`/`endMs` 为毫秒）以系统测量结果为准，不要编造。

                ## 出片与回复

                - 可选：截帧命令换用同目录的 `review.mjs --from 1 --to 3` 试看片段与音量，或 `review.mjs --text "标题"` 看排版；其他用法见 `--help`。
                - 真正作品由你在项目目录写完源码、`film.config.json` 并完成 `--stills` 截帧自检（默认轻量 JPEG，长边 960px。多帧可先看同目录 `contact-sheet.jpg`，再按需查看单帧。原尺寸无损图加 `--format png --full-res`）后结束本轮，**由后端渲染你的工程**（无需自己调渲染接口，也不要运行不带 `--stills` 的 `render-project.mjs` 自行渲染整片 MP4，否则会与平台正式出片重复耗时）。
                - 最终回复面向创作者，用简洁画面语言说明做了什么、改了什么，不暴露内部脚本/校验/文件路径等工程细节。
                """.formatted(QUESTION_FORM_EXAMPLE, sketchesCommand(runtime), nativeAdapterCommand(runtime), com.fengmotion.server.harness.client.DshNarration.guideSection(),
                kitSourceDir(runtime), starterCommand(runtime), stillsCommand(runtime),
                effectiveWorkflowDir(runtime.workflowDir()), projectId);
    }

    /**
     * 写文件；失败只记日志不阻断主流程。
     *
     * @param target 目标路径
     * @param text   内容
     */
    private static void writeText(Path target, String text) {
        try {
            Files.writeString(target, text, java.nio.charset.StandardCharsets.UTF_8);
        } catch (IOException ignored) {
            // 指引写不进去不影响项目可用，见 writeAgentGuide 注释
        }
    }

    /**
     * 从目录名推断项目 ID 不可行 —— 渲染接口需要的是项目 ID 而不是目录名。
     *
     * <p>这里返回占位符，由调用方（{@code ProjectService}）在拿到 ID 后替换。
     * 见 {@link #rewriteAgentGuide(Path, String)}。</p>
     *
     * @param projectDir 项目目录
     * @return 占位符
     */
    private static String projectIdOf(Path projectDir) {
        return "__PROJECT_ID__";
    }

    /**
     * 项目 ID 生成之后，回填到 {@code AGENTS.md} 里的渲染命令中。
     *
     * <p>建目录时还不知道 ID（ID 由后端生成），所以先写占位符，拿到 ID 再改。
     * 这样目录与 ID 的创建顺序不用互相迁就。</p>
     *
     * @param projectDir 项目目录
     * @param projectId  真实项目 ID
     */
    public void rewriteAgentGuide(Path projectDir, String projectId) {
        Path guide = projectDir.resolve("AGENTS.md");
        if (!Files.isRegularFile(guide)) {
            return;
        }
        try {
            String text = Files.readString(guide, java.nio.charset.StandardCharsets.UTF_8);
            Files.writeString(guide, text.replace("__PROJECT_ID__", projectId),
                    java.nio.charset.StandardCharsets.UTF_8);
        } catch (IOException ignored) {
            // 同上：指引缺失不阻断主流程
        }
    }
    /**
     * 把已有项目的 agent 指引升级到当前版本。
     *
     * <p><strong>为什么需要它</strong>：早期框架写入的指引要求「先想清楚分镜再写 JSON」，
     * 与 workflow-v0.1.1 的 Prompt-first 方向相反。只改新建模板的话，
     * 所有已有项目的 agent 仍会被旧指引引向文字卡片，
     * 等于改了一半。</p>
     *
     * <p><strong>只升级框架自己写的</strong>：判据是头部标记。
     * 没有标记的文件可能是用户自己维护的，也可能是很早期的框架产物 ——
     * 后者无法区分，所以宁可不覆盖：覆盖用户手写的项目约定，
     * 比留一份旧指引更糟。返回状态让调用方能把「跳过了」如实告诉用户。</p>
     *
     * @param projectDir 项目目录
     * @param projectId  项目 ID
     * @return 升级结果
     */
    public GuideUpgrade upgradeAgentGuide(Path projectDir, String projectId) {
        return upgradeAgentGuide(projectDir, projectId, false);
    }

    /**
     * 同 {@link #upgradeAgentGuide(Path, String)}，{@code nativeSkill=true} 时（本轮已确认是原生网页技能）切到精简版指引。
     * 没显式指定时按项目目录里的原生技能接入记录、已有原生页面或已写入的原生标记判断，保证切换后保持不变。
     */
    public GuideUpgrade upgradeAgentGuide(Path projectDir, String projectId, boolean nativeSkill) {
        Path guide = projectDir.resolve("AGENTS.md");
        if (!Files.isRegularFile(guide)) {
            // 没有指引：补一份。旧项目也该拿到正确的创作依据。
            writeAgentGuide(projectDir, projectId, nativeSkill || isNativeSkillProject(projectDir));
            return GuideUpgrade.WRITTEN;
        }
        String text;
        try {
            text = Files.readString(guide, java.nio.charset.StandardCharsets.UTF_8);
        } catch (IOException unreadable) {
            return GuideUpgrade.UNREADABLE;
        }
        /* 判断「是不是框架写的」要看任意版本的标记，不能只看当前版本 ——
           否则每次升版本（v2 → v3）旧文件都对不上，全被当成「用户改过」跳过，
           已有项目永远拿不到新指引。实测：25 个项目全部被跳过。 */
        if (FRAMEWORK_MARKER.matcher(text).lookingAt()) {
            boolean nativeGuide = nativeSkill || text.contains(NATIVE_PROFILE_MARKER) || isNativeSkillProject(projectDir);
            // 已是当前版本：只在确实需要时重写，避免无谓改动文件时间
            if (text.equals(agentGuide(projectId, runtime(), nativeGuide))) {
                return GuideUpgrade.CURRENT;
            }
            writeAgentGuide(projectDir, projectId, nativeGuide);
            return GuideUpgrade.UPDATED;
        }
        /* 没有标记：可能是用户改过的。不覆盖，如实报告，让用户自己决定。 */
        return GuideUpgrade.SKIPPED_USER_EDITED;
    }

    /**
     * 用指定项目 ID 重写指引。
     *
     * @param projectDir 项目目录
     * @param projectId  项目 ID
     */
    private void writeAgentGuide(Path projectDir, String projectId, boolean nativeSkill) {
        writeText(projectDir.resolve("AGENTS.md"), agentGuide(projectId, runtime(), nativeSkill));
    }

    /**
     * 项目是否用原生网页技能制作：已有 {@code mv/index.html}，或 {@code .fengmotion/integrations/} 下有
     * {@code execution=native-page} 的接入记录。
     */
    public static boolean isNativeSkillProject(Path root) {
        if (root == null) return false;
        if (Files.isRegularFile(root.resolve("mv/index.html"))) return true;
        Path integrationsDir = root.resolve(".fengmotion/integrations");
        if (!Files.isDirectory(integrationsDir)) return false;
        try (var stream = Files.list(integrationsDir)) {
            return stream.filter(p -> p.getFileName().toString().endsWith(".json") && Files.isRegularFile(p))
                    .anyMatch(p -> {
                        try {
                            return Files.readString(p).contains("\"native-page\"");
                        } catch (IOException ignored) {
                            return false;
                        }
                    });
        } catch (IOException ignored) {
            return false;
        }
    }

    /** 指引升级结果。 */
    public enum GuideUpgrade {
        /** 原本没有指引，已补写 */
        WRITTEN,
        /** 是框架旧版，已更新 */
        UPDATED,
        /** 已是当前版本 */
        CURRENT,
        /** 无框架标记（可能是用户改过的），未改动 */
        SKIPPED_USER_EDITED,
        /** 文件读不出来，未改动 */
        UNREADABLE
    }

    /**
     * 删除指定路径，可用于清理创建失败后留下的空目录；不会递归删除内容。
     *
     * @param projectPath 要删除的路径
     * @throws IOException 路径不存在、目录非空或文件系统操作失败
     */
    public void deleteEmpty(Path projectPath) throws IOException{
        Path path = projectPath.toAbsolutePath().normalize();
        Files.delete(ManagedPaths.child(path.getParent(), path));
    }
}
