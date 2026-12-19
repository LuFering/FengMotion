# FengMotion 前端设计规范索引

> 基线：FengMotion v0.2.0（`feat/ui-v0.2.0`，2026-12-19）。
> 本目录仅保留**现行有效**的设计规范与产品边界文档。单次打磨/重做过程文档已于 2026-12-19 清除并整合；后续重要设计或架构裁决统一沉淀至仓库根 `docs/decisions/`，现行规范直接更新到下表对应主文档。

## 现行核心文档

| 文档 | 职责与适用范围 |
|---|---|
| [design-system.md](design-system.md) | **硬约束**：v0.2.0 样式分层、三主题 token、纸面层级、编辑衬线边界、字阶圆角、动效焦点、`STATUS_ICON`、共享控件与页面骨架 |
| [前端设计原则与已确认界面.md](前端设计原则与已确认界面.md) | 核心原则、冲突裁决顺序、跨产品设计取舍红线（MuseDesk / MailX / T3 Code / MotionHarness Studio）与已确认/实施基线登记 |
| [前端开发AI工作规范.md](前端开发AI工作规范.md) | AI 与协作者实施前端界面改动前的检查清单、边界与验收规范 |
| [navigation-map.md](navigation-map.md) | 现行一级导航、Studio Dock、项目内子视图、资源库跨库投递与数据模型边界（以 `src/shared/navigation/views.ts` 为准） |
| [knowledge-library-spec.md](knowledge-library-spec.md) | 参考片库、特效库、我的素材三库职责分离、v0.2.0 现行形态、稳定 ID 与诚实性约束 |
| [FengMotion-创作工作台产品规格.docx](FengMotion-创作工作台产品规格.docx) | 创作工作台三区职责与能力边界（产品方向参考，具体布局以工作台 C 稿决策为准） |

## 关联顶层契约与决策

- [页面职责合同](../页面职责合同.md) —— 页面职责、资源五维度状态与未接入能力表达（与 `src/api/types/resource.ts` 对应）。
- [工作台 C 稿与真实轨道决策](../../../docs/decisions/2026-12-18-工作台C稿与真实轨道.md) —— 工作台现行整屏布局、列宽偏好键与真实主序列识别规则。
- [后端接口与界面契约](../contracts/README.md) —— 各模块 API 与 DTO 事实来源。
- [开发进度](../dev/开发进度.md) 与 [前端架构](../../ARCHITECTURE.md) —— 实施历史与代码目录地图。
