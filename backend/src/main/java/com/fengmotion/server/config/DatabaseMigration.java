package com.fengmotion.server.config;

import java.util.HashSet;
import java.util.Set;
import org.springframework.boot.sql.init.dependency.DependsOnDatabaseInitialization;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 启动期数据库结构迁移：为早期创建的 SQLite 数据库补齐列与表，重复启动时保留已有数据。
 *
 * <p>本类保留 {@link JdbcTemplate}，<strong>仅用于启动期 DDL / PRAGMA / 数据回填</strong>，
 * 不参与任何业务数据访问；业务读写统一由 MyBatis / MyBatis-Plus Mapper 执行。
 * 选择 JdbcTemplate 执行迁移的原因：{@code PRAGMA table_info}、{@code ALTER TABLE}、
 * {@code CREATE TABLE IF NOT EXISTS} 属于启动期结构变更，需要逐条判断并按存在性执行，
 * 用 Mapper 包装只会增加映射与初始化顺序的复杂度，并不会带来事务或可重复执行上的收益。</p>
 *
 * <p>全新数据库的结构由 {@code schema.sql} 建出；本类只补旧库缺的部分，因此两处都需要
 * 新增同一张表时，迁移也必须能独立完成（旧库不会重跑 schema.sql 的建表语句）。</p>
 *
 * <p>执行顺序：{@link DependsOnDatabaseInitialization} 保证本组件在 {@code schema.sql}
 * 初始化完成之后创建；构造函数中的迁移在同一个事务内完成。所有语句均可重复执行。</p>
 */
@Component
@DependsOnDatabaseInitialization
public class DatabaseMigration {
    public DatabaseMigration(JdbcTemplate jdbc, TransactionTemplate transactions) {
        // journal_mode=WAL 必须在事务外设置；对标 T3 Code，确保读写并发不互斥、等锁不瞬爆
        configureSqlitePragmas(jdbc);
        transactions.executeWithoutResult(status -> migrate(jdbc));
    }

    /** 为文件型 SQLite 开启 WAL 日志与 NORMAL 同步，并为当前连接设置 10s busy_timeout（内存库自动兼容跳过）。 */
    static void configureSqlitePragmas(JdbcTemplate jdbc) {
        try {
            jdbc.execute("PRAGMA busy_timeout = 10000");
            jdbc.queryForObject("PRAGMA journal_mode = WAL", String.class);
            jdbc.execute("PRAGMA synchronous = NORMAL");
        } catch (RuntimeException ignored) {
            // 非 SQLite 或只读测试环境忽略，不阻断启动
        }
    }

    /**
     * 对给定数据源执行幂等的结构兼容升级。
     *
     * <p>保留静态入口便于用真实 SQLite 临时库直接验证迁移；业务代码不应调用本方法。</p>
     *
     * @param jdbc 启动期迁移专用的 JdbcTemplate
     */
    public static void migrate(JdbcTemplate jdbc) {
        // 先确保表存在：全新库、旧库、以及只有部分表的库都能被同一套迁移收敛。
        jdbc.execute("""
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
                )
                """);
        Set<String> columns = new HashSet<>(jdbc.query("PRAGMA table_info(projects)",
                (rs, row) -> rs.getString("name")));
        if (!columns.contains("tagline")) jdbc.execute("ALTER TABLE projects ADD COLUMN tagline TEXT NOT NULL DEFAULT ''");
        if (!columns.contains("stage")) jdbc.execute("ALTER TABLE projects ADD COLUMN stage TEXT NOT NULL DEFAULT 'idea'");
        if (!columns.contains("updated_at")) jdbc.execute("ALTER TABLE projects ADD COLUMN updated_at TEXT");
        if (!columns.contains("archived")) jdbc.execute("ALTER TABLE projects ADD COLUMN archived INTEGER NOT NULL DEFAULT 0");
        if (!columns.contains("archived_at")) jdbc.execute("ALTER TABLE projects ADD COLUMN archived_at TEXT");
        if (!columns.contains("etag")) jdbc.execute("ALTER TABLE projects ADD COLUMN etag TEXT");
        if (!columns.contains("width")) jdbc.execute("ALTER TABLE projects ADD COLUMN width INTEGER");
        if (!columns.contains("height")) jdbc.execute("ALTER TABLE projects ADD COLUMN height INTEGER");
        if (!columns.contains("fps")) jdbc.execute("ALTER TABLE projects ADD COLUMN fps REAL");
        jdbc.update("UPDATE projects SET updated_at = created_at WHERE updated_at IS NULL");
        jdbc.update("UPDATE projects SET etag = id WHERE etag IS NULL");
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS project_idempotency (
                    key TEXT PRIMARY KEY,
                    request_hash TEXT NOT NULL,
                    project_id TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """);

        // 会话模块：旧库的 chat_sessions 没有 deleted_at，也没有消息表与发消息幂等表。
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS chat_sessions (
                    id TEXT PRIMARY KEY,
                    project_id TEXT NOT NULL,
                    title TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    deleted_at TEXT,
                    FOREIGN KEY (project_id) REFERENCES projects(id)
                )
                """);
        Set<String> sessionColumns = new HashSet<>(jdbc.query("PRAGMA table_info(chat_sessions)",
                (rs, row) -> rs.getString("name")));
        if (!sessionColumns.contains("deleted_at")) {
            jdbc.execute("ALTER TABLE chat_sessions ADD COLUMN deleted_at TEXT");
        }
        // 会话与 DSH 持久会话的绑定列：旧库补列，新库由 schema.sql 建出。
        if (!sessionColumns.contains("harness_session_id")) {
            jdbc.execute("ALTER TABLE chat_sessions ADD COLUMN harness_session_id TEXT");
        }
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_chat_sessions_project ON chat_sessions(project_id)");
        jdbc.execute("""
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
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (session_id) REFERENCES chat_sessions(id),
                    UNIQUE (session_id, seq)
                )
                """);
        // 工具调用记录列：旧库补列，新库由上面的建表语句直接带出。
        // 存 JSON 文本而不单开一张表，理由与 references/attachments 相同 ——
        // 它只跟随消息整体读写，没有独立查询需求。
        Set<String> messageColumns = new HashSet<>(jdbc.query("PRAGMA table_info(chat_messages)",
                (rs, row) -> rs.getString("name")));
        if (!messageColumns.contains("tool_calls_json")) {
            jdbc.execute("ALTER TABLE chat_messages ADD COLUMN tool_calls_json TEXT");
        }
        // 思考过程列：与 tool_calls_json 同理，是这条助手回复的一部分。
        // 旧库补列，新库由上面的建表语句带出；历史消息该列为 NULL，
        // 读回来就是「那条回复没有思考记录」，不会伪造内容。
        if (!messageColumns.contains("reasoning")) {
            jdbc.execute("ALTER TABLE chat_messages ADD COLUMN reasoning TEXT");
        }
        // 任务清单列：模型排的待办（todo_write）随回复一起存，
        // 否则 completed 之后重读历史会把界面上的清单冲掉（实测闪一下就没了）。
        if (!messageColumns.contains("todos_json")) {
            jdbc.execute("ALTER TABLE chat_messages ADD COLUMN todos_json TEXT");
        }
        // 用量列：上下文占用条的数据来源。不落库的话刷新就丢，
        // 而「这条会话现在装了几成上下文」正是重看历史时要问的。
        if (!messageColumns.contains("usage_json")) {
            jdbc.execute("ALTER TABLE chat_messages ADD COLUMN usage_json TEXT");
        }
        // 产物列：交付的文件。不落库的话，completed 之后重读历史会把卡片冲掉。
        if (!messageColumns.contains("deliverables_json")) {
            jdbc.execute("ALTER TABLE chat_messages ADD COLUMN deliverables_json TEXT");
        }
        // 思考分段列：把每段思考放回它那一阶段。历史消息为 NULL，界面退回整块显示。
        if (!messageColumns.contains("reasoning_segments_json")) {
            jdbc.execute("ALTER TABLE chat_messages ADD COLUMN reasoning_segments_json TEXT");
        }
        // 回复状态列：NULL 表示正常完成，stopped 表示用户中途停止。
        // 停止的回复也落库保留已输出的内容，界面据此标「已停止」，重读历史后不会消失。
        if (!messageColumns.contains("status")) {
            jdbc.execute("ALTER TABLE chat_messages ADD COLUMN status TEXT");
        }
        // 诊断列：这一轮的压缩 / token 上限 / 重试 / 中断提示（JSON 数组）。
        // 不落库的话，重开会话后每条回复下面的诊断就没了。旧消息为 NULL，界面不显示。
        if (!messageColumns.contains("diagnostics_json")) {
            jdbc.execute("ALTER TABLE chat_messages ADD COLUMN diagnostics_json TEXT");
        }
        // 出片结论列：这一轮最终是已出片 / 已改工作稿 / 渲染失败 / 没出片（JSON 对象，同 render 帧）。
        // 不落库的话，刷新或重读历史后就看不出这一轮有没有出片。旧消息为 NULL，界面不显示。
        if (!messageColumns.contains("render_json")) {
            jdbc.execute("ALTER TABLE chat_messages ADD COLUMN render_json TEXT");
        }
        // 发送模式列：ask 表示「只提问」（这一轮强制只读）。旧消息为 NULL，即修改工程。
        if (!messageColumns.contains("mode")) {
            jdbc.execute("ALTER TABLE chat_messages ADD COLUMN mode TEXT");
        }
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_chat_messages_session_seq ON chat_messages(session_id, seq)");
        // 任务域：任务主表与事件表。旧库没有，新库由这里补出。
        jdbc.execute("""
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
                    FOREIGN KEY (project_id) REFERENCES projects(id)
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_tasks_project_created ON tasks(project_id, created_at DESC)");
        jdbc.execute("""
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
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_task_events_task_seq ON task_events(task_id, seq)");
        // 项目当前场景表：旧库补建，新库由 schema.sql 建出。
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS project_scenes (
                    project_id TEXT PRIMARY KEY,
                    version INTEGER NOT NULL,
                    film_json TEXT NOT NULL,
                    task_id TEXT,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (project_id) REFERENCES projects(id)
                )
                """);
        // 场景历史版本表：旧库补建，新库由 schema.sql 建出。
        // 从旧库升级上来的项目，当前版本还没有对应快照 —— 迁移不伪造历史，
        // 由读取侧把「当前版本缺快照」当作正常情况处理（第一个快照从下次提交开始）。
        jdbc.execute("""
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
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_scene_versions_project_version "
                + "ON project_scene_versions(project_id, version DESC)");
        // 项目当前轨道：轨是项目本身的实体，随创建就存在、随编辑变化，不由渲染期采集定义。
        // 它与某一版成片的关系是「出片时把当前状态定格存档」，而不是「出片才有轨道」。
        jdbc.execute("""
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
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_project_tracks_order "
                + "ON project_tracks(project_id, ordinal)");
        // 轨道上的片段：属于项目当前状态，不是某一版成片的结果快照。
        jdbc.execute("""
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
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_project_track_clips_track "
                + "ON project_track_clips(project_id, track_id, start_ms)");
        // 任务上的场景版本关联：可追溯「这次任务基于哪一版、产出了哪一版」。
        Set<String> taskColumns = new HashSet<>(jdbc.query("PRAGMA table_info(tasks)",
                (rs, row) -> rs.getString("name")));
        if (!taskColumns.contains("base_version")) {
            jdbc.execute("ALTER TABLE tasks ADD COLUMN base_version INTEGER");
        }
        if (!taskColumns.contains("result_version")) {
            jdbc.execute("ALTER TABLE tasks ADD COLUMN result_version INTEGER");
        }
        if (!taskColumns.contains("execution_owner")) {
            jdbc.execute("ALTER TABLE tasks ADD COLUMN execution_owner TEXT");
        }
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS chat_message_idempotency (
                    key TEXT PRIMARY KEY,
                    request_hash TEXT NOT NULL,
                    session_id TEXT NOT NULL,
                    message_id TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """);

        // 素材库：五个状态维度各自成列（设计说明见 schema.sql）。
        // 旧库不会重跑 schema.sql 的建表语句，所以这里必须独立建成同样的结构。
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS asset_folders (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """);
        jdbc.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_folders_name ON asset_folders(name)");
        jdbc.execute("""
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
                    FOREIGN KEY (folder_id) REFERENCES asset_folders(id)
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_assets_folder ON assets(folder_id)");
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_assets_media_type ON assets(media_type)");
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_assets_review_status ON assets(review_status)");
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_assets_last_used ON assets(last_used_at DESC)");
        /* 内容哈希不唯一：文件本体可以去重，但用户记录不该被合并。
           旧库可能建过 UNIQUE 索引，先删掉再建普通索引 —— 否则同内容的两条记录
           根本插不进去（迁移会以 500 失败，且原因很难看出是索引问题）。 */
        jdbc.execute("DROP INDEX IF EXISTS idx_assets_content_hash");
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_assets_content_hash ON assets(content_hash)");
        /* 素材归属项目（2026-11-23）：可空，旧记录全部是「未归属」。
           归属只有一个；「被哪些项目用到」仍记在 resource_refs，两者不互相推断。 */
        Set<String> assetColumns = new HashSet<>(jdbc.query("PRAGMA table_info(assets)",
                (rs, row) -> rs.getString("name")));
        if (!assetColumns.contains("project_id")) {
            jdbc.execute("ALTER TABLE assets ADD COLUMN project_id TEXT");
        }
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_assets_project ON assets(project_id)");
        // 资源引用关系：删除前据此判断 409，不静默级联。
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS resource_refs (
                    resource_kind TEXT NOT NULL,
                    resource_id TEXT NOT NULL,
                    ref_kind TEXT NOT NULL,
                    ref_id TEXT NOT NULL,
                    ref_label TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    PRIMARY KEY (resource_kind, resource_id, ref_kind, ref_id)
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_resource_refs_target "
                + "ON resource_refs(ref_kind, ref_id)");

        // 特效库（设计说明见 schema.sql）：技法目录只读，用户状态分表。
        jdbc.execute("""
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
                    demo INTEGER NOT NULL DEFAULT 0
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_fx_techniques_category "
                + "ON fx_techniques(category)");
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_fx_techniques_exec_type "
                + "ON fx_techniques(exec_type)");
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_fx_techniques_featured "
                + "ON fx_techniques(featured)");

        /* 来源与许可列：后加的，老库需要补。
           用 PRAGMA 判断而不是无条件 ALTER —— SQLite 的 ADD COLUMN 重复执行会报错。 */
        java.util.Set<String> fxCols = new java.util.HashSet<>(jdbc.query(
                "PRAGMA table_info(fx_techniques)", (rs, row) -> rs.getString("name")));
        if (!fxCols.contains("source_kind")) {
            jdbc.execute("ALTER TABLE fx_techniques ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'builtin'");
        }
        if (!fxCols.contains("source_project")) {
            jdbc.execute("ALTER TABLE fx_techniques ADD COLUMN source_project TEXT NOT NULL DEFAULT ''");
        }
        if (!fxCols.contains("source_url")) {
            jdbc.execute("ALTER TABLE fx_techniques ADD COLUMN source_url TEXT NOT NULL DEFAULT ''");
        }
        if (!fxCols.contains("source_version")) {
            jdbc.execute("ALTER TABLE fx_techniques ADD COLUMN source_version TEXT NOT NULL DEFAULT ''");
        }
        if (!fxCols.contains("license_code")) {
            jdbc.execute("ALTER TABLE fx_techniques ADD COLUMN license_code TEXT NOT NULL DEFAULT ''");
        }
        if (!fxCols.contains("license_preview")) {
            jdbc.execute("ALTER TABLE fx_techniques ADD COLUMN license_preview TEXT NOT NULL DEFAULT ''");
        }
        if (!fxCols.contains("attribution")) {
            jdbc.execute("ALTER TABLE fx_techniques ADD COLUMN attribution TEXT NOT NULL DEFAULT ''");
        }
        if (!fxCols.contains("source_path")) {
            jdbc.execute("ALTER TABLE fx_techniques ADD COLUMN source_path TEXT NOT NULL DEFAULT ''");
        }
        if (!fxCols.contains("imported_at")) {
            jdbc.execute("ALTER TABLE fx_techniques ADD COLUMN imported_at TEXT");
        }
        /* 类型与细分类：老库补列后为默认值，启动时的能力库重导入会按 sources.yml 写回真实值 */
        if (!fxCols.contains("kind")) {
            jdbc.execute("ALTER TABLE fx_techniques ADD COLUMN kind TEXT NOT NULL DEFAULT 'component'");
        }
        if (!fxCols.contains("subcategory_label")) {
            jdbc.execute("ALTER TABLE fx_techniques ADD COLUMN subcategory_label TEXT NOT NULL DEFAULT ''");
        }
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_fx_techniques_source "
                + "ON fx_techniques(source_kind)");
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS fx_user_state (
                    technique_id TEXT PRIMARY KEY,
                    favorited INTEGER NOT NULL DEFAULT 0,
                    last_viewed_at TEXT,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (technique_id) REFERENCES fx_techniques(id) ON DELETE CASCADE
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_fx_user_state_favorited "
                + "ON fx_user_state(favorited)");

        // 参考片库（设计说明见 schema.sql）。
        // 文件本体复用素材（asset_id），分析里 observation/inference 分列，
        // pending 维度不填默认值。
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS reference_videos (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    duration_ms INTEGER NOT NULL DEFAULT 0,
                    source TEXT NOT NULL DEFAULT '',
                    description TEXT NOT NULL DEFAULT '',
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    asset_id TEXT,
                    thumbnail_url TEXT,
                    status TEXT NOT NULL DEFAULT 'pending',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    demo INTEGER NOT NULL DEFAULT 0,
                    FOREIGN KEY (asset_id) REFERENCES assets(id)
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_reference_videos_status "
                + "ON reference_videos(status)");
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_reference_videos_asset "
                + "ON reference_videos(asset_id)");
        jdbc.execute("""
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
                    analysis_json TEXT NOT NULL DEFAULT '{}',
                    extra_analysis_json TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    FOREIGN KEY (video_id) REFERENCES reference_videos(id) ON DELETE CASCADE,
                    UNIQUE (video_id, idx)
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_reference_segments_video "
                + "ON reference_segments(video_id, idx)");
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS reference_collections (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    note TEXT NOT NULL DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                )
                """);
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS reference_collection_members (
                    collection_id TEXT NOT NULL,
                    segment_id TEXT NOT NULL,
                    added_at TEXT NOT NULL,
                    PRIMARY KEY (collection_id, segment_id),
                    FOREIGN KEY (collection_id) REFERENCES reference_collections(id) ON DELETE CASCADE,
                    FOREIGN KEY (segment_id) REFERENCES reference_segments(id) ON DELETE CASCADE
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_reference_members_segment "
                + "ON reference_collection_members(segment_id)");
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS reference_preferences (
                    kind TEXT NOT NULL,
                    segment_id TEXT NOT NULL,
                    marked_at TEXT NOT NULL,
                    PRIMARY KEY (kind, segment_id)
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_reference_prefs_kind "
                + "ON reference_preferences(kind, marked_at DESC)");

        /* 语义检索索引。旧库不会重跑 schema.sql，这里必须同样建一遍。
           一个资源可以有多段（标题/别名/步骤分别成段），故主键带 chunk_no。 */
        jdbc.execute("""
                CREATE TABLE IF NOT EXISTS semantic_index (
                    ref_kind TEXT NOT NULL,
                    ref_id TEXT NOT NULL,
                    chunk_no INTEGER NOT NULL,
                    text TEXT NOT NULL,
                    content_hash TEXT NOT NULL,
                    model TEXT NOT NULL,
                    dim INTEGER NOT NULL,
                    vector BLOB NOT NULL,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (ref_kind, ref_id, chunk_no)
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_semantic_ref "
                + "ON semantic_index(ref_kind, ref_id)");

        /* 特效语义建议。之前只有读写代码、没有建表，查看建议历史会直接报 500。
           唯一约束必须与 SemanticSuggestionRepository 的 ON CONFLICT 列一致。 */
        jdbc.execute("""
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
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_fx_semantic_suggestions_technique "
                + "ON fx_semantic_suggestions(technique_id, created_at)");

        /* GitHub skill 包：按固定 commit 只读落盘，报告存静态清点结果。 */
        jdbc.execute("""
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
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_skill_packages_imported "
                + "ON skill_packages(imported_at)");

        /* 从 skill 生成的视频类型（工作流预设）。 */
        jdbc.execute("""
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
                )
                """);
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_workflow_presets_status "
                + "ON workflow_presets(status)");

        /* 创作任务关系与幂等记录（任务幂等、防重复执行与跨端离线持久化）。 */
        jdbc.execute("""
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
                    updated_at TEXT NOT NULL
                )
                """);
        Set<String> creationColumns = new HashSet<>(jdbc.query("PRAGMA table_info(workflow_creation_tasks)",
                (rs, row) -> rs.getString("name")));
        if (!creationColumns.contains("session_saved")) {
            jdbc.execute("ALTER TABLE workflow_creation_tasks ADD COLUMN session_saved INTEGER NOT NULL DEFAULT 0");
        }
        jdbc.execute("CREATE INDEX IF NOT EXISTS idx_workflow_creation_tasks_project "
                + "ON workflow_creation_tasks(project_id)");

        // 服务启动时，将历史进程遗留的 running 孤儿任务批量收敛为中断失败终态，防止重启后任务永远卡在运行中
        jdbc.update("""
                UPDATE workflow_creation_tasks
                SET status = 'failed', phase = 'interrupted',
                    error_message = '服务已重启，前次创作已中断',
                    updated_at = ?
                WHERE status = 'running'
                """, java.time.Instant.now().toString());
    }
}
