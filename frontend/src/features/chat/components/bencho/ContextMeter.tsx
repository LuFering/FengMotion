import { useEffect, useId, useState } from "react";
import { useReducedMotion } from "@/shared/hooks/useReducedMotion";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "@/shared/ui/button";
import { SemIcons, UiIcon } from "@/shared/icons/UiIcon";
import "./bencho-blocks.css";

/** 一种内容类别。k 是该类的千 token 数（原版就是这么多）。 */
export type Kind = { id: string; name: string; k: number };

export type MeterStyle = "Field" | "Bar";

const fmt = (k: number) => k < 1 ? String(Math.round(k * 1000)) : `${k.toFixed(1)}K`;

function Elapsed({ startedAt }: { startedAt: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const update = () => setSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  return <span className="ctx-elapsed" aria-hidden="true">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>;
}

function Roll({ text, up }: { text: string; up: boolean }) {
  const reduced = useReducedMotion();
  if (reduced) return <span className="ctx-roll" aria-hidden="true">{text}</span>;
  const chars = text.split("");
  /* places counted from the right, so a new leading digit does not
     shift the keys of the ones already there */
  return (
    <span className="ctx-roll" aria-hidden="true">
      {chars.map((c, i) => {
        const place = chars.length - 1 - i;
        if (!/[0-9]/.test(c)) return <span key={`s${place}`} className="ctx-sym">{c}</span>;
        return (
          <span key={`p${place}`} className="ctx-wheel">
            <AnimatePresence initial={false} mode="popLayout">
              <motion.span
                key={c}
                className="ctx-digit"
                initial={{ y: up ? "0.18em" : "-0.18em", opacity: 0, filter: "blur(2px)" }}
                animate={{ y: "0em", opacity: 1, filter: "blur(0px)" }}
                exit={{ opacity: 0, filter: "blur(2px)", transition: { duration: 0.16 } }}
                transition={{ duration: 0.18, ease: [0.22, 0.61, 0.36, 1], delay: i * 0.008 }}
              >
                {c}
              </motion.span>
            </AnimatePresence>
          </span>
        );
      })}
    </span>
  );
}

const orderFor = (kinds: Kind[]) =>
  kinds.map((_, i) => i).sort((a, b) => kinds[b].k - kinds[a].k);

const ownersFor = (sizes: number[], order: number[], windowK: number) => {
  const out: (number | null)[] = [];
  order.forEach((ci) => {
    for (let j = 0; j < Math.round(sizes[ci]) && out.length < windowK; j++) out.push(ci);
  });
  while (out.length < windowK) out.push(null);
  return out;
};

/* the bar's corners: OUTER at its two ends, INNER where pieces meet */
const OUTER = 6;
const INNER = 2;
const corners = (first: boolean, last: boolean) => ({
  borderTopLeftRadius: first ? OUTER : INNER,
  borderBottomLeftRadius: first ? OUTER : INNER,
  borderTopRightRadius: last ? OUTER : INNER,
  borderBottomRightRadius: last ? OUTER : INNER,
});

/** 原版把 200 格写死成 20×10；窗口更大时行数跟着长，格宽不变。 */
const COLS = 20;
const DOT_W = 11;
const DOT_H = 11;
const GAP = 3;

export function ContextMeter({
  /* 五个档位，k 为千 token 数 */
  kinds,
  /* 窗口大小（千 token）。一个点 = 1K，所以它就是点数。 */
  windowK = 200,
  /* a field of dots, or one stacked bar */
  style = "Bar",
  /* the five hues, or strengths of the ink */
  colour = "Colour",
  /* 真实手动压缩入口（接入后端 /compact 接口后展示） */
  onCompact,
  compacting = false,
  startedAt,
  canCompact = true,
  blockedReason,
  result,
  onReload,
  /* 模型窗口上限是否已知（自定义代理模型常返回 null，为 false 时不伪造分母） */
  windowKnown = true,
  /* 是否已有实测 token 数据（老会话尚未记录 usage 时为 false，显示「—」并仍保留压缩按钮） */
  hasData = true,
}: {
  kinds: Kind[];
  windowK?: number;
  blockedReason?: string;
  result?: { success: boolean; message: string } | null;
  onReload?: () => void;
  style?: MeterStyle;
  colour?: "Colour" | "Mono";
  onCompact?: () => void;
  compacting?: boolean;
  startedAt?: number;
  canCompact?: boolean;
  windowKnown?: boolean;
  hasData?: boolean;
}) {
  const detailId = useId();
  const [hot, setHot] = useState<string | null>(null);
  const sizes = kinds.map(c => c.k);
  const used = sizes.reduce((a, b) => a + b, 0);
  const ORDER = orderFor(kinds);
  const showCapacity = hasData && windowKnown && windowK > 0;
  const failed = result && !result.success && !blockedReason;
  const done = result?.success && !blockedReason;
  // 重新加载期间保留焦点，原生 disabled 会触发失焦并关掉面板。
  const action = compacting ? undefined : onReload ?? (canCompact ? onCompact : undefined);
  const description = compacting ? "正在整理早期对话，收起面板不会中断。"
    : blockedReason || result?.message || "将早期对话整理成摘要，保留聊天记录。";
  // 突出分项时保持总量稳定，避免指针越过用量条时数字来回跳动。
  const target = used;
  /* 记上一值用 state 而不是 ref：渲染期不读写 ref。值变化时按「渲染期调整 state」
     的写法同步更新（React 会在提交前立即重渲染），本次渲染直接用算出的方向。 */
  const [roll, setRoll] = useState({ last: target, up: true });
  const rollUp = target !== roll.last ? target > roll.last : roll.up;
  if (target !== roll.last) setRoll({ last: target, up: rollUp });

  const rows = Math.max(1, Math.ceil(windowK / COLS));

  return (
    <div
      className="ctx"
      data-hot={hot || undefined}
      data-mono={colour === "Mono" || undefined}
      onPointerLeave={() => setHot(null)}
    >
      <div className="ctx-head">
        <span className="ctx-title">上下文用量</span>
      </div>
      <div className="ctx-figure" aria-live="polite">
        <span className="ctx-num">
          {hasData ? (
            <>
              <span className="ctx-sr">{fmt(target)}</span>
              <Roll text={fmt(target)} up={rollUp} />
            </>
          ) : (
            <span>—</span>
          )}
        </span>
        <span className="ctx-of">
          {!hasData ? "暂无用量数据" : windowKnown ? `/ ${windowK}K token` : "token · 容量未知"}
        </span>
        {showCapacity && <span className="ctx-percent">已用 {Math.min(100, Math.round(used / windowK * 100))}%</span>}
      </div>
      {!showCapacity ? null : style === "Bar" ? (
        <div
          className="ctx-bar"
          aria-hidden="true"
          onPointerLeave={() => setHot(null)}
        >
          {ORDER.map((ci, n) => {
            const c = kinds[ci];
            return (
              <i
                key={c.id}
                className="ctx-seg"
                data-kind={c.id}
                data-dim={hot !== null && c.id !== hot || undefined}
                /* the bar is one rounded shape cut into pieces: round at
                   its two ends, nearly square where two pieces meet */
                style={{
                  flexGrow: sizes[ci],
                  ...corners(n === 0, false),
                } as React.CSSProperties}
                onPointerEnter={() => setHot(c.id)}
              />
            );
          })}
          <i
            className="ctx-seg ctx-seg-room"
            style={{ flexGrow: Math.max(0, windowK - used), ...corners(false, true) }}
            data-dim={hot !== null || undefined}
            onPointerEnter={() => setHot(null)}
          />
        </div>
      ) : (
        <div
          className="ctx-grid"
          style={{
            /* fixed tracks, not fractions: a fraction lands each column on
               its own sub-pixel, and neighbouring squares round to
               different sizes */
            gridTemplateRows: `repeat(${rows}, ${DOT_H}px)`,
            gridTemplateColumns: `repeat(${COLS}, ${DOT_W}px)`,
            gap: GAP,
          }}
          aria-hidden="true"
          onPointerLeave={() => setHot(null)}
        >
          {ownersFor(sizes, ORDER, windowK).map((o, i) => (
            <i
              key={i}
              className="ctx-dot"
              data-kind={o === null ? undefined : kinds[o].id}
              data-dim={hot !== null && (o === null || kinds[o].id !== hot) || undefined}
              onPointerEnter={() => setHot(o === null ? null : kinds[o].id)}
            />
          ))}
        </div>
      )}
      {ORDER.length > 1 && (
        <div className="ctx-chips" onPointerLeave={() => setHot(null)}>
          {ORDER.map(ci => kinds[ci]).map(c => (
            <div className="ctx-chip" key={c.id} data-on={hot === c.id || undefined} onPointerEnter={() => setHot(c.id)}>
              <i className="ctx-swatch" data-kind={c.id} />
              {c.name}
              <span>{fmt(c.k)}</span>
            </div>
          ))}
        </div>
      )}
      {onCompact && (
        <div className="ctx-action">
          <div id={detailId} role="status" className="ctx-detail" data-error={failed || undefined}>
            {done && <UiIcon icon={SemIcons.success} size="sm" />}
            {failed && <UiIcon icon={SemIcons.warning} size="sm" />}
            {description}
          </div>
          <Button
            type="button"
            size="sm"
            className="ctx-act"
            data-done={done || undefined}
            aria-describedby={detailId}
            aria-busy={compacting}
            aria-disabled={!action}
            onClick={action}
          >
            <UiIcon className={!compacting && !onReload && !failed ? "ctx-fold" : undefined} icon={compacting ? SemIcons.loading : onReload || failed ? SemIcons.refresh : SemIcons.compactContext} size="md" />
            {compacting ? "正在压缩…" : onReload ? "重新加载" : failed ? "重试压缩" : done ? "再次压缩" : "压缩上下文"}
            {compacting && startedAt ? <Elapsed startedAt={startedAt} /> : null}
          </Button>
        </div>
      )}
    </div>
  );
}

export default ContextMeter;
