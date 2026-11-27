/**
 * 抖音风逐字/逐词高亮字幕。思路参考 remotion-dev/template-tiktok（分页 + 当前词高亮），
 * 该模板未声明开源许可，本文件为独立实现，未复制其代码。
 */
import React, {useMemo} from 'react'
import {AbsoluteFill, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig} from 'remotion'
import {createTikTokStyleCaptions, type Caption, type TikTokPage} from '@remotion/captions'
import {measureTextWidth} from './measure'
import {markKeywords} from './text'
import {safeAreaFor, type SafePlatform} from './SafeArea'
import {FONT_SANS, isCjk, layoutGuide} from './theme'
import {useKitFontsReady} from './fonts'

export type {Caption} from '@remotion/captions'

export type CaptionPosition = 'bottom' | 'center' | 'top'

export type TikTokCaptionsProps = {
  /** 字幕数据（@remotion/captions 的 Caption 格式，毫秒）。中文可按字给时间戳；只有整句时间时用 captionsFromSentences 拆成逐字。 */
  captions: Caption[]
  /** 位置：bottom 下方（默认，竖屏离底约 22%，避开平台按钮）、center 画面中部、top 上方。 */
  position?: CaptionPosition
  /** 平台安全区：'douyin' 时竖屏字幕宽度避开右侧按钮栏、bottom 位置抬到底部文案区之上。默认 generic。 */
  platform?: SafePlatform
  /** 关键词：命中的字用 keywordColor 显示（可跨多个逐字 token，如 ['百万']）。 */
  keywords?: string[]
  /** 关键词颜色，默认亮橙 #FF7A1A。 */
  keywordColor?: string
  /** 在 position 基础上再上下偏移（占画面高度的比例，负数往上），默认 0。 */
  offsetY?: number
  /**
   * 需要避让的竖直区域（占画面高度的比例，0=顶，1=底），如素材自带烧录字幕在 {from: 0.8, to: 0.95}。
   * 字幕会挪到这个区域的上方（上方放不下时放到下方）。
   */
  avoid?: {from: number; to: number}
  /** 每页最多字数（中文按字、英文按字符），默认竖屏 12、横屏 16。 */
  maxCharsPerPage?: number
  /** 每页最多行数，默认 2；放不下时自动缩小字号。 */
  maxLines?: number
  /** 两个字之间停顿超过这么多毫秒就换页，默认 450。 */
  breakOnSilenceMs?: number
  /** 字号（px），默认按画面短边：竖屏约 76、横屏约 64。 */
  fontSize?: number
  fontWeight?: number
  /** 未读到的字的颜色，默认白色。 */
  color?: string
  /** 正在读的字的颜色，默认亮黄。 */
  highlightColor?: string
  /** 已读过的字的颜色，默认与 color 相同。 */
  spokenColor?: string
  /** 高亮方式：color 只变色（默认）、box 当前字加色块底、none 不高亮。 */
  highlight?: 'color' | 'box' | 'none'
  /** 描边颜色，默认黑色；传 null 不描边。 */
  strokeColor?: string | null
  /** 描边宽度（px），默认字号的 0.16。 */
  strokeWidth?: number
  /** 整页底板：none 无（默认，靠描边与阴影保证可读）、box 半透明深色圆角底板。 */
  background?: 'none' | 'box'
  /** 当前字放大比例，默认 1.08。 */
  activeScale?: number
  /** 换页入场：pop 弹入（默认）、rise 上浮、none 直接出现。 */
  enter?: 'pop' | 'rise' | 'none'
  /** 去掉句中标点（，。、；：），默认 true；？！保留。 */
  stripPunctuation?: boolean
  /** 整体时间偏移（毫秒），字幕比声音早/晚时微调，默认 0。 */
  offsetMs?: number
  /** 字幕宽度占画面宽度的比例上限，默认竖屏 0.84、横屏 0.72。 */
  widthRatio?: number
  style?: React.CSSProperties
}

const SENTENCE_END = /[。！？!?.…；;]$/
const CLAUSE_END = /[，,、：:]$/
const STRIP = /[，,。、；;：:]/g

/**
 * 把整句时间的字幕拆成逐字（中文）/ 逐词（其他）时间戳，时长按字数平均分配。
 * ASR 只给句级时间、或手写示例时用。
 *
 * @example captionsFromSentences([{text: '今天聊聊降噪耳机', startMs: 0, endMs: 1800}])
 */
export function captionsFromSentences(sentences: {text: string; startMs: number; endMs: number}[]): Caption[] {
  const out: Caption[] = []
  for (const s of sentences) {
    const units = isCjk(s.text) ? Array.from(s.text.replace(/\s+/g, '')) : s.text.split(/(?=\s)/).filter((w) => w.trim())
    /* 标点不占读音时间：并到前一个字上 */
    const merged: string[] = []
    for (const u of units) {
      if (merged.length && /^[，,。、；;：:！!？?…”’）)」』]+$/.test(u.trim())) merged[merged.length - 1] += u
      else merged.push(u)
    }
    const step = (s.endMs - s.startMs) / Math.max(1, merged.length)
    merged.forEach((text, i) => {
      const startMs = Math.round(s.startMs + step * i)
      out.push({text: !isCjk(text) && i > 0 && !text.startsWith(' ') ? ` ${text}` : text, startMs, endMs: Math.round(startMs + step), timestampMs: startMs, confidence: null})
    })
  }
  return out
}

/** 按字数上限、句末标点、停顿给 token 打分页标记，再交给 createTikTokStyleCaptions 分页。 */
export function paginateCaptions(captions: Caption[], maxChars: number, breakOnSilenceMs: number): TikTokPage[] {
  const sorted = [...captions].filter((c) => c.text.trim() !== '').sort((a, b) => a.startMs - b.startMs)
  const flagged: Caption[] = []
  let count = 0
  sorted.forEach((c, i) => {
    const next = sorted[i + 1]
    const len = c.text.replace(STRIP, '').trim().length
    count += len
    const nextLen = next ? next.text.replace(STRIP, '').trim().length : 0
    const gap = next ? next.startMs - c.endMs : Infinity
    const brk = !next || gap >= breakOnSilenceMs || SENTENCE_END.test(c.text.trim())
      || count + nextLen > maxChars || (CLAUSE_END.test(c.text.trim()) && count >= maxChars * 0.5)
    flagged.push({...c, pageBreakAfter: brk})
    if (brk) count = 0
  })
  return createTikTokStyleCaptions({captions: flagged, combineTokensWithinMilliseconds: Number.MAX_SAFE_INTEGER}).pages
}

type Token = {text: string; fromMs: number; toMs: number; width: number; kw?: boolean}

/** 按实测宽度分行；需要换行时尽量让各行等长（避免最后一行只剩一两个字）。 */
function layoutLines(tokens: Token[], maxWidth: number): Token[][] {
  const total = tokens.reduce((s, t) => s + t.width, 0)
  if (total <= maxWidth) return [tokens]
  const lineCount = Math.ceil(total / maxWidth)
  const target = total / lineCount
  const lines: Token[][] = [[]]
  let w = 0
  for (const t of tokens) {
    const line = lines[lines.length - 1]
    if (line.length && (w + t.width > maxWidth || (w + t.width / 2 > target && lines.length < lineCount))) {
      lines.push([t]); w = t.width
    } else { line.push(t); w += t.width }
  }
  return lines
}

const CaptionPage: React.FC<{page: TikTokPage; props: Required<Pick<TikTokCaptionsProps,
  'fontSize' | 'fontWeight' | 'color' | 'highlightColor' | 'spokenColor' | 'highlight' | 'strokeWidth' | 'background'
  | 'activeScale' | 'enter' | 'stripPunctuation' | 'maxLines' | 'offsetMs' | 'keywordColor'>> & {keywords: string[]; strokeColor: string | null; maxWidth: number; centerY: number; padL: number; padR: number; style?: React.CSSProperties}}> = ({page, props}) => {
  const frame = useCurrentFrame()
  const {fps} = useVideoConfig()
  const nowMs = page.startMs + (frame / fps) * 1000 - props.offsetMs
  const visible = page.tokens.map((t) => ({...t, text: props.stripPunctuation ? t.text.replace(STRIP, '') : t.text})).filter((t) => t.text.trim() !== '')
  const marks = markKeywords(visible.map((t) => t.text), props.keywords)
  const shown = visible.map((t, i) => ({...t, kw: marks[i]}))

  /* 测宽排版：放不下 maxLines 行时按比例缩小字号 */
  let fontSize = props.fontSize
  let lines: Token[][] = []
  for (let attempt = 0; attempt < 6; attempt++) {
    const measured = shown.map((t) => ({...t, width: measureTextWidth({text: t.text, fontFamily: FONT_SANS, fontSize, fontWeight: props.fontWeight, letterSpacingEm: 0.02}) * props.activeScale}))
    lines = layoutLines(measured, props.maxWidth)
    if (lines.length <= props.maxLines) break
    fontSize = Math.round(fontSize * 0.88)
  }

  const enterP = props.enter === 'none' ? 1 : spring({frame, fps, config: {damping: 14, stiffness: 220, mass: 0.6}, durationInFrames: Math.round(fps * 0.3)})
  const scale = props.enter === 'pop' ? interpolate(enterP, [0, 1], [0.78, 1]) : 1
  const dy = props.enter === 'rise' ? interpolate(enterP, [0, 1], [fontSize * 0.5, 0]) : 0
  const opacity = interpolate(enterP, [0, 0.5], [0, 1], {extrapolateRight: 'clamp'})
  const stroke = props.strokeColor ? props.strokeWidth : 0

  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      <div style={{position: 'absolute', left: props.padL, right: props.padR, top: `${props.centerY * 100}%`, display: 'flex', justifyContent: 'center',
        transform: `translateY(-50%) translateY(${dy}px) scale(${scale})`, opacity}}>
        <div style={{display: 'flex', flexDirection: 'column', alignItems: 'center', gap: fontSize * 0.08,
          padding: props.background === 'box' ? `${fontSize * 0.22}px ${fontSize * 0.42}px` : `${fontSize * 0.15}px`,
          background: props.background === 'box' ? 'rgba(10,10,14,0.62)' : undefined, borderRadius: fontSize * 0.28, ...props.style}}>
          {lines.map((line, li) => (
            <div key={li} style={{display: 'flex', whiteSpace: 'pre', lineHeight: 1.18}}>
              {line.map((t, ti) => {
                const active = nowMs >= t.fromMs && nowMs < t.toMs
                const spoken = nowMs >= t.toMs
                const color = props.highlight === 'color' && active ? props.highlightColor : t.kw ? props.keywordColor : spoken ? props.spokenColor : props.color
                const pop = active ? interpolate(nowMs - t.fromMs, [0, 90], [1, props.activeScale], {extrapolateRight: 'clamp'}) : 1
                return (
                  <span key={ti} style={{fontFamily: FONT_SANS, fontSize, fontWeight: props.fontWeight, color, display: 'inline-block',
                    transform: `scale(${props.highlight === 'none' ? 1 : pop})`, letterSpacing: '0.02em',
                    WebkitTextStroke: stroke ? `${stroke}px ${props.strokeColor}` : undefined, paintOrder: 'stroke fill',
                    textShadow: `0 ${fontSize * 0.05}px ${fontSize * 0.18}px rgba(0,0,0,0.55)`,
                    ...(props.highlight === 'box' && active ? {background: props.highlightColor, color: '#111', borderRadius: fontSize * 0.14,
                      padding: `0 ${fontSize * 0.06}px`, WebkitTextStroke: undefined, textShadow: 'none'} : {})}}>
                    {t.text}
                  </span>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </AbsoluteFill>
  )
}

/**
 * 抖音风字幕：按字数/标点/停顿分页，当前字（词）高亮放大，换页弹入；描边 + 阴影保证在任何画面上可读。
 * 中文按实测字宽换行，放不下时自动缩字号；可选位置与避让区域（素材自带烧录字幕时用 avoid 让开）。
 * 放在画面最上层（视频之后），铺满整个画面。
 *
 * @example <TikTokCaptions captions={captions} />                                       // 竖屏口播，底部
 * @example <TikTokCaptions captions={captions} position="center" background="box" />     // 画面中部带底板
 * @example <TikTokCaptions captions={captions} avoid={{from: 0.78, to: 0.95}} />         // 避开素材自带字幕
 */
export const TikTokCaptions: React.FC<TikTokCaptionsProps> = ({
  captions, position = 'bottom', offsetY = 0, avoid, maxCharsPerPage, maxLines = 2, breakOnSilenceMs = 450, fontSize, fontWeight = 800,
  color = '#FFFFFF', highlightColor = '#FFE14D', spokenColor, highlight = 'color', strokeColor = '#000000', strokeWidth, background = 'none',
  activeScale = 1.08, enter = 'pop', stripPunctuation = true, offsetMs = 0, widthRatio, style, platform = 'generic', keywords = [], keywordColor = '#FF7A1A',
}) => {
  const {fps, width, height} = useVideoConfig()
  const ready = useKitFontsReady()
  const {portrait} = layoutGuide(width, height)
  const short = Math.min(width, height)
  const fs = fontSize ?? Math.round(short * (portrait ? 0.07 : 0.06))
  const maxChars = maxCharsPerPage ?? (portrait ? 12 : 16)
  const insets = safeAreaFor(width, height, platform)
  const douyin = platform === 'douyin' && portrait
  /* 抖音竖屏：字幕整体放在左右安全边之间，不压右侧按钮栏 */
  const maxWidth = douyin ? Math.min(width * (widthRatio ?? 1), width - insets.left - insets.right) : width * (widthRatio ?? (portrait ? 0.84 : 0.72))
  const pages = useMemo(() => paginateCaptions(captions, maxChars, breakOnSilenceMs), [captions, maxChars, breakOnSilenceMs])

  /* 竖直位置（页中心占画面高度的比例） */
  const boxH = (fs * 1.18 * maxLines) / height
  const bottomY = douyin ? 1 - insets.bottom / height - boxH / 2 - 0.02 : (portrait ? 0.72 : 0.84)
  const topY = douyin ? insets.top / height + boxH / 2 + 0.04 : (portrait ? 0.2 : 0.16)
  let centerY = (position === 'top' ? topY : position === 'center' ? 0.5 : bottomY) + offsetY
  if (avoid) {
    const top = centerY - boxH / 2
    const bottom = centerY + boxH / 2
    if (bottom > avoid.from && top < avoid.to) {
      centerY = avoid.from - boxH / 2 - 0.02 >= boxH / 2 + 0.04 ? avoid.from - boxH / 2 - 0.02 : avoid.to + boxH / 2 + 0.02
    }
  }
  centerY = Math.min(1 - boxH / 2 - 0.03, Math.max(boxH / 2 + 0.03, centerY))

  if (!ready) return null
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      {pages.map((page, i) => {
        const next = pages[i + 1]
        const lastToken = page.tokens[page.tokens.length - 1]
        const lingerEnd = (lastToken?.toMs ?? page.startMs) + 350
        const endMs = next ? Math.min(next.startMs, Math.max(lingerEnd, page.startMs + 400)) : lingerEnd
        const from = Math.round(((page.startMs + offsetMs) / 1000) * fps)
        const dur = Math.max(1, Math.round(((endMs - page.startMs) / 1000) * fps))
        return (
          <Sequence key={i} from={from} durationInFrames={dur} name={`caption-${i + 1}`} layout="none">
            <CaptionPage page={page} props={{fontSize: fs, fontWeight, color, highlightColor, spokenColor: spokenColor ?? color, highlight,
              strokeColor, strokeWidth: strokeWidth ?? Math.max(2, Math.round(fs * 0.16)), background, activeScale, enter, stripPunctuation,
              maxLines, offsetMs: 0, maxWidth, centerY, style, keywords, keywordColor, padL: douyin ? insets.left : 0, padR: douyin ? insets.right : 0}} />
          </Sequence>
        )
      })}
    </AbsoluteFill>
  )
}
