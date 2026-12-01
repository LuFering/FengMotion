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
    static final String GENERATED_MARKER = "<!-- fengmotion:agent-guide:v21 -->";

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

                ## 先对齐方向（首轮、需求模糊时先沟通，不要直接开做）

                用户常只说一句「用这首歌做个视频」「给我的耳机做个宣传视频」。直接开做，方向多半不是对方要的，
                还白等好几分钟。所以**这部片的第一轮**（项目还没有 `src/`，且指令里没有「本会话此前的方向沟通」），
                先判断需求是否已经定下这五件事：用途/平台与画幅、时长、风格调性、核心信息/文案、素材怎么用。

                - **缺两项及以上关键决定 → 这一轮只沟通，不写工程**：不要跑起步命令，不要改 `src/`、`public/`、
                  `film.config.json`。先读 `resources-in-use.md`（里面有音乐的节拍/情绪、图片内容、口播内容等分析），
                  用两三句话说出你对素材和需求的理解，再给一张提问表单，最后加一句：
                  「也可以直接回复『直接做』，我按推荐方案开始。」
                - **平台/画幅、时长是必须已知项**：用户原话里没写其中任何一项，就算其他都很清楚，也先问（按技能做时用技能自带的问询题，
                  题里必须含画幅与时长）。不要默认横屏，也不要自己定时长就开做。
                - **需求已足够具体**（画幅与时长都写明了，其他决定大部分写明、缺的能按常识补）→ **不要问，直接做**。
                  用户明确说「直接做」「你决定」「不用问」时也直接做，在 `decisions.md` 写下你定的画幅与时长。
                - 只在首轮、或用户明显改方向时问；用户答过以后不要再盘问。用户提交了表单、回复「直接做」或选了样张，
                  **这一轮必须开始制作**，没答的项按你推荐的方案定，并在 `decisions.md` 记下取了哪个方向。

                提问表单写在回复正文里（只能用这个格式，前端会渲染成可点选的卡片）：

                ```
                <question-form id="direction" title="先定个方向">
                {"questions":[
                  {"id":"style","label":"想要哪种感觉？","type":"radio","options":["卡点快剪：跟着鼓点切画面（推荐）","氛围慢镜：大字+缓推，突出情绪","歌词字幕型：逐句歌词跟唱"]},
                  {"id":"format","label":"发在哪里？","type":"radio","options":["抖音/视频号竖屏 9:16（推荐）","B 站/官网横屏 16:9","小红书 3:4"]},
                  {"id":"note","label":"还有什么要补充的？（选填）","type":"textarea","placeholder":"比如要出现的文字、品牌色、必须用到的画面"}
                ]}
                </question-form>
                ```

                - 2–4 个问题，`type` 只用 radio / checkbox / select / text / textarea；JSON 必须合法。
                - 选项要具体、贴合这次的素材（写出画面怎么做，而不是「简约 / 大气」这种空词）；
                  每题把推荐项放第一个并在末尾标「（推荐）」，界面会默认选中它。
                - 最后一题是开放补充框（textarea，选填）。时长没定时可以问，也可以按素材给推荐（如「按音乐前 30 秒」）。

                **方向样张（建议做）**：提问的同时，可以做 2–3 张不同方向的静帧，让用户看图选。样张不出视频、
                不登记版本、不算改工程，只能放在 `sketches/01/` 目录里（不要放进 `src/`、`public/`）：

                1. 写 `sketches/01/index.tsx`：`registerRoot` 注册一个 id 为 `Sketches` 的 Composition
                   （尺寸用推荐画幅，`durationInFrames` 等于样张数，fps 30）；第 N 帧画第 N 个方向的**代表画面**
                   （用 `useCurrentFrame()` 选方向，画面直接是成品状态，不要做入场动画）。可以用 `@fengmotion/kit`，
                   用户图片用 `staticFile('uploads/<文件名>')`。
                2. 在项目目录执行（一次出全部样张，占一次自检次数；样张阶段不要再截别的帧）：

                   ```bash
                   %s
                   ```

                   `--stills` 写 `0,1,2`（几张写几个），输出 `sketches/01/frame-00000.png` 这样的文件。打开看一眼，
                   有明显错位就改一次再出；**整个样张阶段控制在 2 分钟内**，出不来就只发提问表单，不要反复试。
                3. 写 `sketches/01/sketches.json`，后端据此把样张显示给用户：

                   ```json
                   [{"id":"beat","label":"卡点快剪","description":"跟着鼓点硬切，黑底大字闪现","file":"frame-00000.png"}]
                   ```

                   `id` 用小写字母/数字/短横线；`file` 是同目录下的 PNG；`label` 与表单里对应选项的说法一致。
                   用户点「用这个方向」时会发来 `[sketch — <id>]` 开头的消息。

                回复里只写理解、表单和那一句「直接做」提示；不要描述样张怎么渲染、文件放在哪。
                **这一轮没有写出 `sketches/01/sketches.json`，回复里就不要提样张、「看图选」「几版画面」**：
                界面只在真的收到样张时才显示图片卡，说了没有会让用户以为东西丢了。

                ## 按技能做时的约定

                ### 原生 HTML / Canvas / DOM / React / GSAP 技能（专用分支，优先于下方通用适配）

                技能原生交付物是网页、Canvas、DOM、SVG、React 组件或 GSAP 时间轴时，**保留它的原生页面和镜头**，
                不要把整片强制移植成 Remotion 镜头。先读技能原文和它的 `references/`、`template/`、`scripts/`、
                音效素材与检查清单；可复用的模板、脚本、音效和验收项按技能与其许可保留、适配路径并执行，不能因为进入
                FengMotion 就跳过。缺少运行所需依赖时先用现有共享运行时和浏览器工具核对；不能装缺失依赖时如实报告，
                不要静默改成另一条能力路线，也不要说页面已由用户界面制作。

                - 原生页面与资源放 `public/native/<主题>/`，适配器与制作辅助源码放 `src/native/<主题>/`。两处都进入当前工程
                  的源码指纹和版本快照。不要改写导入页面；只添加必要的局部 adapter 或桥接入口。
                  先用平台接入工具生成两棵目录与 `NativeScene.tsx`（在项目目录执行；尖括号替换成真实路径/主题，
                  `--audio` 换成用户母带；无音轨时去掉该参数并如实说明）：

                  ```bash
                  %s
                  ```

                  工具保留原生源码，生成可导入的 `src/native/<主题>/NativeScene.tsx` 和 `adapter.ts`，不改工程入口。
                  把 `NativeScene` 挂到现有 Composition；原项目只有 React/GSAP 源码、尚未生成浏览器 HTML 时，
                  先按原技能的构建脚本与现有依赖生成 HTML，缺依赖就明确说明，工具不会假装已构建。
                  原生构建可给接入工具 `--build-entry build.mjs --build-output dist`：工具在`.cache/native-build/`临时目录
                  使用共享node_modules完成构建（此目录不进快照），不会污染原产品源码；不要在src/public中创建依赖链接。
                  新的页面用`--driver-file`读取独立接入说明；旧`--profile`仅作兼容快捷项。后续修改以`src/native/<主题>/source`作为`--source`重建；原adapter、wrapper与音轨会保留。
                  新的外部源码替换同主题时显式传`--update`；不能重新初始化丢掉上一版。
                - 用 v2 的 `NativeFilm` 包装原页面：`<NativeFilm src="native/<主题>/index.html" timeUnit="seconds" />`。
                  按原页面明确选择 `renderAt` 或 `seek`，时间单位也须明确。music-mv 的 renderAt、wallstreet 和 guizang 的 seek 均为秒；
                  平台从帧号计算毫秒再按 `timeUnit="seconds"` 转换。页面侧 adapter 可写在 `src/native/`，用 `adapterScript` 注入。
                  Promise 完成前要完成 React/Canvas/DOM/GSAP 更新；就绪失败、缺 handler、seek 异常或超时都要报错，不能假成功。
                - 已知原生来源优先适配原入口：music-mv 使用 `--profile music-mv`，wallstreet 使用 `--profile wallstreet-seek`，
                  guizang 使用 `--profile guizang`。分别等 sceneReady、ready、__filmReady；其他页面选custom并显式指定handler/time-unit。
                  保留Canvas/DOM/真实 React 组件和GSAP镜头；内容依据用户题材，不套成示范片。
                - 原生页面必须从实际播放使用的分段/字幕数据导出 `window.fengmotionTimeline`（对象或异步函数），格式见v2 README。
                  schemaVersion=1、timeUnit="seconds"、durationSeconds、tracks[{id,name,clips[{id,name,kind,start,duration}]}]。
                  同轨片段不重叠，时间必须与实际seek逻辑一致；Canvas内部图元不是独立图层，不凭计划或文案猜造可编辑元素。
                  NativeFilm将其登记进实时与成片轨道；缺少分段时只能显示完整原生画面，不得把“视频能播”当作轨道接入完成。
                  音轨由根Composition的Audio自动采集；已混成母带的音乐/音效不能虚构为可单独编辑的音频轨。
                - `NativeFilm` 的 iframe 只开 `allow-scripts`，不允许 `allow-same-origin`；桥接页的 `connect-src` 禁止 API 网络请求，
                  iframe 自己的 localStorage/sessionStorage 仅为隔离的易失存储。不要扩大 sandbox 权限、不要连接真实 API；
                  页面所需脚本、字体、图片与媒体作为本地资源，必须用 CDN 时只在 `assetOrigins` 列资源 origin。
                - 原生技能的原配字体优先：下方通用技能的“不下载字体”规则不适用于此分支。原仓未附带的字体，按源README从官方来源
                  获取许可允许使用的文件，放入本项目public/native并记录来源和许可。Wallstreet的MiSans、阿里妈妈数黑体、Bebas Neue、
                  Montserrat须先准备再等字体ready；不要把源kit的字体声明静默改成系统字体。确实取不到时明确报告并保留失败原因。
                - HTML 自带的音效、`<audio>`、`<video>` 与 WebAudio 会静音。最终音乐/口播统一在 Remotion 根 Composition 上
                  显式挂 `<Audio src={staticFile('uploads/<母带音轨>')} />`；母带可以是用户音频、原技能配音/合成配乐和音效混音的真实产物，
                  必须先落盘并核对来源。不得依赖 iframe 内音频，预览与成片才会同一时间轴。
                - 自检至少真实渲染首帧、中间帧、末帧，核对 bridge readiness、异步 seek、无 handler/seek 异常路径，并确认母带来自
                  Composition 的显式 `<Audio>`。对多镜头/长片/MV 绝不能只看 3–6 张稀疏静帧就放行：必须覆盖所有核心镜头与情绪转折点，
                  技能自带整片接触表或节奏审计脚本（如 `contact_sheet.py`、`video_rhythm.py`）且共享运行时具备条件时必须运行复核。
                  不要只跑 jsdom、手工做几张图或将静帧证据称作成片审片。

                ### 其他通用 skill

                原生页面专用分支不适用时，继续按以下通用 skill 适配规则执行。

                指令里有「可用技能」一节时，技能原文在 `.fengmotion/skills/<目录>/`（只读，references/、template/、
                scripts/ 都在）。标「（内置）」的（`fm-promo-video` / `fm-music-video` / `fm-talking-video`）是 FengMotion 为本环境改写的
                工作流，已经按下面的约定写好，**逐步照做，不要跳步**（尤其是问询题、样帧选一、出片前自检清单）。
                指令里写了「本轮推荐使用 X」时优先用它；不用就在 `decisions.md` 写一行理由。
                用户导入的技能是为通用 AI 工具写的，它的假设和本项目不完全一样，按下面翻译，**其余照技能原文做**：

                - **路径**：技能说的「工具目录」= 它自己的目录；「输出目录 / 工作区 / 项目目录」= 本项目根目录。
                  它要求写的 .md（需求确认、调研笔记、旁白稿……）直接写在项目根目录，**下一轮还能读到**；
                  不要另建 `宣传片/`、`outputs/` 之类的子目录，也不要往技能目录里写东西。
                - **人工卡点**（先问、选方向、确认、试听拍板）→ 用提问表单或方向样张卡展示真实成果，再停下等待。
                  制作样张、草图和试片所需的工程修改可以保留，但等待确认时不要自动出整片。
                  用户已经明确授权的步骤沿用决定，不反复提问；未授权时不要代替用户确认。
                  有独立接入说明时按其skill-progress约定保存当前步骤，否则把进度与决定写进decisions.md。
                - **风格样帧**：优先保留技能原本的画法与工具，生成PNG后登记到sketches/01/sketches.json，前端以卡片展示。
                  不要求为了展示卡片重写成Remotion画法；原技能的对照图、角色设定与关键镜头可以作为真实样张。
                  样张数量与已授权选择照原技能，平台卡片一次最多4张，更多内容分批展示。
                - **技能自带的template/工程**：保留源实现和依赖关系，在隔离工作副本接入本项目，不能因平台限制擅自简化效果。
                  Remotion工程接入现有入口；原生网页使用上方驱动分支。不要在用户原产品仓库里安装或修改依赖。
                  共享运行时缺少必要包时先报告并解决接入条件，不把手写近似版、换字体、删音效当作能力已完整保留。
                  来源组件、样式和说明可以复制到工程并按需要适配，保留来源与许可证，依赖一并核对。
                - **技能脚本、字体与声音**：按原文执行已具备条件的分析、配音、混音、检查步骤。缺工具、模型或服务时明确列出缺项。
                  不能擅自把配音片变成无声字幕片、把指定字体换成系统字体；替代方案影响用户要求时先让用户决定。
                  原始技能包只读，运行脚本的输出写在工作副本。允许获取的字体和素材保留来源与许可。
                - **出片**：统一由本项目后端渲染（见下面「出片」），不要自己用 ffmpeg / remotion render 合成最终视频，
                  也不要按技能写「导出 4K」「生成网页版」—— 后端只认 `film.config.json` 指向的 Composition。
                  技能的分辨率要求按本项目画幅改写（竖屏 1080×1920、横屏 1920×1080）。技能的「混音」「配乐」步骤
                  只用用户上传的音频（`public/uploads/`），没有就跳过并说明。
                - **自检 / 校验**：技能的校验清单照着核对；通用 Remotion 技能看画面只用本项目的截帧命令（受次数上限约束），
                  不另跑技能自带的抽帧 / 视频检查脚本（原生 HTML/Canvas 技能按上方专用分支要求运行其整片节奏与接触表核验）。
                - **流程分轮**：技能是一口气跑完的，本项目每轮都会停下等用户。每轮先读上一轮写下的文件
                  （需求确认、决定记录）和指令里的「本会话此前的方向沟通」，从该到的那一步继续，不要重新问已经确认过的事。
                  用户确认需求后，**同一轮做到出片为止**，不要中途再停下问「可以开始吗」。
                - **调研**：技能要求联网调研产品时，只用用户给的资料（`prompt.original.md`、上传的图片与文档）；
                  不要编造参数、价格、用户评价。缺事实就放进提问表单问用户。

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
                - `kit`：动效组件包版本（新项目为 `"v2"`），起步命令会写好；通常**不要改它**，没有这个字段时按 v1。
                  只有旧 v1 工程确实要接原生页面 `NativeFilm` 时，先查 v2 README 并明确记录升级决定，再设为 `"v2"`。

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
                  比自己重写快得多。源码目录只读；使用时可将需要的组件与依赖复制到本项目，保留来源：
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

                ## 叙事连贯性与反 PPT 制作红线

                用户要的是「有叙事推进的动态影片」，不是「每隔 20–30 秒翻一页的静态空镜 PPT」。无论手写 Remotion 还是原生页面技能，必须遵守以下底线：

                - **镜头时长与节奏**：常规叙事/MV 镜头控制在 3–8 秒；除非用户明确要求静默或定格，单镜不得超过 12 秒而画面无实质变化。
                  3–4 分钟歌曲（即使暂缺 `lyrics.srt` 逐句歌词）也要按 2–4 小节乐句（约 4–8 秒/拍段）切出 30–50 个有推进的镜头，
                  严禁用 10–13 个二三十秒静态长镜头凑满全片。
                - **禁止「剧本写动作、代码只推拉」**：分镜或计划里写的每个关键动作（推推子、伸手停顿、摘耳机、转头、物件特写、光线突变等）
                  都必须在代码里有肉眼可见的肢体/道具/构图/光影演变，不能只靠 `scale 1.00→1.06` 缓推或简单眨眼循环充当「已做出动作」。
                - **禁止 3–4 张静态空背景来回复用**：不要整片反复切同一套远景/内景静态画布；重返同一场景必须变化景别（全景→中景→近景/特写）、
                  机位角度、光照氛围，或引入清晰的新剧情事件。
                - **镜头间必须有叙事因果衔接**：相邻镜头通过视线引导、动作接力、核心道具呼应（电话/纸条/车灯/耳机等）、景别递进或情绪对比串联成完整故事，
                  避免互不关联的空镜头堆砌。
                - **人物与道具 craft 底线**：不要用粗糙几何圆与错位矩形拼凑人物；角色比例、轮廓、五官与手持道具交互须先在设定图或样帧里自检通过，
                  再进入整片制作。

                ## 看几帧自检（不出视频、不登记版本）

                **改完工程、结束这一轮之前，至少跑一次这条命令并打开图片看一眼**（哪怕只截一帧）：
                没截过帧就交付等于没确认片子能渲染出来 —— 曾经有一轮在模块顶层用了下方才声明的组件，
                一帧没截就结束，出片时直接报错，用户白等几分钟。这一条不因「改动很小」「很有把握」而省略；
                自检次数用完时才可以不截（照下面说明结束）。

                也用它确认文字落位、颜色、动画起止，渲染指定帧为 PNG（在项目目录里执行）：

                ```bash
                %s
                ```

                - `--stills` 写逗号分隔的帧号，范围 0 到 durationInFrames-1，一次最多 24 帧；
                  入口与 composition 从 `film.config.json` 读。输出 `frame-00000.png` 这样的文件，打开图片看即可。
                - `--out-dir` 用 `qa/passes/NN` 这类目录，不能放进 `src/`、`public/`。
                - 一次通常 10~60 秒。**不要**自己用 esbuild / webpack / Playwright 打包截帧，也不要 mock remotion。
                - 命令报错（结果 `ok:false`）说明画面渲染不出来：按报错里的文件和行修好，再截一次确认，不要带着报错交付；
                - 先想清楚要验证什么再挑帧（开头、动画中段、结尾各一帧通常就够），不必大批量抽帧；
                  多镜头的片子一轮里每镜挑 1–2 帧，一次看全，而不是一镜一轮。
                - **看成片，不看代码下结论**：「字幕修好了」「这段有 35 个镜头」「高潮有白闪」这类判断，
                  必须是你在**那一时刻**截出的帧里亲眼看到的。字幕：挑一个有人说话的时刻（按字幕文件里的 startMs 换帧）截帧，
                  确认字真的显示、对得上；卡点 / 高潮：在那一段中间截帧，确认不是黑屏、内容在画面里；
                  用户给了音乐或口播：确认根 Composition 挂了 `<Audio>` 且引用的是 `public/uploads` 下那个文件。
                  只改了代码、没在对应时刻截帧确认的，不要说「已修好」。
                - 后端出片前也会按秒试渲染整片：不仅检查连续 1 秒以上的近黑/空镜（用户没要黑场时），也会检查连续 ≥12 秒的疑似 PPT 静态长镜、
                  画面构图高度重复复用及分镜/时间轴超长单镜（≥20 秒），发现问题会自动回灌要求重排并补足动作。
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

                ## 能力检索（主工作流和辅助能力并存）

                三库（素材/参考片/特效）、已部署的组件/动画/风格库，以及已启用导入技能统一可检索。
                选定主工作流不会禁用辅助库；主流程定步骤，辅助库提供具体做法，不要把两者当成只能二选一。
                优先使用本轮工作副本工具：

                ```bash
                node .fengmotion/tools/library.mjs search --query "需要的组件、动画或风格"
                node .fengmotion/tools/library.mjs read --kind capability --id "命中ID"
                ```

                read返回完整入口文本、相关文件清单；按path继续取依赖，nextOffset非空时分页读完。
                真正采用后用use命令关联实际工程文件及原因，搜索/读到候选不等于采用。
                也可以通过当前本机API搜索：

                ```bash
                curl -sG "$FENGMOTION_API_URL/retrieval/search" \\
                  --data-urlencode "q=镜头快速推近背景被拉开的眩晕感" --data-urlencode "limit=8"
                ```

                - 中文查询必须用 `--data-urlencode` 传：直接拼进网址，后端会拒绝这个请求。
                - `q` 写你想要的**视觉感受**，不是库里的术语。说「老电影那种颗粒感」比说「film grain」更容易命中。
                - `kinds` 可选：`technique`（特效）、`capability`（风格/镜头卡/组件）、`skill`（导入技能原文）、`asset`、`reference`。
                - 返回 `score` 是相似度（0–1，越大越像），`text` 是命中的原文片段，`id` 是资源标识。

                **什么时候查**：定视觉方向（lookdev）、排镜头计划（film-plan）、需要具体动效写法时。
                一句话的简单需求查一次就够；没有匹配就写一句「已检索，无匹配」再自己设计。

                **检索不可用时**：响应里 `usable` 为 false，或 `status` 是 `INDEX_NOT_READY`、
                `DEGRADED_LITERAL_*`（退回字面匹配）时，说明这次没有真正做语义比对。
                字面匹配有结果仍可读原文使用，但必须标为字面检索；服务失败与真正无匹配不能混为一谈。
                不要反复重试服务故障；需要换一个具体组件或风格查询时可再次调用工具。在decisions.md记下采用或未采用的具体原因。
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
                用 `fetch(staticFile('captions/<资产名>.json'))` 读取；字幕时间以它为准，不要自己编时间戳。
                **Caption 的 `startMs` / `endMs` 是毫秒**：换帧用 `Math.round(ms / 1000 * fps)`，不要当成秒直接乘 fps
                （实测这样写字幕会整片看不见）；自检时截一帧有人说话的画面，确认字幕真的显示出来。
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
                **只描述成片里真的有的东西**：镜头数、特效、字幕、转场只写你在截帧里确认过的；
                计划了但没确认的，不写，或放进「没做到的地方」。

                **制作过程中的叙述也说白话**（用户在等的时候会看到）：说「在调字幕出现的时机」「高潮段的画面不见了，在找原因」，
                不要说 NaN、Object.entries、as const、`<Sequence>`、mixBlendMode、durationInFrames、组件名、报错原文这类工程词。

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
                """.formatted(sketchesCommand(runtime), nativeAdapterCommand(runtime), com.fengmotion.server.harness.client.DshNarration.guideSection(),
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
