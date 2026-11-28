# 后端文档索引

## 当前入口
- [2026-11-28 技能重新导入核验](audits/2026-11-28-skill-reimport.md)：固定来源、运行环境、原配字体、技术实跑与条件能力边界。


- [2026-11-28 原生渲染专项](audits/2026-11-28-native-render-diagnostic.md)：全局缓存受限写回退、真实产品源隔离探针、Chromium错误口径与资源边界。
- [后端持续开发台账](audits/2026-11-23-backend-completion.md)：单帧、源码隔离、强杀恢复、后台任务和完整核验进度；未最终完成。
- [2026-11-23 工作台后端缺口](audits/2026-11-23-workbench-backend-gaps.md)：任务取消/关闭、历史恢复互斥修复，以及仍未打通的后端事项。
- [后端体系地图](../SYSTEM_MAP.md)：执行链路、全部接口族、数据库/文件/内存边界及缺口。
- [后端开发指南](../DEVELOPMENT.md)：功能、优化、修复、文档和测试的开发入口与回归矩阵。
- [2026-11-20 体系基线](audits/2026-11-20-system-baseline.md)：本轮盘点口径和重新执行的测试结果。
- [项目进度与验证](../../PROGRESS.md)：跨前后端和桌面端的当前状态。
- [当前后端状态](当前实现状态.md)：当前概况与标注日期的历史快照。
- [启动和运行边界](../README.md)
- [架构与代码归属](../ARCHITECTURE.md)：当前目录、模块职责和测试约定。
- [Skill 包契约](../../frontend/docs/contracts/skill-package.md)
- [视频类型预设契约](../../frontend/docs/contracts/workflow-preset.md)
- [工程版本的元素声明](../../frontend/docs/contracts/scene-edit-metadata.md)：按版本读取声明、受控文字写回、快照校验与失败清理。

## 专题说明

- [工作台源码编辑闭环](../../frontend/docs/contracts/workbench-source.md)：工作稿指纹、AI 不自动出片、精准 JSX 目标和幂等出片作业。

- [源码实时预览](../../frontend/docs/contracts/live-preview.md)：Java 进程启动、复用、健康检查、空闲回收和桌面运行时配置。

- [可替换镜头验证样例](audits/shot-replacement-pilot.md)：局部渲染、帧时序与独立音轨保留的验证步骤。
- [首次创作镜头装配](shot-timeline.md)：选择试点的请求、源码与镜头清单契约。
- [镜头候选稿契约](../../frontend/docs/contracts/shot-candidates.md)：隔离预览、确认提交、幂等和失败回滚。
- [会话消息持久化](会话消息持久化.md)
- [事务与 SQLite 写锁](事务与SQLite写锁.md)
- [DSH 集成与接口清单](harness集成与接口清单.md)：包含多个时间点的修订；旧包名和旧结论应以当前架构及源码为准。
- [任务请求与修改流程](任务请求契约与修改执行流程.md)：场景数据任务的契约背景，不等同于自由源码创作队列。

## 历史记录

以下文档保留原位置，避免破坏已有引用。它们记录当时的状态，不能用其中的“未实现”判断当前能力。

- [2026-11-05 前后端接手记录](前后端接手与打通进展-2026-11-05.md)
- [2026-11-05 实现状态快照](当前实现状态.md#2026-11-05-历史快照)
- [任务系统第一阶段](任务系统.md)
- [供前端改造的接口清单](接口清单-供前端改造.md)
- [执行隔离实测报告](执行隔离实测报告.md)
