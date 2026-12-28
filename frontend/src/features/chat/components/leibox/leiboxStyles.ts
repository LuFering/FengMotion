/** 注入 Shadow DOM 的主题和工作台适配规则。用量晚于输入框到达时通过 data-show-context 切换。 */
export function composerThemeCss(): string {
  return `
          /* ── 紧凑型外框与圆角恢复：由方形改回优雅流线型大圆角卡片，大幅压缩上下高度 ── */
          [data-message-composer-surface] {
            border-radius: var(--lbx-composer-radius, 20px) !important;
            transition: background-color 160ms ease, border-color 160ms ease, box-shadow 160ms ease !important;
          }
          [data-message-composer-surface] > div {
            padding: 8px 12px 6px 12px !important;
          }

          /* ── 压缩输入区域最小高度：从 60px 缩为 36px ── */
          textarea.composer-textarea {
            min-height: 36px !important;
            max-height: var(--lbx-input-max-height, 300px) !important;
            /* 宿主可给更小高度；不能沿用引擎按 300px 判断后的 overflow:hidden。 */
            overflow-y: auto !important;
            line-height: 20px !important;
            font-size: 13px !important;
            padding: 0 !important;
          }
          /* 镜像高亮渲染层同步高度 */
          [data-message-composer-surface] [style*="min-height: 60px"],
          [data-message-composer-surface] [style*="minHeight: 60px"] {
            min-height: 36px !important;
            line-height: 20px !important;
            font-size: 13px !important;
          }

          /* 文字由镜像层绘制，textarea 仅接收输入/选择；主题不可把两层同时染色。
             使用同一排版参数，自动高度由组件内测量维护，避免长句两行重叠与裁切。 */
          [data-theme] textarea.composer-textarea,
          [data-theme] textarea.composer-textarea::placeholder {
            color: transparent !important;
            -webkit-text-fill-color: transparent !important;
            caret-color: var(--theme-fg, currentColor);
          }
          [data-message-composer-content] {
            color: var(--theme-fg, inherit);
            padding: 0 !important;
            max-height: var(--lbx-input-max-height, 300px) !important;
          }
          textarea.composer-textarea--empty {
            height: var(--lbx-empty-height, 60px) !important;
          }
          [data-message-composer-surface] .composer-toolbar {
            margin-top: var(--lbx-toolbar-gap, 10px) !important;
          }
          [data-message-composer-content] > span[data-fm-placeholder] {
            color: var(--lbx-placeholder, var(--theme-text-secondary)) !important;
          }

          /* ── 底部操作工具行（加号、权限、模型、发送）微调紧凑 ── */
          [data-message-composer-surface] .composer-footer,
          [data-message-composer-surface] .mt-2.flex.items-center,
          [data-message-composer-surface] div:has(> button[aria-label="发送消息"]),
          [data-message-composer-surface] div:has(> button[aria-label="Stop"]) {
            margin-top: 4px !important;
          }

          /* 切主题的那一拍禁用过渡（对应外层 html.theme-switching，见 useLeiBoxMount syncTheme） */
          [data-theme-switching],
          [data-theme-switching] *,
          [data-theme-switching] *::before,
          [data-theme-switching] *::after {
            transition: none !important;
          }

          /* ── 主题模式 1：深色模式（dark） ── */
          /* --lbx-surface* 由宿主页面给（对话页 = 浮起层那一档），变量会穿过 Shadow DOM 继承进来；
             没给的页面（工作台右栏）回落到原来的写死值 */
          [data-theme="dark"] [data-message-composer-surface] {
            background: var(--lbx-surface, #15161a) !important;
            color: #ededed !important;
            border: var(--lbx-surface-border, 1px solid rgba(255, 255, 255, 0.09)) !important;
            box-shadow: var(--lbx-surface-shadow, 0 4px 20px rgba(0, 0, 0, 0.4), 0 0 0 1px rgba(255, 255, 255, 0.04)) !important;
          }
          [data-theme="dark"] [data-message-composer-surface]:focus-within {
            border-color: var(--lbx-surface-focus-line, rgba(59, 140, 248, 0.45)) !important;
            box-shadow: var(--lbx-surface-shadow-focus, 0 6px 24px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(59, 140, 248, 0.25)) !important;
          }
          /* 占位文字高亮层深色适配 */
          [data-theme="dark"] .text-gray-400,
          [data-theme="dark"] span:has(+ textarea) {
            color: #6e6e6e !important;
          }
          /* 加号按钮深色 */
          [data-theme="dark"] button[aria-label*="添加"],
          [data-theme="dark"] button[aria-label*="Add"],
          [data-theme="dark"] .group\\/add {
            background: rgba(255, 255, 255, 0.06) !important;
            color: #9a9a9a !important;
          }
          [data-theme="dark"] button[aria-label*="添加"]:hover,
          [data-theme="dark"] button[aria-label*="Add"]:hover,
          [data-theme="dark"] .group\\/add:hover {
            background: rgba(255, 255, 255, 0.12) !important;
            color: #ededed !important;
          }
          /* 权限选择器按钮深色 */
          [data-theme="dark"] button:has(span.sr-only):not([aria-label*="添加"]):not([aria-label*="发送"]) {
            color: #9a9a9a !important;
          }
          [data-theme="dark"] button:has(span.sr-only):not([aria-label*="添加"]):not([aria-label*="发送"]):hover {
            color: #ededed !important;
          }
          /* 发送按钮深色禁用态。引擎实际的 aria-label 是「发送」，原先只写「发送消息」从未命中，
             深色下禁用态是浅灰底配深灰箭头（约 1.6:1）。两种标签都认。 */
          [data-theme="dark"] button[aria-label="发送"]:disabled,
          [data-theme="dark"] button[aria-label="发送消息"]:disabled {
            background: rgba(255, 255, 255, 0.08) !important;
            color: rgba(255, 255, 255, 0.25) !important;
          }

          /* ── 主题模式 2：触感/纸感模式（tactile） ── */
          [data-theme="tactile"] [data-message-composer-surface] {
            background: var(--lbx-surface, #faf8f1) !important;
            color: #22231f !important;
            border: var(--lbx-surface-border, 1px solid rgba(34, 35, 31, 0.18)) !important;
            box-shadow: var(--lbx-surface-shadow, 0 2px 8px rgba(34, 35, 31, 0.08)) !important;
          }
          [data-theme="tactile"] [data-message-composer-surface]:focus-within {
            border-color: var(--lbx-surface-focus-line, rgba(217, 169, 43, 0.6)) !important;
            box-shadow: var(--lbx-surface-shadow-focus, 0 4px 12px rgba(34, 35, 31, 0.12)) !important;
          }
          [data-theme="tactile"] button[aria-label*="添加"],
          [data-theme="tactile"] button[aria-label*="Add"],
          [data-theme="tactile"] .group\\/add {
            background: rgba(34, 35, 31, 0.08) !important;
            color: #55534a !important;
          }

          /* ── 主题模式 3：浅色模式（light） ──
             原先「保持默认设计」，宿主传的 --lbx-surface* 在浅色下不生效（打磨方案 §2.1 / §3.3）。
             回落值取组件默认浅色的实测计算值（白底、无边框、0 8px 24px 阴影，聚焦加深），
             没传变量的页面外观不变 */
          [data-theme="light"] [data-message-composer-surface] {
            background: var(--lbx-surface, #ffffff) !important;
            border: var(--lbx-surface-border, 0 solid #e5e7eb) !important;
            box-shadow: var(--lbx-surface-shadow, 0 8px 24px rgba(31, 38, 48, 0.09)) !important;
          }
          /* 浅色 / 触感的发送禁用态：引擎默认是墨色 22% 底配近白箭头，箭头几乎看不见；改为淡底配半透明墨色箭头 */
          [data-theme="light"] button[aria-label="发送"]:disabled,
          [data-theme="light"] button[aria-label="发送消息"]:disabled {
            background: rgba(31, 41, 55, 0.08) !important;
            color: rgba(31, 41, 55, 0.38) !important;
          }
          [data-theme="tactile"] button[aria-label="发送"]:disabled,
          [data-theme="tactile"] button[aria-label="发送消息"]:disabled {
            background: rgba(34, 35, 31, 0.08) !important;
            color: rgba(34, 35, 31, 0.40) !important;
          }
          [data-theme="light"] [data-message-composer-surface]:focus-within {
            border-color: var(--lbx-surface-focus-line, #e5e7eb) !important;
            box-shadow: var(--lbx-surface-shadow-focus, 0 10px 30px rgba(31, 38, 48, 0.13)) !important;
          }

          /* ── Shadow DOM 内悬浮注释（HoverCard / Tooltip）1:1 对齐全站 .fm-tooltip 体系（浅/深/纸三主题）──
             portal 挂在 ShadowRoot 顶层，用 :host([data-theme]) 命中；
             同步覆盖官方 .rounded-xl（19.2px 药丸）与 .ui-menu-surface 内缩 outline，保持与 .fm-tooltip 像素一致。 */
          [data-slot="hover-card-content"],
          [data-slot="tooltip-content"],
          [data-spring-tone="hint"] {
            box-sizing: border-box !important;
            display: inline-flex !important;
            align-items: center !important;
            gap: 7px !important;
            max-width: 260px !important;
            min-height: 28px !important;
            padding: 5px 10px !important;
            border-radius: 8px !important;
            border: 1px solid rgba(0, 0, 0, 0.09) !important;
            outline: none !important;
            background: rgba(255, 255, 255, 0.96) !important;
            color: #141416 !important;
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.10), 0 2px 6px rgba(0, 0, 0, 0.05) !important;
            backdrop-filter: blur(12px) !important;
            -webkit-backdrop-filter: blur(12px) !important;
            font-family: var(--font-sans, "Geist Variable", -apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif) !important;
            font-size: 12px !important;
            font-weight: 520 !important;
            line-height: 1.3 !important;
            letter-spacing: -0.005em !important;
            white-space: nowrap !important;
            pointer-events: none !important;
            user-select: none !important;
          }
          [data-slot="hover-card-content"] > [data-spring-shell],
          [data-slot="tooltip-content"] > [data-spring-shell],
          [data-spring-tone="hint"] > [data-spring-shell] {
            outline: none !important;
            border: 0 !important;
            background: transparent !important;
            box-shadow: none !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          [data-slot="hover-card-content"] *,
          [data-slot="tooltip-content"] *,
          [data-spring-tone="hint"] * {
            color: inherit !important;
            font: inherit !important;
            letter-spacing: inherit !important;
          }
          :host([data-theme="dark"]) [data-slot="hover-card-content"],
          :host([data-theme="dark"]) [data-slot="tooltip-content"],
          :host([data-theme="dark"]) [data-spring-tone="hint"],
          [data-theme="dark"] [data-slot="hover-card-content"],
          [data-theme="dark"] [data-slot="tooltip-content"],
          [data-theme="dark"] [data-spring-tone="hint"] {
            border-color: rgba(255, 255, 255, 0.13) !important;
            background: rgba(24, 24, 28, 0.94) !important;
            color: #f4f4f6 !important;
            box-shadow: 0 12px 30px rgba(0, 0, 0, 0.54), 0 2px 8px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.07) !important;
          }
          :host([data-theme="tactile"]) [data-slot="hover-card-content"],
          :host([data-theme="tactile"]) [data-slot="tooltip-content"],
          :host([data-theme="tactile"]) [data-spring-tone="hint"],
          [data-theme="tactile"] [data-slot="hover-card-content"],
          [data-theme="tactile"] [data-slot="tooltip-content"],
          [data-theme="tactile"] [data-spring-tone="hint"] {
            border: 1.5px solid #22231f !important;
            border-radius: 9px !important;
            background: #faf8f1 !important;
            color: #22231f !important;
            box-shadow: 2.5px 2.5px 0 #22231f !important;
            backdrop-filter: none !important;
            -webkit-backdrop-filter: none !important;
            font-weight: 560 !important;
          }

          /* ── 弹出菜单（权限菜单与添加菜单）在所有主题下均有实色背景 ── */
          .morph-menu-content {
            background: var(--theme-elevated, #16171b) !important;
            color: var(--theme-fg, #ededed) !important;
            border: 1px solid var(--theme-border, rgba(255,255,255,0.1)) !important;
            border-radius: 14px !important;
            box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45) !important;
          }
          [data-theme="tactile"] .morph-menu-content {
            background: #faf8f1 !important;
            color: #22231f !important;
            border: 1px solid rgba(34, 35, 31, 0.18) !important;
            box-shadow: 0 8px 24px rgba(34, 35, 31, 0.15) !important;
          }
          [data-theme="light"] .morph-menu-content {
            background: #ffffff !important;
            color: #1f2937 !important;
            border: 1px solid #e5e7eb !important;
            box-shadow: 0 8px 24px rgba(0, 0, 0, 0.1) !important;
          }

          /* 先留足添加、占用与发送的可点击宽度，只缩短中间的模型名。 */
          .original-composer-container[data-workbench] .composer-toolbar,
          .original-composer-container[data-workbench] .composer-model-tools { gap: 4px !important; }
          .original-composer-container[data-workbench] .composer-primary-tools { min-width: 32px !important; }
          .original-composer-container[data-workbench] .composer-model-tools { flex-shrink: 1 !important; min-width: 0 !important; }
          .original-composer-container[data-workbench] .composer-model-tools div:has(.fm-model-trigger) { min-width: 0 !important; }
          .original-composer-container[data-workbench] .composer-model-tools .fm-model-trigger { min-width: 0 !important; }
          .original-composer-container:not([data-show-context]) .composer-model-tools > div:has(button[aria-label^="Context"]) { display: none !important; }
          /* 宿主可选择单行布局，原有输入镜像、工具菜单与发送逻辑共用。 */
          @container inline-composer (min-width: 0px) {
            [data-message-composer-surface] > div {
              display: grid !important;
              grid-template-columns: 32px minmax(0, 1fr) auto;
              gap: 10px;
              align-items: end;
              padding: 11px 12px !important;
            }
            [data-message-composer-surface] > div > :has(> textarea.composer-textarea) {
              grid-area: 1 / 2;
              align-self: center;
              min-width: 0;
            }
            [data-message-composer-surface] .composer-toolbar { display: contents !important; }
            .composer-primary-tools { grid-area: 1 / 1; }
            .composer-model-tools { grid-area: 1 / 3; }
            /* 引擎写入的内联高度至少 60px，单行模式按实际行数自适应。 */
            textarea.composer-textarea { display: block; field-sizing: content; height: auto !important; }
            [data-message-composer-surface] :is(textarea.composer-textarea, [data-message-composer-content]) {
              min-height: 20px !important;
            }
            .fm-model-trigger { max-width: 142px !important; }
            .fm-model-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
          }
          :host([data-fm-reduce-motion]) *, :host([data-fm-reduce-motion]) *::before, :host([data-fm-reduce-motion]) *::after {
            animation-duration: .01ms !important;
            animation-delay: 0s !important;
            animation-iteration-count: 1 !important;
            transition-duration: .01ms !important;
            transition-delay: 0s !important;
            scroll-behavior: auto !important;
          }
        `
}

/**
 * 胶囊的环绕光与两级抽屉样式。
 *
 * 必须注入到官方组件的 Shadow DOM 里 —— 这些类名作用在它渲染出来的节点上，
 * 外部样式表穿不进去。光效沿用首页输入框那套（conic-gradient + mask xor
 * 裁成 2px 描边 + drop-shadow 发光），不用 box-shadow 是因为渐变要跑起来。
 */
export const PILL_CSS = `
/* External SVG images keep brand colors; monochrome Codex follows dark mode. */
[data-theme="dark"] img.fm-model-logo[src*="/openai.svg"] { filter:invert(1); }
@property --lbx-hz-spin { syntax: '<angle>'; initial-value: 0deg; inherits: false; }
.lbx-hz-glow { position: relative; display: inline-flex; }
.lbx-hz-glow-ring {
  position: absolute; inset: -2px; border-radius: 999px; padding: 2px;
  pointer-events: none;
  background: conic-gradient(from var(--lbx-hz-spin),
    transparent 0deg, transparent 130deg,
    color-mix(in srgb, var(--lbx-engine-color, #4D6BFE) 45%, transparent) 200deg,
    var(--lbx-engine-color, #4D6BFE) 265deg,
    #fff 292deg,
    var(--lbx-engine-color, #4D6BFE) 315deg,
    color-mix(in srgb, var(--lbx-engine-color, #4D6BFE) 45%, transparent) 350deg,
    transparent 360deg);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
  filter: drop-shadow(0 0 5px color-mix(in srgb, var(--lbx-engine-color, #4D6BFE) 90%, transparent))
          drop-shadow(0 0 11px color-mix(in srgb, var(--lbx-engine-color, #4D6BFE) 60%, transparent));
}
[aria-busy="true"] .lbx-hz-glow-ring {
  animation: lbx-hz-spin-cw 2.8s linear infinite;
}
@keyframes lbx-hz-spin-cw { to { --lbx-hz-spin: 360deg; } }
@media (prefers-reduced-motion: reduce) { .lbx-hz-glow-ring { animation: none; } }

/* One engine token colors the whole pill; the clockwise orbit is unchanged. */
.fm-model-trigger:not(.fm-model-square) {
  background:color-mix(in srgb,var(--lbx-engine-color) 5%,var(--theme-bg,#fff)) !important;
  border-color:color-mix(in srgb,var(--lbx-engine-color) 28%,var(--theme-border,#e5e7eb)) !important;
  box-shadow:0 0 8px color-mix(in srgb,var(--lbx-engine-color) 18%,transparent) !important;
}
/* 方形模型按钮（窄输入框里只显示 logo）：引擎打包样式写死 #fff 底 / #d8dbe2 描边 / #f7f8fa 悬停，
   上面那条 :not(.fm-model-square) 管不到它，深色和触感下是一块白方块。改为跟随 syncTheme 写入的主题变量。 */
.fm-model-square {
  background:var(--theme-elevated,#fff) !important;
  border-color:var(--theme-border,#d8dbe2) !important;
  box-shadow:none !important;
}
.fm-model-square:hover:not(:disabled) { background:var(--theme-hover,#f7f8fa) !important; }
.fm-model-trigger:focus-visible { outline-color:var(--lbx-engine-color) !important; }
/* 角度在主文档注册，光沿胶囊边缘顺时针绕行。 */
.fm-model-trigger::after {
  background: conic-gradient(from var(--lbx-model-angle), transparent 0deg, transparent 145deg, color-mix(in srgb,var(--lbx-engine-color) 45%,#fff) 235deg, var(--lbx-engine-color) 300deg, #fff 330deg, var(--lbx-engine-color) 348deg, transparent 360deg) !important;
  animation: none !important;
}
.fm-model-trigger[aria-busy="true"]::after {
  animation: lbx-model-flow 3.4s linear infinite !important;
}
@keyframes lbx-model-flow { from { --lbx-model-angle: 0deg; } to { --lbx-model-angle: 360deg; } }
@media (prefers-reduced-motion: reduce) { .fm-model-trigger::after { animation: none !important; } }

/* 引擎清单探测中（LeiBoxComposer 给 composer 挂 data-harness-loading）：模型按钮显示骨架扫光，
   不显示引擎自带的占位 ✦。::after 已被流光描边占用，扫光改用背景渐变；节奏与 fm-components.css
   的 fmShimmer 一致（1.4s）。shadow DOM 里引用不到文档级 @keyframes，所以这里单独定义一份。
   多加一层 .original-composer-container，优先级才能压过上面的悬停规则。 */
.original-composer-container[data-harness-loading] .fm-model-trigger,
.original-composer-container[data-harness-loading] .fm-model-square {
  pointer-events:none;
  /* 按钮自带 transition-colors：不关掉的话，描边会停在过渡起点的浅蓝色（实测 400ms 后仍是 rgb(204,226,249)） */
  transition:none !important;
  border-color:transparent !important;
  box-shadow:none !important;
  background:linear-gradient(100deg,
    var(--theme-hover,#f1f2f4) 30%,
    color-mix(in srgb,currentColor 9%,var(--theme-hover,#f1f2f4)) 50%,
    var(--theme-hover,#f1f2f4) 70%) !important;
  background-size:250% 100% !important;
  animation:lbx-model-skel 1.4s ease-in-out infinite;
}
.original-composer-container[data-harness-loading] .fm-model-trigger > *,
.original-composer-container[data-harness-loading] .fm-model-square > * { visibility:hidden; }
.original-composer-container[data-harness-loading] .fm-model-trigger::after,
.original-composer-container[data-harness-loading] .fm-model-square::after { display:none !important; }
@keyframes lbx-model-skel { from { background-position:100% 0; } to { background-position:0% 0; } }

/* 引擎不可用（LeiBoxComposer 挂 data-engine-status，状态词放在 --lbx-engine-status）：
   官方胶囊只会写「选择模型」，看不出原因。这里把模型名换成状态词（未接入 / 配置有误 / 状态未知），
   用警示色描边、停掉流光，强度短标也藏起来 —— 引擎不可用时强度没有意义。
   读屏仍读官方 aria-label；可见文字由宿主的 title 与输入框旁的「去设置」入口补充。 */
.original-composer-container[data-engine-status] .fm-model-trigger:not(.fm-model-square) {
  border-color:color-mix(in srgb,#d08a2c 55%,var(--theme-border,#e5e7eb)) !important;
  background:color-mix(in srgb,#d08a2c 8%,var(--theme-bg,#fff)) !important;
  box-shadow:none !important;
}
.original-composer-container[data-engine-status] .fm-model-trigger::after { display:none !important; }
.original-composer-container[data-engine-status] .fm-model-name { font-size:0 !important; }
.original-composer-container[data-engine-status] .fm-model-name::before {
  content:var(--lbx-engine-status);
  font-size:12px;
  color:color-mix(in srgb,#d08a2c 85%,var(--theme-fg,#1f2937));
}
.original-composer-container[data-engine-status] .fm-model-name + span { display:none !important; }
.original-composer-container[data-workbench] .fm-model-square {
  width: 32px !important;
  height: 32px !important;
  min-width: 32px !important;
  padding: 0 !important;
  border-radius: 999px !important;
  border-color: transparent !important;
  background: transparent !important;
  box-shadow: none !important;
}
.original-composer-container[data-workbench] .fm-model-square:hover:not(:disabled) {
  background: var(--theme-hover) !important;
}
.original-composer-container[data-workbench] .fm-model-square::after { display: none !important; }
.original-composer-container[data-workbench][data-engine-status] .fm-model-square {
  border-color: color-mix(in srgb, #d08a2c 55%, var(--theme-border, #e5e7eb)) !important;
  background: color-mix(in srgb, #d08a2c 10%, transparent) !important;
}
.original-composer-container[data-workbench] .fm-model-trigger:not(.fm-model-square) {
  min-width:0 !important;
  max-width:var(--lbx-model-limit, 122px) !important;
  padding-inline:5px !important;
  gap:4px !important;
  border-color:transparent !important;
  border-radius:6px !important;
  background:transparent !important;
  box-shadow:none !important;
}
.original-composer-container[data-workbench] .fm-model-trigger:not(.fm-model-square):hover { background:var(--theme-hover) !important; }
.original-composer-container[data-workbench] .fm-model-trigger::after { display:none !important; }
.original-composer-container[data-workbench] .fm-model-name { min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.original-composer-container[data-workbench] .fm-model-name + span { display:none !important; }
@media (prefers-reduced-motion: reduce) {
  .original-composer-container[data-harness-loading] .fm-model-trigger,
  .original-composer-container[data-harness-loading] .fm-model-square { animation:none; }
}

.lbx-hz-panel { overflow: hidden; padding: 6px 0; }
.lbx-hz-track { display: flex; width: 200%; transition: transform var(--fm-dur-panel, 220ms) var(--fm-ease, ease); }
.lbx-hz-panel[data-pane="model"] .lbx-hz-track { transform: translateX(-50%); }
.lbx-hz-page { width: 50%; flex-shrink: 0; padding: 0 10px; }
.lbx-hz-row {
  display: flex; align-items: center; gap: 6px; width: 100%;
  padding: 7px 8px; margin: 1px 0; border: 0; border-radius: 8px;
  background: transparent; color: inherit; font: inherit; font-size: 12.5px;
  text-align: left; cursor: pointer; transition: background-color 140ms ease;
}
.lbx-hz-row:hover { background: color-mix(in srgb, currentColor 7%, transparent); }
.lbx-hz-row--on { background: color-mix(in srgb, var(--lbx-engine-color, #4D6BFE) 14%, transparent); }
.lbx-hz-back {
  display: inline-flex; align-items: center; gap: 3px;
  margin: 2px 0 4px; padding: 3px 6px; border: 0; border-radius: 6px;
  background: transparent; color: inherit; font: inherit; font-size: 11px;
  opacity: .65; cursor: pointer;
}
.lbx-hz-back:hover { opacity: 1; background: color-mix(in srgb, currentColor 7%, transparent); }
`
