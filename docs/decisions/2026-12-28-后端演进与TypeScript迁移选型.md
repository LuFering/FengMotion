# 后端演进与 TypeScript 迁移选型

日期：2026-12-28 · 状态：提议
范围：跨端（后端 / 前端 / 桌面端）
Owner：backend/ARCHITECTURE.md

## 问题

FengMotion 当前后端采用 Java 21 + Spring Boot + SQLite，在多任务编排、单项目串行锁、多路 SSE、事务一致性与取消唤醒方面表现稳健，并非能力或并发 QPS 瓶颈。但在 Electron + React + Remotion 桌面端形态下，它存在三项结构性成本：

1. **桌面端体积、内存基线与冷启动**：随包分发 JRE 与 Spring Boot Fat JAR 会增加安装包体积与常驻内存，启动耗时相对原生/Node 运行时多 1~3 秒，在低内存设备上与 Chromium 预览及 FFmpeg 渲染争抢资源。
2. **跨语言桥接与双端契约摩擦**：前端与桌面壳为 TypeScript，Remotion 渲染、AST 轨道分析与活体抓拍脚本（`backend/remotion/*.mjs`）跑在 Node.js 上；后端使用 Java 需要通过 `ProcessBuilder` 与 stdout JSON 桥接，且前后端 DTO 契约须双端同步维护。
3. **AI 协议生态节奏**：MCP 与新一代 Agent 编排 SDK 通常优先发布 TypeScript / Python 版本，Java 适配往往滞后。

因此需要明确：现阶段是否保持 Java、后期若开发新语言后端时在 **TypeScript** 与 **Rust** 之间如何取舍，以及如何控制迁移风险。

## 决策

1. **现阶段（`0.2.x ~ 0.3.x`）保持 Java 21 控制面不重写**：继续在现有架构上推进环境注入、Bot 透明协作与工作流闭环等产品核心定型，避免在需求高频演进期重写引发状态回归。同步做低成本桌面瘦身与治理：
   - 打包侧使用 `jlink` 裁剪最小 JRE，并配置合理的 JVM 堆内存上限（如 `-Xmx384m` / `-Xmx512m`）；
   - 使用 Java 21 虚拟线程承接 SSE 与子进程 IO，维持轻量并发；
   - 保持「Java 薄控制面 + Node/Python 子进程干重活」分层，并持续固化 `frontend/docs/contracts/` 的 HTTP/SSE 契约与 SQLite 表结构。
2. **后期大版本（如 `v1.0`）切换新语言后端时，优先选择 TypeScript（Node.js Monorepo）**：
   - 在 Electron + React + Remotion 形态下实现前端、桌面壳、后端控制面与 Remotion 渲染**四端同语言**；
   - 直接复用桌面端内置 Node.js 运行时，彻底移除随包 JRE 与额外 JVM 常驻内存；
   - 对标 T3 Code 共享 `packages/contracts`（统一 Schema 与类型），编译期消除前后端 DTO 漂移；
   - 将渲染、活体抓拍与 AST 解析从 CLI 子进程升级为同语言 Worker / 模块，直接传递 `AbortSignal`、进度事件与异常堆栈；
   - 原生衔接 MCP 官方 SDK 与 T3 Code 的事件驱动编排范式。
3. **禁止长期双后端并行维护**：采用「契约与数据模型先定型 → 大版本单切替换」路径，不并行维护 Java 与 TypeScript 两套业务功能后端。
4. **明确 Rust 的精准适用边界**：不将业务控制面整体重写为 Rust。仅在以下两种场景引入 Rust：
   - **路线级大重构**：未来决定彻底弃用 Electron（迁向 Tauri）并自研原生视频合成 / 解码内核（替代 Remotion + Chromium 作为主渲染引擎）；
   - **局部计算/IO 热点模块**：在 TypeScript 后端之下，仅对高频波形峰值提取、大工程全量文件指纹哈希、音视频帧索引等纯 CPU/IO 密集型热点按需封装轻量 Rust CLI 或 N-API 模块。

## 替代方案

- **立即重写为 TypeScript**：在产品交互、多轨与 Bot 协作模型仍高速迭代时重写，会消耗数月工期并引入隐性状态 Bug，且无法直接提升预览帧率或 LLM 推理速度。不采用。
- **将控制面整体重写为 Rust**：只要仍保留 Electron + Remotion，桌面端就离不开 Chromium 与 Node.js，Rust 依然要通过子进程调用 Node 跑渲染与抓拍，无法消除跨语言桥接与双套契约；同时承受更高的异步/生命周期研发门槛，却拿不到 95% 耗时所在（LLM、Chromium、FFmpeg）的底层算力红利。不采用。
- **Java 与 TypeScript 双后端长期并行**：每次新增或修改业务都要实现与验收两遍，严重拖垮产品节奏。不采用。

## 后果

- **正向**：现阶段保留 460+ 个 Java 类的工程沉淀并稳步收敛契约；未来切向 `v1.0` 时迁移靶点清晰、成本可控，切换后可显著减少桌面端体积、内存基线与跨语言摩擦。
- **约束**：Java 演进期间新增接口必须严格同步契约文档与表结构说明，减少绑定 Spring 私有细节的隐式协议，确保未来可平滑迁移至 TypeScript 控制面。

## 验证

- 未执行（当前为远期架构选型提议）。
- 现阶段 Java 桌面端调优（`jlink` / `-Xmx` / 虚拟线程）与远期 TypeScript Monorepo 迁移试点，按对应实施阶段单独补齐体积、内存基线、冷启动耗时与全量回归验收。
