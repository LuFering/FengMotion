<br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/hero-masthead-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/hero-masthead-light.png">
    <img src="docs/assets/readme/hero-masthead-light.png" width="890" alt="FengMotion — From a single sentence to a finished film.">
  </picture>
</p>

<p align="center">
  <a href="README.md">简体中文</a> &nbsp;·&nbsp; <strong>English</strong>
</p>

<p align="center">
  <strong>Open-source AI video editor built on Remotion, with multi-agent orchestration and on-canvas editing</strong>
</p>

<p align="center">
  Orchestrate multi-engine AI agents (Codex / Claude Code / OpenCode / DeepSeek Harness) and visual node workflows to build, refine directly on canvas, preview in real time, and render editable multi-track Remotion video projects.
</p>

<p align="center">
  <a href="https://github.com/LuFering/FengMotion/releases/tag/v0.2.3">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/cta-download-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/cta-download-light.svg">
      <img src="docs/assets/readme/cta-download-light.svg" width="404" alt="FengMotion Desktop — Download v0.2.3 for Desktop">
    </picture>
  </a>
</p>

<p align="center">
  <sub>macOS (arm64) · Windows (x64) · Linux (AppImage) · bundled Java 21 &amp; Remotion runtime · ready out of the box</sub>
</p>

<p align="center">
  <a href="https://lufering.github.io/FengMotion/">Website</a> ·
  <a href="#official-showreel">Showreel</a> ·
  <a href="#from-one-sentence-to-on-canvas-editing">Workbench</a> ·
  <a href="#a-complete-ai-filmmaking-space">Studio Space</a> ·
  <a href="#made-with-fengmotion">Short Films</a> ·
  <a href="#architecture--roadmap">Architecture</a> ·
  <a href="#quick-start">Quick Start</a>
</p>

<p align="center">
  <a href="https://github.com/LuFering/FengMotion/releases/tag/v0.2.3"><img src="https://img.shields.io/badge/release-v0.2.3-2563eb?style=flat-square&labelColor=1e2430" alt="Release v0.2.3"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-16a34a?style=flat-square&labelColor=1e2430" alt="License: Apache-2.0"></a>
  <a href="PROGRESS.md"><img src="https://img.shields.io/badge/status-active%20development-d97706?style=flat-square&labelColor=1e2430" alt="Status: Active Development"></a>
  <img src="https://img.shields.io/badge/data-local%20first-334155?style=flat-square&labelColor=1e2430" alt="Data: Local First">
  <a href="https://linux.do/"><img src="https://img.shields.io/badge/LINUX-DO-e5a50a?style=flat-square&labelColor=1e2430" alt="LINUX DO"></a>
  <br>
  <img src="https://img.shields.io/badge/TypeScript-6-3178c6?style=flat-square&labelColor=1e2430&logo=typescript&logoColor=ffffff" alt="TypeScript 6">
  <img src="https://img.shields.io/badge/React-19-0891b2?style=flat-square&labelColor=1e2430&logo=react&logoColor=61dafb" alt="React 19">
  <img src="https://img.shields.io/badge/Remotion-4-2563eb?style=flat-square&labelColor=1e2430" alt="Remotion 4">
  <img src="https://img.shields.io/badge/Electron-45-47848f?style=flat-square&labelColor=1e2430&logo=electron&logoColor=9feaf9" alt="Electron 45">
  <img src="https://img.shields.io/badge/Java-21-4f46e5?style=flat-square&labelColor=1e2430" alt="Java 21">
  <img src="https://img.shields.io/badge/Agent-Multi--Harness-6d28d9?style=flat-square&labelColor=1e2430" alt="Agent Multi-Harness">
</p>

<br>

## Official Showreel

<!-- Official showreel: Animated WebP auto-plays inline on GitHub; optionally add a full-audio video link or GitHub user-attachments URL below -->

<p align="center">
  <img src="docs/assets/readme/official-showreel.webp" width="890" alt="FengMotion Official Showreel — From a single sentence to a finished film">
</p>

<p align="center">
  <sub>Official showreel · 60s auto-playing loop</sub>
</p>

<br>

## From One Sentence to On-Canvas Editing

<table>
  <tr>
    <td width="36%" valign="middle">
      <p>Instead of black-box video lottery, FengMotion writes a <strong>real, readable, incrementally editable multi-track Remotion codebase</strong> on your machine.</p>
      <p>Box-select any element directly on the live stage to request edits while the 12-track resizable timeline and reasoning tree stay synchronized — every revision keeps its own version history.</p>
      <p align="center">
        <a href="docs/assets/screenshots/v0.2.2/home-start.jpg"><img src="docs/assets/screenshots/v0.2.2/home-start.jpg" width="300" alt="FengMotion v0.2.2 Home screen — From a single sentence to a finished film"></a><br>
        <sub><b>Home Screen</b> · Start with a prompt, pick your model and skill</sub>
      </p>
    </td>
    <td width="64%" valign="middle" align="center">
      <a href="docs/assets/screenshots/v0.2.2/workbench-whale.jpg"><img src="docs/assets/screenshots/v0.2.2/workbench-whale.jpg" width="560" alt="FengMotion v0.2.2 Workbench: on-canvas Whale box-select editing, 12-track timeline, and action tree"></a><br>
      <sub><b>Live Workbench</b> · On-canvas editing · 12-track timeline · synchronized reasoning tree</sub>
    </td>
  </tr>
</table>

<br>

## A Complete AI Filmmaking Space

`v0.2.2` unites collaboration, orchestration, visual libraries, and studio logs inside one desktop workspace — built around a simple rule: **stay focused on your film, and step into Bot space only when you want to talk.** Click any screenshot to open the 2000px original capture.

<table>
  <tr>
    <td width="50%" valign="top" align="center">
      <a href="docs/assets/screenshots/v0.2.2/global-bot-escape.jpg"><img src="docs/assets/screenshots/v0.2.2/global-bot-escape.jpg" width="430" alt="FengMotion v0.2.2 Global Bot welcome view with top-bar fire-exit icon"></a><br>
      <sub><b>Global Bot &amp; Specialist Crew</b> · Press <code>Ctrl / ⌘ + J</code> for cross-view dispatch, tiered approvals, and undoable actions; the top-bar robot leaves a green fire-exit sign when away</sub>
    </td>
    <td width="50%" valign="top" align="center">
      <a href="docs/assets/screenshots/v0.2.2/workflow-canvas.jpg"><img src="docs/assets/screenshots/v0.2.2/workflow-canvas.jpg" width="430" alt="FengMotion v0.2.2 visual node workflow canvas"></a><br>
      <sub><b>Visual Node Workflow</b> · Briefs, assets, render stages, and review/rework loops on one canvas</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top" align="center">
      <a href="docs/assets/screenshots/v0.2.2/fx-library.jpg"><img src="docs/assets/screenshots/v0.2.2/fx-library.jpg" width="430" alt="FengMotion v0.2.2 FX library: 210 components, 124 shots, 51 styles"></a><br>
      <sub><b>385+ FX &amp; Shot Library</b> · 210 components / 124 camera shots / 51 styles with live previews and Scout environment injection</sub>
    </td>
    <td width="50%" valign="top" align="center">
      <a href="docs/assets/screenshots/v0.2.2/creation-studio.jpg"><img src="docs/assets/screenshots/v0.2.2/creation-studio.jpg" width="430" alt="FengMotion v0.2.2 My Creations heatmap, studio clock, and contact sheet"></a><br>
      <sub><b>My Creations &amp; Studio Log</b> · 16-week creation heatmap, studio clock, contact sheet, and three themes</sub>
    </td>
  </tr>
</table>

<br>

## Made with FengMotion

<!-- Showcase: 4 real FengMotion exports as auto-playing Animated WebPs (native 16:9 widescreen & 9:16 vertical) -->

<table>
  <tr>
    <td colspan="2" width="68%" valign="middle" align="center">
      <a href="docs/assets/readme/films/whale-breach.webp"><img src="docs/assets/readme/films/whale-breach.webp" width="560" alt="Whale Breach — photoreal ocean lighting and 12-track motion"></a><br>
      <sub><b>Whale Breach</b> · Photoreal ocean &amp; 12-track motion (16:9)</sub>
    </td>
    <td rowspan="2" width="32%" valign="middle" align="center">
      <a href="docs/assets/readme/films/spark-noon-vertical.webp"><img src="docs/assets/readme/films/spark-noon-vertical.webp" width="276" alt="SPARK NOON Soda — 9:16 vertical commercial motion"></a><br>
      <sub><b>SPARK NOON Soda</b> · Commercial motion &amp; splash FX (9:16 vertical)</sub>
    </td>
  </tr>
  <tr>
    <td width="34%" valign="top" align="center">
      <a href="docs/assets/readme/films/station-ticket.webp"><img src="docs/assets/readme/films/station-ticket.webp" width="272" alt="Station Ticket — 2D anime narrative short"></a><br>
      <sub><b>Station Ticket</b> · 2D anime narrative (16:9)</sub>
    </td>
    <td width="34%" valign="top" align="center">
      <a href="docs/assets/readme/films/deep-jellyfish.webp"><img src="docs/assets/readme/films/deep-jellyfish.webp" width="272" alt="Bioluminescent Jellyfish — deep-sea glow &amp; particles"></a><br>
      <sub><b>Bioluminescent Jellyfish</b> · Deep-sea glow &amp; particles (16:9)</sub>
    </td>
  </tr>
</table>

<p align="center">
  <sub>More official and community films coming soon · share yours via <a href="https://github.com/LuFering/FengMotion/issues">Issues</a></sub>
</p>

<br>

## Architecture & Roadmap

FengMotion separates app-wide control, specialist AI crew, and code-level film direction into three clear tiers — keeping creative freedom high while locking down host security and fact integrity:

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/architecture-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/architecture-light.svg">
    <img src="docs/assets/readme/architecture-light.svg" width="890" alt="FengMotion three-tier AI architecture and four-step controllable loop">
  </picture>
</p>

| Milestone | Status | Focus |
| --- | --- | --- |
| **v0.2.3** | **Released** | Desktop silent auto-update checks, Dynamic Island reminders, 3-theme detail modal (Markdown notes, progress, 3s auto-restart countdown), and cross-platform update channels |
| **v0.2.2** | **Released** | Three-tier Bot UI foundation, single-stream dialogue & approvals, robot animations & home easter egg, resizable timeline & project files panel, environment injection & transparent receipts, 3 themes & launch intro, cross-platform installers |
| **v0.2.4 ~ v0.3.0** | **Next** | Unbind Global & specialist Bots from frontend rules onto the native harness tool loop; cross-project environment source library & automated sync; multi-frame reference understanding & visual QA rework loop; 5-tier permissions & external skills |
| **v1.0** | **Long-term** | Migrate the backend cleanly into a TypeScript monorepo sharing contracts with the frontend and reusing bundled Node.js to drop the embedded JRE |

<br>

## Quick Start

**Download Desktop v0.2.3** &nbsp;—&nbsp; [macOS (Apple Silicon)][dmg] &nbsp;·&nbsp; [Windows Installer (x64)][setup] &nbsp;·&nbsp; [Windows Portable][portable] &nbsp;·&nbsp; [Linux (AppImage)][linux] &nbsp;·&nbsp; [All Releases][release]

1. **Install** — Download the desktop app for your OS (bundles Java 21 runtime & Remotion dependencies), with a local AI coding engine (Codex CLI, Claude Code, etc.) ready.
2. **Connect Engine** — Open **Settings** to detect and select your engine, model, and permission tier.
3. **Create** — Write a prompt, drop in media, or authorize a local source directory, then preview and refine frame by frame.

> Your media, source code, and renders always stay on your machine; AI creation runs through the engines and model providers you configure.

<br>

<details>
<summary>Local Development & Source Build</summary>

<br>

Requires **Node.js 22.18+**, **JDK 21**, **Maven**, and **FFmpeg** (see [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for full details):

```bash
# Terminal 1: install frontend deps & start backend
npm --prefix frontend ci
export FENGMOTION_NODE="$(command -v node)"
export FENGMOTION_REMOTION_DIR="$PWD/backend/remotion"
export FENGMOTION_NODE_MODULES="$PWD/frontend/node_modules"
export FENGMOTION_WORKFLOW_DIR="$PWD/frontend/workflow-v0.1.1"
export FENGMOTION_LIVE_PREVIEW_DIR="$PWD/frontend/live-preview"
cd backend && mvn spring-boot:run \
  -Dspring-boot.run.arguments="--fengmotion.data-dir=$HOME/FengMotion-dev/data --fengmotion.workspace-root=$HOME/FengMotion-dev/projects"
```

```bash
# Terminal 2: start frontend workbench (http://localhost:5173)
npm --prefix frontend run dev
```

</details>

<details>
<summary>Modules & Documentation</summary>

<br>

- **Modules**: [`frontend/`](frontend/ARCHITECTURE.md) (React 19 · TypeScript 6 · Vite workbench & live preview), [`backend/`](backend/SYSTEM_MAP.md) (Java 21 · Spring Boot · SQLite & Remotion renderer), [`desktop/`](desktop/README.md) (Electron 45 shell & packaging).
- **Docs**: [Official Website](https://lufering.github.io/FengMotion/) · [Development](docs/DEVELOPMENT.md) · [Three-Tier Blueprint](docs/decisions/2026-12-30-全局Bot与子Bot及Harness三层架构蓝图.md) · [Roadmap](ROADMAP.md) · [Progress](PROGRESS.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)
- **Credits & Licenses**: See [screenshot records](docs/assets/screenshots/README.md), [Open-Source Inspirations & Licensing](#open-source-inspirations--licensing), and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

</details>

<br>

## Open-Source Inspirations & Licensing

**Project License**

Original FengMotion source code is licensed under the **[Apache License 2.0](LICENSE)** (`Copyright 2026 FengMotion Contributors`). This license covers original FengMotion source code only and does not grant trademark rights to the "FengMotion" name or marks; third-party dependencies and bundled assets (including **Remotion 4**, **GSAP**, and the components below) remain governed by their respective original licenses.

**Open-Source Inspirations & Acknowledgements**

FengMotion's architecture and desktop experience were inspired by the following open-source and community projects. All corresponding features are implemented independently in FengMotion:

- **T3 Code**: Unified Thread/Turn persistent sessions, live turn steering & protocol-level interruption, turn checkpoints/diffs/revert, and thin control-plane principles.
- **MailX**: Borderless L-shaped unified shell, floating island content frame, centered dual-pane settings dialog, and rounded geometric icon language.
- **OpenDesign**: Structured question-form conventions, collapsible file-change cards, and desktop DSH subprocess descriptor cleanup practices.
- **MuseDesk**: Warm Folio tonal hierarchy, muted palette tokens, and layered bottom dock rhythm.
- **MotionHarness Studio**: Optical corner viewfinders, pentagonal playhead, and studio transport controls.
- **OpenTake**: Concise desktop settings taxonomy and navigation structure.

**Third-Party Components & Licenses**

Bundled or adapted third-party components and assets remain governed by their respective original licenses, including **Bencho** (MIT License), **LeiBox** (embedded composer adapter and elastic panel motion), **Remotion Scenes**, **Video Shotcraft**, **GSAP**, and built-in skill assets. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and [docs/DEVELOPMENT.md#许可说明](docs/DEVELOPMENT.md#许可说明) for full details and license texts.

<br>

---

<p align="center">
  <sub>
    <strong>FengMotion</strong> · From a single sentence to a finished film<br>
    <a href="https://lufering.github.io/FengMotion/">Website</a> ·
    <a href="https://github.com/LuFering/FengMotion/releases/tag/v0.2.3">Releases</a> ·
    <a href="docs/DEVELOPMENT.md">Development</a> ·
    <a href="CONTRIBUTING.md">Contributing</a> ·
    <a href="LICENSE">Apache-2.0</a> ·
    <a href="https://github.com/LuFering/FengMotion/issues">Issues</a> ·
    <a href="https://linux.do/">LINUX DO</a>
  </sub>
</p>

[release]: https://github.com/LuFering/FengMotion/releases/tag/v0.2.3
[dmg]: https://github.com/LuFering/FengMotion/releases/download/v0.2.3/FengMotion-0.2.3-mac-arm64.dmg
[setup]: https://github.com/LuFering/FengMotion/releases/download/v0.2.3/FengMotion-0.2.3-win-x64-setup.exe
[portable]: https://github.com/LuFering/FengMotion/releases/download/v0.2.3/FengMotion-0.2.3-win-x64-portable.exe
[linux]: https://github.com/LuFering/FengMotion/releases/download/v0.2.3/FengMotion-0.2.3-x86_64.AppImage
