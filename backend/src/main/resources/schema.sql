-- 全新数据库的初始结构。旧库缺少的列由 config.DatabaseMigration 在启动时补齐；
-- 这里所有语句都必须可重复执行（IF NOT EXISTS）。
-- 新库也应一次建全 projects 的列：迁移只补旧库缺的列，不会重跑这里的建表。

CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    genome_id TEXT,
    target_duration_ms INTEGER,
    root_path TEXT,
    created_at TEXT NOT NULL,
    tagline TEXT NOT NULL DEFAULT '',
    stage TEXT NOT NULL DEFAULT 'idea',
    updated_at TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    archived_at TEXT,
    etag TEXT,
    width INTEGER,
    height INTEGER,
    fps REAL
);

-- 保存属于项目的对话会话。deleted_at 非空表示会话已软删除：
-- 消息仍然保留以供审计，但不再通过接口返回。
CREATE TABLE IF NOT EXISTS chat_sessions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT,
    harness_session_id TEXT,
    FOREIGN KEY (project_id) REFERENCES projects(id)
);

CREATE INDEX IF NOT EXISTS idx_chat_sessions_project ON chat_sessions(project_id);

-- 会话消息只追加、不原地修改（参考 dsh 的 append-only 会话日志）：
-- seq 在会话内严格递增，是消息的稳定顺序与翻页键；
-- references_json / attachments_json 原样保存前端提交的结构化引用和附件元信息；
-- tool_calls_json 保存这条助手回复执行过的工具调用（模型调了哪些工具、参数、成败），
-- 让用户切走会话再回来时还能查到「这条回复当时做了什么」；
-- reasoning 保存这条回复的思考过程正文。推理原先只在 SSE 帧里过一遍、不落库，
-- 结果是一切走会话思考就消失 —— 而思考是模型行为的记录，属于用户要回看的内容。
-- todos_json 保存模型排的任务清单（todo_write）。不落库的话，
-- completed 之后重读历史会把界面上的清单冲掉（实测：闪一下就没了）。
-- usage_json 保存这条回复的 token 用量。不落库的话，上下文占用条只在
-- 「刚发完这一轮」时可见，刷新或重开会话就消失 —— 而「现在装了几成」
-- 恰恰是重看历史时最想知道的事。
-- deliverables_json 保存这条回复交付的文件（present 工具）。不落库的话，
-- completed 之后重读历史会把卡片冲掉（实测：闪一下就没了，与 todos 同因）。
-- reasoning_segments_json 保存思考按阶段的分段（textOffset / order / text）。
-- reasoning 是整段拼接，界面只能放成一大块；有了分段才能把每段思考放回它那一阶段。
CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL,
    text TEXT NOT NULL,
    task_id TEXT,
    references_json TEXT,
    attachments_json TEXT,
    tool_calls_json TEXT,
    reasoning TEXT,
    todos_json TEXT,
    usage_json TEXT,
    deliverables_json TEXT,
    reasoning_segments_json TEXT,
    status TEXT,
    diagnostics_json TEXT,
    render_json TEXT,
    mode TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY (session_id) REFERENCES chat_sessions(id),
    UNIQUE (session_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_session_seq ON chat_messages(session_id, seq);

-- 发消息的幂等记录：同一个 Idempotency-Key 重试时返回同一条消息。
-- session_id 一并保存，用于核对同一把键没有被换到另一个会话上重放。
CREATE TABLE IF NOT EXISTS chat_message_idempotency (
    key TEXT PRIMARY KEY,
    request_hash TEXT NOT NULL,
    session_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    created_at TEXT NOT NULL
);

-- 制作任务：一次「用户提交要求 → 执行 → 产出」的完整记录。
-- 任务必须落库而不是只放内存：服务重启后用户还要能看到历史与失败原因。
-- request_json 存原始要求（字段随后续演进可能要加，不为此频繁改表）；
-- artifact_path 指向项目目录里的产物文件（相对路径），空表示还没产出。
CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    prompt TEXT NOT NULL,
    request_json TEXT,
    progress INTEGER NOT NULL DEFAULT 0,
    message TEXT NOT NULL DEFAULT '',
    artifact_path TEXT,
    error_code TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    finished_at TEXT,
    -- 场景版本关联：base_version=任务开始时的场景版本，result_version=本次产出并提交的版本。
    -- 两个都留空表示该任务与场景版本无关（如纯渲染）。
    base_version INTEGER,
    result_version INTEGER,
    -- 创建任务的进程身份；旧任务为空时不猜测其执行者。
    execution_owner TEXT,
    FOREIGN KEY (project_id) REFERENCES projects(id)
);

CREATE INDEX IF NOT EXISTS idx_tasks_project_created ON tasks(project_id, created_at DESC);

-- 创作任务与请求关系（任务幂等、防重复执行与结果落盘关联）
CREATE TABLE IF NOT EXISTS workflow_creation_tasks (
    request_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    session_id TEXT,
    user_message_id TEXT,
    request_hash TEXT NOT NULL,
    status TEXT NOT NULL,
    phase TEXT,
    intent TEXT,
    reply TEXT,
    artifact_path TEXT,
    version INTEGER,
    error_message TEXT,
    session_saved INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id)
);

CREATE INDEX IF NOT EXISTS idx_workflow_creation_tasks_project ON workflow_creation_tasks(project_id);

-- 项目当前场景：修改任务的权威基线。
-- 单行一项目（project_id 主键），版本号只在条件更新成功时 +1。
-- 场景整份存 JSON：读写粒度永远是整份，结构演进快于查询需求。
CREATE TABLE IF NOT EXISTS project_scenes (
    project_id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    film_json TEXT NOT NULL,
    task_id TEXT,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id)
);


-- 场景历史版本：每个提交过的版本各留一行，供版本列表与回退使用。
--
-- 为什么不复用 project_scenes：那张表刻意只有一行（当前版本），
-- 版本号是条件更新的比较依据。把历史塞进去会破坏「单行即当前」这个前提。
--
-- 为什么存整份 film 而不存 diff：回退必须能把场景还原成某一版的完整内容。
-- 存 diff 需要顺序重放，任一环节缺失都会还原出错误结果，而这里数据量很小。
--
-- (project_id, version) 是主键：同一版本只可能存在一份快照，
-- 重复写入是 bug 而不是覆盖。
-- source 区分「由任务产生」与「由回退产生」，回退记录额外保留 from_version。
CREATE TABLE IF NOT EXISTS project_scene_versions (
    project_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    film_json TEXT NOT NULL,
    task_id TEXT,
    prompt TEXT NOT NULL DEFAULT '',
    edit_summary TEXT NOT NULL DEFAULT '',
    artifact_path TEXT,
    source TEXT NOT NULL DEFAULT 'task',
    from_version INTEGER,
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id),
    PRIMARY KEY (project_id, version)
);

CREATE INDEX IF NOT EXISTS idx_scene_versions_project_version
    ON project_scene_versions(project_id, version DESC);

-- 项目当前轨道：轨在项目创建时就存在，随编辑变化；出片只是把当前状态定格存档。
CREATE TABLE IF NOT EXISTS project_tracks (
    project_id TEXT NOT NULL,
    track_id TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    ordinal INTEGER NOT NULL,
    origin TEXT NOT NULL DEFAULT 'project',
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id),
    PRIMARY KEY (project_id, track_id)
);

CREATE INDEX IF NOT EXISTS idx_project_tracks_order
    ON project_tracks(project_id, ordinal);

-- 轨道上的片段：属于项目当前状态，不是某一版成片的结果。
CREATE TABLE IF NOT EXISTS project_track_clips (
    project_id TEXT NOT NULL,
    clip_id TEXT NOT NULL,
    track_id TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    start_ms INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id),
    FOREIGN KEY (project_id, track_id) REFERENCES project_tracks(project_id, track_id),
    PRIMARY KEY (project_id, clip_id)
);

CREATE INDEX IF NOT EXISTS idx_project_track_clips_track
    ON project_track_clips(project_id, track_id, start_ms);


-- 任务事件：状态迁移的唯一可观察出口。
-- seq 在任务内严格递增，客户端据此断线重连时补发（Last-Event-ID）。
CREATE TABLE IF NOT EXISTS task_events (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    status TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    data_json TEXT,
    at TEXT NOT NULL,
    FOREIGN KEY (task_id) REFERENCES tasks(id),
    UNIQUE (task_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_task_events_task_seq ON task_events(task_id, seq);


-- ───────────────────────── 素材库（契约 docs/contracts/asset.md） ─────────────────────────
--
-- 五个状态维度各自成列，禁止压成一个 ready：
--   source_type（从哪来） / processing_status（解析到哪步） / review_status（人确认过吗）
--   availability（还能用吗） / license_status（授权，独立于审核）
-- demo 与 source_type 正交：随应用分发的真实文件可以是 builtin，同时其演示用途仍可标 demo。
--
-- storage_path / thumbnail_path 存**相对**存储根的路径，不存绝对路径：
-- 整目录搬迁或换机器后素材仍然可读，也不会把本机用户名写进库。
-- content_hash 是文件内容 SHA-256，用于识别同一文件本体（去重），但不合并
-- 名称/标签/授权这些用户记录。
CREATE TABLE IF NOT EXISTS assets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    media_type TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    source_type TEXT NOT NULL,
    processing_status TEXT NOT NULL,
    processing_error TEXT,
    review_status TEXT NOT NULL,
    availability TEXT NOT NULL,
    license_status TEXT NOT NULL,
    license_details TEXT,
    width INTEGER,
    height INTEGER,
    duration_ms INTEGER,
    tags_json TEXT NOT NULL DEFAULT '[]',
    folder_id TEXT,
    storage_path TEXT NOT NULL,
    thumbnail_path TEXT,
    content_hash TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_used_at TEXT,
    etag TEXT NOT NULL,
    demo INTEGER NOT NULL DEFAULT 0,
    -- 归属项目，可空 = 未归属；由 DatabaseMigration 对旧库补列
    project_id TEXT,
    FOREIGN KEY (folder_id) REFERENCES asset_folders(id)
);

CREATE INDEX IF NOT EXISTS idx_assets_folder ON assets(folder_id);
CREATE INDEX IF NOT EXISTS idx_assets_created_id ON assets(created_at DESC, id ASC);
-- idx_assets_project 不在这里建：本文件启动时先于 DatabaseMigration 执行，旧库的 assets 表
-- 还没有 project_id 列，在这里建索引会让启动失败。索引由 DatabaseMigration 补列后再建。
CREATE INDEX IF NOT EXISTS idx_assets_media_type ON assets(media_type);
CREATE INDEX IF NOT EXISTS idx_assets_review_status ON assets(review_status);
CREATE INDEX IF NOT EXISTS idx_assets_last_used ON assets(last_used_at DESC);
-- 内容哈希**不唯一**：文件本体可以去重，但用户记录不该被合并 ——
-- 旧库里完全可能存在两条内容相同、名称/标签/授权不同的记录。
-- 去重靠服务层「按哈希找一条已存在的文件复用」，不靠数据库唯一约束。
CREATE INDEX IF NOT EXISTS idx_assets_content_hash ON assets(content_hash);

CREATE TABLE IF NOT EXISTS asset_folders (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_folders_name ON asset_folders(name);

-- 引用关系：资源被谁用了。多值，不是状态。
-- 删除素材前必须查这张表：有引用则 409 并列出引用方，不能静默级联。
CREATE TABLE IF NOT EXISTS resource_refs (
    resource_kind TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    ref_kind TEXT NOT NULL,
    ref_id TEXT NOT NULL,
    ref_label TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    PRIMARY KEY (resource_kind, resource_id, ref_kind, ref_id)
);

CREATE INDEX IF NOT EXISTS idx_resource_refs_target ON resource_refs(ref_kind, ref_id);


-- ───────────────────── 特效库（契约 docs/contracts/library.md §2） ─────────────────────
--
-- 两条不能混的边界：
--   1. exec_type 是**源库声明的能力标签**（runnable/composable/reference），
--      execution_status 才是**本机真实能不能跑**。分开存，界面不得因 execType=runnable
--      就显示「可执行」。默认全部 not-implemented，只有适配器与依赖真实存在才标 available。
--   2. 技法目录是**只读**的（内置/导入/示例），用户收藏与最近浏览另存 f x_user_state，
--      不写进技法表 —— 否则重建目录会把用户状态冲掉。
--
-- 数组字段（aliases/keywords/steps/...）以 JSON 文本存放：技法详情是整体读取的整体展示，
-- 拆成关系表要 join 十几张表才能拼回一条，收益为零。
CREATE TABLE IF NOT EXISTS fx_techniques (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_en TEXT NOT NULL DEFAULT '',
    aliases_json TEXT NOT NULL DEFAULT '[]',
    keywords_json TEXT NOT NULL DEFAULT '[]',
    intent TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL,
    category_label TEXT NOT NULL DEFAULT '',
    scenes_json TEXT NOT NULL DEFAULT '[]',
    anti_scenes_json TEXT NOT NULL DEFAULT '[]',
    exec_type TEXT NOT NULL,
    exec_label TEXT NOT NULL DEFAULT '',
    execution_status TEXT NOT NULL DEFAULT 'not-implemented',
    impl TEXT NOT NULL,
    impl_label TEXT NOT NULL DEFAULT '',
    complexity INTEGER NOT NULL DEFAULT 1,
    input_kinds_json TEXT NOT NULL DEFAULT '[]',
    input_labels_json TEXT NOT NULL DEFAULT '[]',
    input_requirement TEXT NOT NULL DEFAULT '',
    output TEXT NOT NULL DEFAULT '',
    dependencies_json TEXT NOT NULL DEFAULT '[]',
    steps_json TEXT NOT NULL DEFAULT '[]',
    compatibility_json TEXT NOT NULL DEFAULT '[]',
    limitations_json TEXT NOT NULL DEFAULT '[]',
    failures_json TEXT NOT NULL DEFAULT '[]',
    params_json TEXT NOT NULL DEFAULT '[]',
    preview_image_url TEXT NOT NULL DEFAULT '',
    preview_video_url TEXT,
    preview_caption TEXT NOT NULL DEFAULT '',
    related_json TEXT NOT NULL DEFAULT '[]',
    alternatives_json TEXT NOT NULL DEFAULT '[]',
    featured INTEGER NOT NULL DEFAULT 0,
    version TEXT NOT NULL DEFAULT '1.0.0',
    updated_at TEXT NOT NULL,
    demo INTEGER NOT NULL DEFAULT 0,
    -- 来源与许可：从 capabilities/ 等外部仓库导入的条目必须记清楚出处，
    -- 否则用户无法判断「这条能商用吗」「会不会过期」。
    -- 内置技法这四列为空串，表示「本项目自带，无外部来源」。
    --
    -- source_kind 区分条目类型：builtin（本项目自带）/ lemo / shotcraft / scene。
    -- 不用「有没有 source_url」来推断类型 —— 内置条目将来也可能加链接。
    source_kind TEXT NOT NULL DEFAULT 'builtin',
    source_project TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    source_version TEXT NOT NULL DEFAULT '',
    -- 许可分两段：代码/文档与预览素材的授权往往不同（lemo 就是 MIT + CC BY 4.0）。
    -- 合成一列会让用户误以为整个条目是单一许可。
    license_code TEXT NOT NULL DEFAULT '',
    license_preview TEXT NOT NULL DEFAULT '',
    attribution TEXT NOT NULL DEFAULT '',
    -- 本地源码位置（相对 capabilities 根或绝对路径）；没有源码为空串。
    source_path TEXT NOT NULL DEFAULT '',
    imported_at TEXT,
    -- 条目类型 component / shot / style 与细分类中文名，按 fx/sources.yml 写入
    kind TEXT NOT NULL DEFAULT 'component',
    subcategory_label TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_fx_techniques_category ON fx_techniques(category);
CREATE INDEX IF NOT EXISTS idx_fx_techniques_exec_type ON fx_techniques(exec_type);
CREATE INDEX IF NOT EXISTS idx_fx_techniques_featured ON fx_techniques(featured);
-- 注意：这个索引不写在 schema.sql 里。
-- schema.sql 里的 CREATE TABLE IF NOT EXISTS 对已存在的表是空操作，
-- 因此老库执行到这里时 source_kind 列还不存在（要等 ApplicationReady 之后的
-- DatabaseMigration 才补列），CREATE INDEX 会直接让整个启动失败。
-- 索引改由 DatabaseMigration 在补完列之后创建。

-- 收藏与最近浏览。独立于参考片偏好（reference-preferences 是参考片的，三库不混用）。
CREATE TABLE IF NOT EXISTS fx_user_state (
    technique_id TEXT PRIMARY KEY,
    favorited INTEGER NOT NULL DEFAULT 0,
    last_viewed_at TEXT,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (technique_id) REFERENCES fx_techniques(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_fx_user_state_favorited ON fx_user_state(favorited);


-- ─────────────────── 参考片库（契约 docs/contracts/library.md §4–§5） ───────────────────
--
-- 与素材库的关系：参考片的**文件本体复用一个素材记录**（asset_id），不存两份视频。
-- 素材负责「文件在哪、多大、能不能播」，参考片负责「这段视频里有哪些片段值得借鉴」。
--
-- 三条硬约束（来自契约 §4.2，都是为了让界面不撒谎）：
--   1. observation（观察事实）与 inference（模型推断）是两列，必须分开存、分开展示。
--   2. analysis 里 pending=true 的维度**不得填默认值** —— 存空串并置 pending，
--      界面显示「未解析」而不是 0 或「无」。
--   3. 每个分析值记 source（measured 实测 / model 模型 / user 用户填），
--      界面要能区分，不能把模型判断显示成实测事实。
CREATE TABLE IF NOT EXISTS reference_videos (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    asset_id TEXT,
    thumbnail_url TEXT,
    -- 视频级解析状态：analyzed / partial / pending
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    demo INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (asset_id) REFERENCES assets(id)
);

CREATE INDEX IF NOT EXISTS idx_reference_videos_status ON reference_videos(status);
CREATE INDEX IF NOT EXISTS idx_reference_videos_asset ON reference_videos(asset_id);

-- 参考片段：一段连续时间范围 + 对它的观察与分析。
-- start_ms/end_ms 用毫秒（契约 README §6：单位统一在适配层转换，界面里的秒不落库）。
CREATE TABLE IF NOT EXISTS reference_segments (
    id TEXT PRIMARY KEY,
    video_id TEXT NOT NULL,
    idx INTEGER NOT NULL,
    start_ms INTEGER NOT NULL,
    end_ms INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    tags_json TEXT NOT NULL DEFAULT '[]',
    observation TEXT NOT NULL DEFAULT '',
    inference TEXT NOT NULL DEFAULT '',
    suggestion TEXT NOT NULL DEFAULT '',
    -- 六维分析 + 可选的额外维度，结构见 AnalysisValue：
    --   { value, source, confidence, evidence, pending }
    analysis_json TEXT NOT NULL DEFAULT '{}',
    extra_analysis_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (video_id) REFERENCES reference_videos(id) ON DELETE CASCADE,
    UNIQUE (video_id, idx)
);

CREATE INDEX IF NOT EXISTS idx_reference_segments_video ON reference_segments(video_id, idx);

CREATE TABLE IF NOT EXISTS reference_collections (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 集合成员关系单独成表：一个片段可以在多个集合里，删集合不该删片段。
CREATE TABLE IF NOT EXISTS reference_collection_members (
    collection_id TEXT NOT NULL,
    segment_id TEXT NOT NULL,
    added_at TEXT NOT NULL,
    PRIMARY KEY (collection_id, segment_id),
    FOREIGN KEY (collection_id) REFERENCES reference_collections(id) ON DELETE CASCADE,
    FOREIGN KEY (segment_id) REFERENCES reference_segments(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_reference_members_segment ON reference_collection_members(segment_id);

-- 工作区级个人偏好：收藏与最近浏览。
-- 与素材/特效同理，不与其他库的偏好混用；收藏只是个人标记，不代表「已审核/已采用」。
CREATE TABLE IF NOT EXISTS reference_preferences (
    kind TEXT NOT NULL,          -- 'favorite' | 'recent'
    segment_id TEXT NOT NULL,
    marked_at TEXT NOT NULL,
    PRIMARY KEY (kind, segment_id)
);

CREATE INDEX IF NOT EXISTS idx_reference_prefs_kind ON reference_preferences(kind, marked_at DESC);

-- 语义检索索引：三库 + capabilities 统一到这里。
--
-- 为什么单独一张表而不给各库加列：向量要跟着「可检索文本」走，
-- 而同一个资源可能被切成多条（标题、别名、做法步骤分别成段），
-- 一资源多向量比一资源一列更自然；也让「内容变了重算」按段判断。
--
-- source 区分来源：asset / reference / technique / capability。
-- content_hash 用于跳过重复计算：文本没变就不重新调 embedding。
CREATE TABLE IF NOT EXISTS semantic_index (
    ref_kind TEXT NOT NULL,        -- asset | reference | technique | capability
    ref_id TEXT NOT NULL,
    chunk_no INTEGER NOT NULL,     -- 同一资源内第几段（0 起）
    text TEXT NOT NULL,            -- 参与检索的原文（便于排查召回来源）
    content_hash TEXT NOT NULL,    -- 上述文本的 SHA-256，决定是否重算
    model TEXT NOT NULL,           -- 生成向量的模型，换模型时整体失效
    dim INTEGER NOT NULL,
    vector BLOB NOT NULL,          -- float32 小端序列
    updated_at TEXT NOT NULL,
    PRIMARY KEY (ref_kind, ref_id, chunk_no)
);

CREATE INDEX IF NOT EXISTS idx_semantic_ref ON semantic_index(ref_kind, ref_id);

-- 特效源码的模型语义建议：只追加，同一组输入（源码哈希 + 解析器 + 模型 + 提示词版本）只留第一条。
--
-- 为什么不加外键：建议是「当时模型看到什么、说了什么」的证据，
-- 技法条目被重新导入或删除后，这份记录仍要能查到。
CREATE TABLE IF NOT EXISTS fx_semantic_suggestions (
    id TEXT PRIMARY KEY,
    technique_id TEXT NOT NULL,
    component TEXT NOT NULL,
    source_path TEXT NOT NULL,
    source_text TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    parser_version TEXT NOT NULL,
    model_id TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    model_generated_json TEXT NOT NULL,
    name TEXT NOT NULL,
    purpose TEXT NOT NULL,
    category TEXT NOT NULL,
    tags_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (technique_id, component, source_path, content_hash, parser_version, model_id, prompt_version)
);

CREATE INDEX IF NOT EXISTS idx_fx_semantic_suggestions_technique
    ON fx_semantic_suggestions(technique_id, created_at);

-- 从 GitHub 导入的 skill 包：按固定 commit 只读落盘，report_json 是静态清点结果。
--
-- owner / repo 统一存小写：GitHub 不区分大小写，大小写不同的同一仓库不能导入两份。
-- sub_path 为空串表示整个仓库；用空串而不是 NULL，唯一约束才对它生效。
CREATE TABLE IF NOT EXISTS skill_packages (
    id TEXT PRIMARY KEY,
    owner TEXT NOT NULL,
    repo TEXT NOT NULL,
    requested_ref TEXT,
    commit_sha TEXT NOT NULL,
    sub_path TEXT NOT NULL DEFAULT '',
    root_dir TEXT NOT NULL,
    file_count INTEGER NOT NULL,
    total_bytes INTEGER NOT NULL,
    report_json TEXT NOT NULL,
    imported_at TEXT NOT NULL,
    UNIQUE (owner, repo, commit_sha, sub_path)
);

CREATE INDEX IF NOT EXISTS idx_skill_packages_imported ON skill_packages(imported_at);

-- 从 skill 生成的视频类型（工作流预设）。内置预设仍在前端，这里只存 skill 生成的。
--
-- status：draft（模型生成、待审阅，可修改）→ active（启用，只读）→ archived（归档）。
-- 预设绑定 commit：skill 仓库更新不会悄悄改变已启用的预设。
-- 不对 skill_package_id 加外键：删掉 skill 包后，已启用预设的映射仍是完整的，项目里的指引也还在。
CREATE TABLE IF NOT EXISTS workflow_presets (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL,
    skill_package_id TEXT NOT NULL,
    source_repo TEXT NOT NULL,
    skill_path TEXT NOT NULL,
    commit_sha TEXT NOT NULL,
    mapping_json TEXT NOT NULL,
    mapping_version INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    activated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_workflow_presets_status ON workflow_presets(status);
CREATE TABLE IF NOT EXISTS preset_mapping_jobs (
    id TEXT PRIMARY KEY,
    skill_package_id TEXT NOT NULL,
    skill_path TEXT NOT NULL,
    status TEXT NOT NULL,
    job_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS preset_mapping_jobs_active_skill
    ON preset_mapping_jobs(skill_package_id, skill_path)
    WHERE status IN ('queued', 'running');

