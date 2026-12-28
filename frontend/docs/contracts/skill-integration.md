# Skill 通用接入说明（`/api/skills/{id}/integration`）

状态：**已实现并对接隔离后端验证（2026-11-28）；尚未声明任意技能完整兼容或视频质量通过**。
前端类型：`src/api/skillIntegrations.ts`；界面：`features/workflow/components/import/SkillArchitectureReview.tsx`。
适用范围：任何已进入可用清单的技能，不论它是完整工作流、组件、动画手法、风格、声音还是分析工具。

## 析木配置（2026-12-28）

析木的个人视图按源包归集 GitHub 技能，显示当前可执行数量和最近检查过的接入说明。每项展示最新修订与核验时间，历史版本不在这里逐条重放。可直达技能导入或指定包。模型、解读偏好与试跑共用[全局名册](bots-ui.md)。

GitHub 导入卡片的「配置」与 Bot 页的「析木 · 技能架构师」共用同一份成员设置。生成与重新解读使用成员的 `engine`，包含 `harness`、可选的 `model` 与 `reasoningEffort`，未指定时才读取全局选择。修改后的解读指令去掉对话占位符后通过 `feedback` 传递，重新解读时一并传入用户确认的选项和补充。总长度超过 4000 字符返回参数错误。已有可用声明或本机规则能够直接处理时，保留原先的本地路径。偏好不会允许执行包内脚本。

## 1. 边界

- **只写草稿**：`PUT` 只保存「接入说明」，不改原技能包、不写工作流、不出片。
- **检查 ≠ 试运行**：`POST .../check` 只做静态 / 环境核对（原文可读、依赖是否存在、路径是否合理等），**不启动模型、脚本或渲染**。「文件已导入」「检查通过」都不等于可执行。
- **事实只有一个来源**：`status`、`checks`、`executionReady`、`checkedAt`、`revision` 均以服务端返回为准，前端不推断。
- **未知技能可取用**：没有成片、没有预设、`purpose=unknown` 的技能同样可以保存 draft；`purpose=helper` 表示辅助用途，**不代表不可用**，可作为制作的辅助能力被检索与取用。
- 目录浏览不写入。进入技能解读会先读取接入说明，修订为 0 时自动调用 generate。已存在的说明保留，反馈、手动保存与复查由用户发起。

## 2. 端点

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/skills/{id}/integration` | 读取当前接入说明 |
| `PUT` | `/api/skills/{id}/integration` | 保存草稿，body `{expectedRevision, spec}` |
| `POST` | `/api/skills/{id}/integration/check` | 静态 / 环境检查，body `{expectedRevision}` |
| `POST` | `/api/skills/{id}/integration/generate` | 生成或复用并检查，body `{expectedRevision, engine?, feedback?}`，返回 `SkillIntegration` |
| `POST` | `/api/skills/{id}/integration/prepare` | 根据 `{expectedRevision, engine?, feedback?}` 修订草稿，随后独立检查 |

`{id}` 为技能 id（含包前缀时按路径段编码）。`expectedRevision` 与当前 `revision` 不符时返回 `409 integration_revision_conflict`，调用方应重新 `GET` 后再决定是否保留本地改动。`GET` 在技能不存在时返回404；尚无接入说明时返回revision=0的原文分节草稿，不写文件、不要求已有页面。

### 2.1 从导入清单生成工作流（2026-12-26）

1. 进入解读后 GET 当前版本。修订 0 自动发起生成，也可手动发起。engine 包含 harness 和可选 model、reasoningEffort。已保存的草稿原样检查，已就绪的版本重新核验原包与必要依赖后复用。修订冲突返回 409，前端不自动重试。
2. 修订 0 优先使用同目录 `fengmotion.integration.json`。声明无效时提示核对，不覆盖。没有声明才读取入口和包内清单中的相对 Markdown 链接，最多 16 个文件、合计 120000 字节。入口有 Remotion 创作依据，且有合成与逐帧插值证据时可在本地整理两步。明确编号的步骤标题交由文本模型处理。
3. 需要模型时仅发送带行号的文档与文件清单，不给工具权限。模型引用的文件必须属于此次读取的文档。无效结构或出处返回 400，模型不可用返回 503 `integration_model_unavailable`，保留原说明。原包变化返回 409 `integration_source_changed`。
4. 新说明先保存再检查，通常得到修订 2。HTTP 200 仍可能包含缺项。前端只对 `checked`、`executionReady=true`、用途为 video、执行方式为 remotion 或 native-page 且步骤非空的结果创建工作流。辅助技能和缺项保留在清单，可打开接入说明。生成本身不绑定项目、运行技能脚本、启动制作或渲染。

步骤可携带 `recommendedBot`。可选的 `spec.questions` 各项包含 id、label、options、sourceRef。存在待答问题时禁止启用，选择结果随反馈提交。通过检查且无需追问的视频技能按技能编号和修订去重加入工作流库。

## 3. 实体

```text
SkillIntegration {
  skillId: string
  revision: number
  status: 'draft' | 'checked'
  source: { packageId, commitSha, skillPath, contentHash }
  spec: SkillIntegrationSpec
  checks: Check[]
  executionReady: boolean        // 无条件必需项已核对；不等于条件分支、试运行或质量通过
  checkedAt: string | null       // ISO 时间
}

Check { id, label, status: 'passed' | 'missing' | 'unverified', message }
```

```text
SkillIntegrationSpec {
  schemaVersion: 1
  purpose: 'video' | 'helper' | 'unknown'
  execution: 'native-page' | 'remotion' | 'tool' | 'unknown'
  driver?: {
    schemaVersion: 1
    seek: { path: string, timeUnit: 'seconds' | 'milliseconds' }
    ready?: { path: string, kind: 'promise' | 'function' }
  }
  inputs: { id, label, kind: 'text'|'audio'|'video'|'image'|'file', required: boolean }[]
  steps: { id, title, instruction, sourceRef: string, outputs: string[], checkpoint?: boolean /* 仅兼容旧接入说明，不参与执行 */, allowedWrites?: string[] }[]
  requirements: { kind: 'command'|'node-package'|'python-package'|'file'|'resource-file'|'resource-dir'|'service', name, required: boolean, when?: string }[]
  reviewChecks: { id, label, sourceRef: string }[]
  outputs: { kind: 'video'|'audio'|'captions'|'report'|'image'|'project', label }[]
  tracks: 'runtime' | 'declared' | 'none' | 'unknown'
  roles?: ('workflow'|'component'|'motion'|'style'|'audio'|'analysis')[]   // 2026-11-28 新增，可选
}
```

### 3.1 `roles`（可选，多选、不互斥）

| 值 | 界面白话 | 含义 |
|---|---|---|
| `workflow` | 完整制作流程 | 本身能独立完成一支片的主体流程 |
| `component` | 组件 | 可嵌入别人工作流的组件 / 代码 |
| `motion` | 动画手法 | 动势、节奏、转场等做法 |
| `style` | 视觉风格 | 色彩、质感、版式等风格参考 |
| `audio` | 声音 | 配乐、音效、配音相关 |
| `analysis` | 分析工具 | 检查、评估、诊断类能力 |

- 同一技能可同时具备多个角色（例如「组件 + 动画手法」）。
- **旧草稿未提供该字段时按 `[]` 处理**，不因为缺字段而把技能判成不可用；前端比较是否「未保存」时同样把缺省视为 `[]`。
- 角色不决定「是否存在主工作流」：有主工作流时，带 `component` / `motion` / `style` / `audio` / `analysis` 角色的技能仍然可取用；后台检索按角色纳入候选。
- 角色只描述位置，不宣称已验证：界面不因勾选角色而显示「可执行」或「已试运行」。

## 4. 界面约定

- 入口：导入清点里每个源技能一行一个「接入说明」按钮，就地展开面板；关闭时若有未保存改动先确认。
- 表单：用途 / 制作方式 / 时间轨三个下拉；角色多选 checkbox；网页 / Remotion 方式展开驱动寻址（路径、时间单位、就绪标志与类型）。
- 步骤：逐条编辑标题 / 说明 / 出处 / 停点 / 产出，可增删。
- 高级（默认折叠）：输入、依赖条件、自检项、产物以 JSON 编辑，错误逐条列出，绝不吞掉后一条。
- 「保存草稿」与「检查」是两个独立按钮；有未保存改动时检查禁用，先保存。
- 不要求已有成片、预设或工作流；不自动启动模型、脚本或渲染。


## 5. 原文、修订与制作

- GET `/skills/{id}/integration/revisions/{revision}` 读取不可变修订；原始包/commit/文件清单摘要不匹配时409，不能借用另一版本说明。
- POST `/skills/{id}/integration/prepare`，body `{expectedRevision}`，显式调用无工具文本模型按原文整理草稿。输出先校验结构/来源，保存仍为draft；不运行技能脚本，不直接启动制作或宣称质量通过。
- 原包可附同技能目录下的`fengmotion.integration.json`；否则以原文二级标题分节起草，unknown字段不自动猜成已支持。高级编辑允许补充字段。
- 工作流`sourceIntegrationRevision`固定接入说明版本；明确“应用到项目”才更换。原有无接入说明的工作流保持兼容，不因升级被静默替换。
- 辅助技能可同时声明component/motion/style/audio/analysis等roles，在主流程下通过检索使用；helper不作为唯一视频出片工作流。video+tool目前检查报缺接法，不伪装已接通。
- 接入说明传入独立工作副本`.fengmotion/integrations/`，原技能完整包进入`.fengmotion/skills/<slug>/`，入口保留包内skillPath。不能静默删掉大字体、素材或同级依赖。
- 每轮步骤报告`.fengmotion/skill-progress.json`区分working/awaiting_user/ready；已检查接入缺进度报告时保守停在working，working或awaiting_user不自动出整片。该状态是AI进度声明，不是用户批准证明。

## 6. 实际工程检查

GET `/projects/{id}/skill-integration`：固定接入说明、步骤报告、技术检查以及检索/采用记录。
POST `/projects/{id}/skill-integration/check`：只在用户明确点击后运行，复制当前工程到隔离副本，渲染首/中/尾及重复中间帧，比较重复帧；无模型调用、不新增成片版本。

`state=not-generated`表示尚无工程，不是导入失败；`frames-passed`只表示此次出图/重复定位检查通过；`qualityVerified`始终false。声音、元素编辑、技能全部步骤以及驱动声明是否确实采用仍标unverified。源码或接入绑定改变后旧检查标stale。

## 7. 辅助能力检索

主工作流选择不会过滤检索范围，见[检索原文与采用](retrieval-source.md)。搜索、读取和AI声明采用分开记录；不能从有轨道或有MP4反推使用了某技能。

## 8. 工具环境、条件分支与配套资源（2026-11-28）

- `when`是原文定义的适用条件，不将必要工具降为可选。无条件的required缺失阻止基础就绪；条件项缺失仍显示unverified，使用该分支前AI必须核对模型、服务与输入。当前不从自然语言自动判定分支，不能把executionReady当全功能已通过。
- 可配置`fengmotion.skill-runtime.config`，JSON字段`python`、`nodeModules`、`browser`、`resources`均为宿主机绝对路径。它不来自导入包。检查和Agent进程均使用同一Python及原生Node环境；Remotion平台渲染继续使用平台依赖目录。
- `resource-file` / `resource-dir`名称相对配置的resources根；目录保留内部相对层级，复制到候选`.fengmotion/skill-resources/`，不修改原始包。字体CSS须声明包含其字体文件的目录。路径越界、符号链接、特殊文件及单文件10MiB/目录128MiB/5000文件超限拒绝；执行前重查，必需资源丢失不静默跳过。
- 上述状态不保证字体许可、配音服务可用、ASR/抠像模型权重已下载或最终作品质量；这些保持独立验证。

## 9. 步骤可修改范围

`steps[].allowedWrites`为项目相对文件列表；以`/`结尾表示目录，`*`明确允许整份工程。未提供时不允许改写已有源码/根笔记，可在qa/sketches生成独立成果并由步骤接口归档。只在新的skill-workflow/run路径强制，不改变旧聊天入口。校验包括新增、修改、删除；越界返回`skill_step_scope_violation`，候选不写回。此范围是文件边界，不是任意语义效果或文件内字段的精确权限。检索采用日志由平台保留，不因此阻止辅助检索。
