package com.fengmotion.server.project.service;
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
        Path marker = projectDir.resolve(IDENTITY_FILE);
        if (Files.isSymbolicLink(marker)) throw new IOException("项目身份标记不能是符号链接");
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
        if (!Files.isRegularFile(marker, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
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
    static final String GENERATED_MARKER = "<!-- fengmotion:agent-guide:v12 -->";

    /**
     * 识别任意版本的框架标记。
     *
     * <p>用来判断「这份指引是框架生成的」，与「这是哪一版」无关。
     * 只看当前版本会导致每次升级都把所有旧项目当成用户自维护而跳过。</p>
     */
    private static final java.util.regex.Pattern FRAMEWORK_MARKER =
            java.util.regex.Pattern.compile("<!--\\s*fengmotion:agent-guide:v\\d+\\s*-->");

    private void writeAgentGuide(Path projectDir) {
        writeText(projectDir.resolve("AGENTS.md"), agentGuide(projectIdOf(projectDir), runtime()));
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
        return Path.of(runtime.remotionDir()).toAbsolutePath().normalize().resolve("kit").resolve("v1").toString();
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
     * 生成当前的 agent 指引正文。
     *
     * @param projectId 项目 ID（可能是占位符）
     * @param runtime   要填入的运行时路径
     * @return 指引全文
     */
    private static String agentGuide(String projectId, GuideRuntime runtime) {
        return GENERATED_MARKER + """
                # 这个项目怎么创作

                你在一个 FengMotion 项目目录里工作。这个项目按 **workflow-v0.1.1 的 Prompt-first**
                路径创作：先读用户原文，决定画面，再写 Remotion 代码，渲染出来看片、修改。

                **不要先把整部片写成一份「场景 JSON」。** 那种做法只能表达文字、颜色和时长，
                画面里没有可看的东西；去掉字幕就什么都看不懂 —— 这不是这个项目要的片子。

                ## 创作依据（先读这些）

                - `prompt.original.md`：用户原始需求，**逐字保存，不要改写**。这是创作依据。
                - `corrections.md`：用户后续纠正，较新的优先。
                - `decisions.md`：已确认或已推翻的关键决定。
                - `references/`：用户提供的参考与素材。
                - `qa/passes/`：每轮渲染与观察记录。

                原文与摘要冲突时以原文为准。看不懂需求就先问，不要自己编一个。

                %s
                ## 工程骨架与依赖（动手写代码前先看）

                **依赖由 FengMotion 共享运行时提供**：`remotion`、`react`、`react-dom`、`@remotion/*`
                在打包时自动解析，项目里只放源码。**不要** `npm install` / `pnpm` / `yarn`，
                不要创建或链接 `node_modules`，不要为装依赖写 `package.json` —— 那只会浪费时间，
                而且装进来的版本和后端渲染用的不一致。

                **新项目还没有 `src/` 时，先执行起步命令**（数字按需求改；在项目目录里执行）：

                ```bash
                %s
                ```

                它写入 `film.config.json`、`src/index.tsx`（注册 Composition）、`src/film.ts`（尺寸/帧率/时长）
                和 `src/Scene.tsx`（演示从动效组件包导入的占位画面）。`src/Scene.tsx` 第一行有占位标记
                `fengmotion:starter-placeholder`：**写入真实画面后删掉这一行**。标记还在时，后端认为
                「还没有画面」，不会出片。已有 `src/` 的项目不要再跑起步命令，直接改现有源码。

                `film.config.json` 的约定：
                - `entry`：入口文件，相对项目根，放在 `src/` 下（通常 `src/index.tsx`）。
                - `compositionId`：与入口里 `registerRoot` 注册的 `<Composition id>` 完全一致。
                - `width` / `height` / `fps` / `durationInFrames`：与 Composition 一致；改规格时两处一起改。
                - `kit`：动效组件包版本（如 `"v1"`），起步命令会写好；**不要改它**，没有这个字段时按 v1。

                ## 动效组件包（数据、数字、Logo、卡片、转场优先用它）

                共享运行时自带一套写好、验过的动效组件，导入名固定为 `@fengmotion/kit`（不用安装）：

                ```tsx
                import {CountUp, BarChart, TextReveal, StaggerIn, FeatureCard, LogoReveal, SceneSequence, SafeArea} from '@fengmotion/kit'
                ```

                | 组件 | 用途与一行示例 |
                |---|---|
                | `CountUp` | 数字滚动：整数/小数/百分号/千分位/万·亿，等宽不抖、不裁切。`<CountUp to={1200000} unit="万" suffix="篇" fontSize={160} />` |
                | `BarChart` | 柱状图：逐根生长、柱顶数字同步滚动、高亮某根、网格/基线。`<BarChart data={[{label:'2020',value:5.4}]} valueFormat={{decimals:1,suffix:'%%'}} highlightIndex={5} />` |
                | `LineChart` | 折线图：从左到右画出、数据点与数值依次出现。`<LineChart data={data} valueFormat={{suffix:'%%'}} />` |
                | `TextReveal` | 文字入场：中文默认按字，也可按词/按行；上浮/淡入/模糊/遮罩。`<TextReveal text="你的想法，值得被记住" fontSize={130} />` |
                | `StaggerIn` | 子元素依次入场（卡片、列表、图标）。`<StaggerIn stagger={10}>{cards}</StaggerIn>` |
                | `FeatureCard` | 功能卡片：图标位 + 标题 + 描述，配合 StaggerIn。`<FeatureCard icon="⚡" title="秒速记录" description="…" />` |
                | `LogoReveal` | Logo 入场：图片（public/ 下的相对路径，如 `uploads/logo.png`）和/或文字标，弹出/缩放/遮罩/擦除。`<LogoReveal text="Inkwell" />` |
                | `SceneSequence` / `sceneTimeline` | 多镜头串联 + 转场（fade / slide-left / wipe-right / zoom…）；`sceneTimeline(scenes, 转场帧数).total` 就是片长。 |
                | `SafeArea` / `CenterGrid` / `layoutGuide` | 16:9 与 9:16 安全区（内容默认居中）、等宽网格、字号建议值。 |

                - **数据、数字、Logo、功能卡片、多镜头转场这几类画面，先用组件包**：参数都有默认值，改颜色、字号、时机即可。
                  自己从零写数字滚动和图表最容易出错（数字被裁一半、终值不准），而且要反复截帧修。
                - 组件包不够用（特殊图形、质感、运镜）时**照常自己写**，也可以和组件混用。
                - **参数说明在组件源码里**（每个组件一个 `.tsx`，props 类型上逐项有注释和默认值）：用之前先 `cat` 你要用的那个文件看一眼，
                  比自己重写快得多。源码目录（只读，不要改、不要复制进项目）：
                  `%s`
                - 组件内 `useCurrentFrame()` 相对所在 `<Sequence>` 计时，用 `delay` 调起始时机；`BarChart` 的 `highlightAt` 控制高亮开始帧。

                ## 版面（画面饱满，不要缩在一角）

                - **主体占画面主要区域**：标题、图表、卡片组这类主体应占安全区的大部分（宽度通常 60%%–90%%），
                  整体居中或按明确的构图对齐。**不要把唯一的内容挤在左上角、只占下半屏，或让一半画面空着。**
                - 安全区：16:9 左右留约 5%%（1920 宽时 ≈96px）、上下约 8%%（≈86px）；9:16 左右约 7%%、上下约 6%%。
                  直接用 `<SafeArea>` 包住每一镜的主体即可。
                - 字号建议（1920×1080）：开场大字 110–150px，镜头标题 64–80px，卡片标题 40–48px，正文 26–34px，注释/数据来源 22–26px；
                  竖屏按短边等比例换算（`layoutGuide(width, height).type`）。
                - 多元素用 flex / `CenterGrid` 排布，少用写死的 `left/top` 绝对坐标，免得换尺寸后跑位。

                ## 看几帧自检（不出视频、不登记版本）

                想确认文字落位、颜色、动画起止，用这条命令渲染指定帧为 PNG（在项目目录里执行）：

                ```bash
                %s
                ```

                - `--stills` 写逗号分隔的帧号，范围 0 到 durationInFrames-1，一次最多 24 帧；
                  入口与 composition 从 `film.config.json` 读。输出 `frame-00000.png` 这样的文件，打开图片看即可。
                - `--out-dir` 用 `qa/passes/NN` 这类目录，不能放进 `src/`、`public/`。
                - 一次通常 10~60 秒。**不要**自己用 esbuild / webpack / Playwright 打包截帧，也不要 mock remotion。
                - 先想清楚要验证什么再挑帧（开头、动画中段、结尾各一帧通常就够），不必大批量抽帧；
                  多镜头的片子一轮里每镜挑 1–2 帧，一次看全，而不是一镜一轮。
                - 自检是你的工作过程：看完按结果改画面，**不要在给用户的回复里提**看了几帧、怎么看的。

                **自检次数是硬限制**（一次 = 跑一次上面的命令，目录用 `qa/passes/01`、`02`…递增）：
                新建一部片每个任务最多 6 次，修改类任务（小改、圈定范围、精确目标）最多 3 次，计数由截帧命令自己记。
                成功时结果里的 `stillsBudget.remaining` 是剩余次数；用完后命令不再出帧，退出码为 3，
                并返回「自检次数已用完：请按现有画面完成，并在回复里说明还有哪些已知问题」。
                - 通常 2–3 次就够：每次只修看得见的明确问题（裁切、错位、重叠、数字不对、版面空），不为细枝末节反复打磨。
                - 次数用完就**直接结束**：不要换参数、换目录重试，不要删改 `.fengmotion/` 下的文件，也不要自己搭截图工具绕过；
                  在最终回复「没做到的地方」里用画面语言写清还差什么（如「结尾 Logo 出现得略早，下一轮可以再调」）。

                **需求清单**：后端会把用户原话里能逐字核对的项（引号里的文字、数值、时长、画幅）
                列进指令并写进 `qa/requirements.json`，出片前对照工程逐项核对；有缺失会让你补一轮。
                自检时除了看好不好看，也要对照这份清单：文字逐字写进画面，
                「从 0 涨到 1/30」这类要求结尾必须停在 1/30，不要多走。

                ## 后端接口地址

                下面所有接口都用环境变量 `FENGMOTION_API_URL` 拼地址（形如 `http://127.0.0.1:<端口>/api`）。
                FengMotion 每次启动端口可能不同，**不要自己猜端口，也不要写死 8080** ——
                那可能是别的进程，请求会卡住或拿到别处的数据。
                变量为空说明这次不是由 FengMotion 启动的，接口不可用，如实说明，不要换端口重试。

                ## 创作方式（方法，不是必过门槛）

                下面这些是 workflow-v0.1.1 Prompt-first 的推荐做法，**按项目需要采用，不是每个需求都要走完的流程**。
                用户明确要求的表达形式、风格或结构，优先于这里的建议。

                - **先想清画面再写代码**：这条片的视觉命题、关键画面、光与镜头是什么？
                  需要时记进 `lookdev-brief.md`。一句话的简单需求，可能几行代码就够了，不必为此写一份完整 brief。
                - **能算的先算**：构图、字号、安全区、时长、缓动这些能写成规则的就别靠反复渲染试。
                  `workflow-v0.1.1/prompt-first/templates/visual-encoding.ts` 是骨架，按需复制，不必强行套用。
                - **渲染用来验证算不出来的东西**：材质、光、合成、文字实际落位。
                  不必大批量抽帧；想验证什么，就先说清假设再看对应的帧。
                - **看片后再改**：需要留痕时把这一轮的渲染与观察记进 `qa/passes/NN/`。

                ## 工作流工具（真实路径，可直接执行）

                workflow-v0.1.1 的校验工具装在下面这个绝对路径下（不是项目目录里，用相对路径找不到）：

                ```
                %s
                ```

                常用的几个（用 `node` 执行，参数一般是项目目录）：

                - `prompt-first/tools/validate-shot-plan.mjs` —— 检查镜头计划是否可执行（Prompt-first 的主校验）
                - `prompt-first/tools/validate-animatic-review.mjs` —— 检查动画预览与审阅记录是否成对
                - `gates/tools/validate-gates.mjs` —— 各层 gate 的总校验
                - `intent/tools/validate-intent.mjs`、`execution/tools/validate-execution.mjs` —— 意图与执行层

                **它们是判断工具，不是必过门槛**：Prompt-first 不要求每部片都逐层填完这些文件。
                简单需求几步代码就够了，为了「走完流程」去补一堆用不上的文档是浪费时间。
                但**只要你写了 `film-plan.md` 这类结构化文件，就该跑对应校验**，
                别把一份自己都没验过的计划当依据。

                ## 语义检索（创作前查一次）

                三库（素材/参考片/特效）与外部能力库（风格 51 个、镜头卡 136 张、Remotion 组件）
                统一建了语义索引。**用自然语言查，不要靠猜**：

                ```bash
                curl -sG "$FENGMOTION_API_URL/retrieval/search" \\
                  --data-urlencode "q=镜头快速推近背景被拉开的眩晕感" --data-urlencode "limit=8"
                ```

                - 中文查询必须用 `--data-urlencode` 传：直接拼进网址，后端会拒绝这个请求。
                - `q` 写你想要的**视觉感受**，不是库里的术语。说「老电影那种颗粒感」比说「film grain」更容易命中。
                - `kinds` 可选：`technique`（特效）、`capability`（风格/镜头卡/组件）、`asset`、`reference`。
                - 返回 `score` 是相似度（0–1，越大越像），`text` 是命中的原文片段，`id` 是资源标识。

                **什么时候查**：定视觉方向（lookdev）、排镜头计划（film-plan）、需要具体动效写法时。
                一句话的简单需求查一次就够；没有匹配就写一句「已检索，无匹配」再自己设计。

                **检索不可用时**：响应里 `usable` 为 false，或 `status` 是 `INDEX_NOT_READY`、
                `DEGRADED_LITERAL_*`（退回字面匹配）时，说明这次没有真正做语义比对。
                不要反复重试、不要换写法硬查，也不要因此停下：在 `decisions.md` 记一句
                「检索不可用（索引未就绪 / 退回字面匹配），本轮自行设计」，然后按需求直接做。
                给用户的回复里最多带一句「这次没能参考素材库」，不要展开解释索引。

                ## 三个资源库（素材 / 参考片 / 特效）

                应用里有三个库，它们**不在项目目录里**，要靠下面的接口取：

                ```bash
                curl -s "$FENGMOTION_API_URL/assets?limit=20"                    # 素材库
                curl -s "$FENGMOTION_API_URL/reference-videos?limit=20"          # 参考片库
                curl -s "$FENGMOTION_API_URL/fx-techniques?limit=100"            # 特效库
                ```

                **什么时候该去查**：用户说「找个合适的素材」「用手法像某某的片」「加个转场特效」
                这类没点名具体条目的要求时，**先调上面接口看库里有什么**，再决定用哪个；
                不要凭空编一个素材名或假装用了某条参考片。

                **用户已经点名给资源时**，本轮的项目目录里有一份 `resources-in-use.md`，
                里面写了每个资源的绝对文件路径、用途（放进画面 / 仅参考 / 音频 / 资料）与
                参考片的具体时间区间。**按那份文件用，不要自行更改用途**：
                「仅参考」的不要去改画面，「用作画面」的必须真的出现在成片里。

                用户上传了音频时，那份文件里该条目带有系统从音频本身测得的节拍（BPM、首拍、
                逐拍秒数、重拍、段落）。你听不到音乐：卡点时以这些数据为准，不要按经验或用户口述去猜 BPM；
                切点用 `Math.round(beatSec * fps)` 换成帧号。写明「没有检测到稳定节拍」时，不要编造节拍。

                带人声的音频/视频（或用户上传的 `.srt`）在 `public/captions/` 下有系统生成的字幕：
                `<资产名>.json` 是 `@remotion/captions` 的 Caption[]（逐字时间），`<资产名>.srt` 是句子级 SRT，
                用 `fetch(staticFile('captions/<资产名>.json'))` 读取；字幕时间以它为准，不要自己编时间戳，
                写明「转写不可用」或「没有人声」时如实告诉用户。素材画面里已经烧录了字幕时，先抽帧看清它的位置，
                再决定新字幕放哪里（避开或盖住旧字幕），不要两层字幕叠在一起。

                素材与参考片是真实文件，用 `staticFile()` 引用前要先复制进项目的 `public/`
                （参考片按需抽帧观察，但成片里不得出现它的画面）。
                特效是「技法说明 + 做法步骤」，照着它写代码，不是一段可直接调用的组件。

                ## 出片（当前能力的真实边界，别当成全能）

                现在后端只有一个渲染接口，它接受的是**场景 props**：

                ```bash
                curl -s -X POST "$FENGMOTION_API_URL/projects/%s/renders" \\
                  -H 'Content-Type: application/json' \\
                  -d @film.json
                ```

                `film.json` 形如 `{width, height, fps, backgroundColor, color, scenes:[{id, text, subtitle, color, backgroundColor, backgroundImage, durationSeconds, textAnimation, transition}]}`。

                **这条路径的局限要说清**：它只经共享的 `Film` 组件按字段装配画面，
                能表达背景图、文字动画和转场，但表达不了复杂的运镜、光、材质与合成。
                拿它做氛围短片会得到一张张「会动的字幕卡」。
                所以：**它是验证与兜底手段，不是创作方式**。真正的画面要靠你在本目录里
                写 Remotion 源码。写完把 `film.config.json` 的 `entry` 指到入口，
                由后端渲染你的工程（你不需要自己调渲染接口）。

                产物落在本项目 `renders/`，用户能在工作台「产物」页看到并播放。

                ## 最终回复（写给创作者，不是开发者）

                读你回复的是做视频的人，他只关心画面。最后一段回复用画面语言写：

                1. **画面里是什么**：背景、主体、文字、颜色、动作与节奏（如「黑底正中一行白色大字，前 1 秒淡入，之后缓慢放大」）。
                   小修改只说改到的部分即可。
                2. **这一版改了什么**：按用户这次的要求说结果，如「圆环线条加粗了一些，颜色和节奏没动」。
                3. **没做到的地方**：只有用户要求的某一项真的没做到、或做法与要求不同，才平实说一句原因；
                   都做到了就不写这一条，也不要补「暂无」。

                **回复要与工程一致**：回复里的时间点、秒数、数值、文字必须来自工程里的实际常量
                （合成的 durationInFrames / fps、时间轴或分镜配置、源码里的文字）。写回复前先把这些常量读一遍再写，
                不要按最初的打算写（例如计划切点在 0/2/4/6 秒，实际代码是 0/1/2/3 秒，就写实际的）；
                拿不准就不写具体秒数，只描述先后顺序。

                **回复里不要出现内部机制**：静态帧 / 抽帧 / 截图检查、源码提交或保存、后端校验、
                是否出片由谁决定、占位标记、入口文件、Composition、组件名、文件路径、打包 / 编译，
                以及这份指引本身。这些是你的工作过程，不是创作者要读的结论。例如下面这类话都不要写：
                「这次只做了静态帧检查」「源码已提交，是否出片由后端校验后决定」
                「技术方面：入口、镜头名与代码一致，占位标记已清除」。

                - 用户圈定了时间段或画面区域时，用一句画面语言说明改动范围，
                  如「只改了 1.0–2.1 秒中间方块的动作，其余画面没动」；改动波及了范围外的画面要明说。
                - 不必声明「没有连续播放审片」或说明自检范围。
                - 出片与否界面会显示：不要说「已出片」，也不要编造视频路径。
                - 检索不可用时最多一句「这次没能参考素材库」。

                ## 注意

                - 一次渲染通常 10~60 秒，不要设太短的超时。
                - 不要伪造渲染结果：没出片就说没出片，不要编一个路径。
                - 如果只能用上面那条场景 props 路径，就明确告诉用户「这一版是文字卡，画面还没做」，
                  不要把它描述成完成的创作。
                """.formatted(com.fengmotion.server.harness.client.DshNarration.guideSection(),
                starterCommand(runtime), kitSourceDir(runtime), stillsCommand(runtime),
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
        Path guide = projectDir.resolve("AGENTS.md");
        if (!Files.isRegularFile(guide)) {
            // 没有指引：补一份。旧项目也该拿到正确的创作依据。
            writeAgentGuide(projectDir, projectId);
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
            // 已是当前版本：只在确实需要时重写，避免无谓改动文件时间
            if (text.equals(agentGuide(projectId, runtime()))) {
                return GuideUpgrade.CURRENT;
            }
            writeAgentGuide(projectDir, projectId);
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
    private void writeAgentGuide(Path projectDir, String projectId) {
        writeText(projectDir.resolve("AGENTS.md"), agentGuide(projectId, runtime()));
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
        Files.delete(projectPath);
    }
}
