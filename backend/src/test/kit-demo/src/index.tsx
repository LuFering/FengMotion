/* kit 演示工程：每个组件一段（120 帧），外加 9:16 竖屏版面。只给测试与人工看图用。 */
import React from 'react'
import {AbsoluteFill, Composition, registerRoot, Sequence} from 'remotion'
import {
  BarChart, CenterGrid, CountUp, FeatureCard, LineChart, LogoReveal, SafeArea, SceneSequence,
  StaggerIn, TextReveal, layoutGuide, sceneTimeline,
} from '@fengmotion/kit'

const DARK = '#0b1220'
const WARM = '#faf7f2'
const INK = '#1e3a8a'
const GREEN = '#22c55e'

const Label: React.FC<{text: string; dark?: boolean}> = ({text, dark = true}) => (
  <div style={{position: 'absolute', left: 40, top: 28, fontSize: 26, fontFamily: 'sans-serif',
    color: dark ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.4)'}}>{text}</div>
)

const CountUpDemo = () => (
  <AbsoluteFill style={{background: DARK, color: '#fff'}}>
    <Label text="CountUp" />
    <SafeArea direction="row" gap={80}>
      <CountUp to={1200000} unit="万" suffix="篇" fontSize={150} duration={70} />
      <CountUp to={50} decimals={1} suffix="%" fontSize={150} color={GREEN} duration={70} />
    </SafeArea>
    <div style={{position: 'absolute', left: 0, right: 0, bottom: 150, display: 'flex', justifyContent: 'center', gap: 90}}>
      <CountUp to={1234567} fontSize={72} duration={70} />
      <CountUp to={3.14} decimals={2} prefix="¥" fontSize={72} duration={70} />
      <CountUp to={260000000} decimals={1} unit="亿" fontSize={72} duration={70} />
    </div>
  </AbsoluteFill>
)

const BAR_DATA = [
  {label: '2020', value: 5.4}, {label: '2021', value: 13.4}, {label: '2022', value: 25.6},
  {label: '2023', value: 31.6}, {label: '2024', value: 40.9}, {label: '2025', value: 50, note: '预估'},
]

const BarDemo = () => (
  <AbsoluteFill style={{background: DARK}}>
    <Label text="BarChart" />
    <SafeArea gap={30}>
      <TextReveal text="中国新能源汽车渗透率 2020–2025" fontSize={64} color="#fff" />
      <BarChart data={BAR_DATA} width={1600} height={700} valueFormat={{decimals: 1, suffix: '%'}}
        color="#2f6b4f" highlightColor={GREEN} highlightIndex={5} labelSize={36} />
    </SafeArea>
  </AbsoluteFill>
)

const LineDemo = () => (
  <AbsoluteFill style={{background: DARK}}>
    <Label text="LineChart" />
    <SafeArea>
      <LineChart data={BAR_DATA} width={1600} height={720} valueFormat={{decimals: 1, suffix: '%'}}
        color="#60a5fa" highlightIndex={5} drawDuration={75} />
    </SafeArea>
  </AbsoluteFill>
)

const TextDemo = () => (
  <AbsoluteFill style={{background: WARM}}>
    <Label text="TextReveal" dark={false} />
    <SafeArea gap={56}>
      <TextReveal text="你的想法，值得被记住" fontSize={130} fontWeight={800} color={INK} />
      <TextReveal text="Capture every idea, instantly" by="word" effect="blur" fontSize={60} color="#334155" delay={20} />
      <TextReveal text={'按行入场的第一行\n第二行用遮罩擦出'} by="line" effect="mask" fontSize={52} color="#475569" delay={35} />
    </SafeArea>
  </AbsoluteFill>
)

const CardDemo = () => (
  <AbsoluteFill style={{background: WARM}}>
    <Label text="StaggerIn + FeatureCard" dark={false} />
    <SafeArea gap={64}>
      <TextReveal text="三大核心功能" fontSize={80} color={INK} />
      <StaggerIn stagger={10} gap={48}>
        <FeatureCard icon="⚡" title="秒速记录" description="打开即写，灵感不再溜走" accent={INK} width={480} minHeight={330} />
        <FeatureCard icon="🔗" title="双向链接" description="笔记之间自动互相引用，知识连成网" accent={INK} width={480} minHeight={330} />
        <FeatureCard index={3} title="离线可用" description="没有网络也能写，联网后自动同步" accent={INK} width={480} minHeight={330} />
      </StaggerIn>
    </SafeArea>
  </AbsoluteFill>
)

const LogoDemo = () => (
  <AbsoluteFill style={{background: WARM, color: INK}}>
    <Label text="LogoReveal（staticFile uploads/logo.svg）" dark={false} />
    <SafeArea gap={70}>
      <LogoReveal src="uploads/logo.svg" text="Inkwell" size={200} />
      <div style={{display: 'flex', gap: 120}}>
        <LogoReveal text="遮罩展开" effect="mask" fontSize={72} delay={15} />
        <LogoReveal src="uploads/logo.svg" effect="wipe" size={120} delay={15} />
        <LogoReveal text="今天就开始写" effect="scale" fontSize={56} delay={25} color="#334155" fontWeight={500} />
      </div>
    </SafeArea>
  </AbsoluteFill>
)

const Slide: React.FC<{bg: string; text: string}> = ({bg, text}) => (
  <AbsoluteFill style={{background: bg, alignItems: 'center', justifyContent: 'center'}}>
    <div style={{fontSize: 120, fontWeight: 800, color: '#fff', fontFamily: 'sans-serif'}}>{text}</div>
  </AbsoluteFill>
)

const TRANSITION_SCENES = [
  {content: <Slide bg="#1e3a8a" text="镜头一" />, durationInFrames: 60},
  {content: <Slide bg="#15803d" text="镜头二 推移" />, durationInFrames: 60, transition: 'slide-left' as const},
  {content: <Slide bg="#b45309" text="镜头三 擦除" />, durationInFrames: 60, transition: 'wipe-right' as const},
  {content: <Slide bg="#7c3aed" text="镜头四 淡入" />, durationInFrames: 60, transition: 'fade' as const},
]
export const TRANSITION_TOTAL = sceneTimeline(TRANSITION_SCENES, 20).total

const GridDemo = () => {
  const g = layoutGuide(1920, 1080)
  return (
    <AbsoluteFill style={{background: DARK, color: '#fff'}}>
      <Label text="SafeArea + CenterGrid（debug 边框）" />
      <SafeArea debug gap={50}>
        <div style={{fontSize: g.type.title, fontWeight: 800, fontFamily: 'sans-serif'}}>安全区内居中网格</div>
        <CenterGrid columns={4}>
          {['用户', '笔记', '链接', '设备'].map((t, i) => (
            <FeatureCard key={t} tone="dark" index={i + 1} title={t} description="等宽四列" accent={GREEN} width="100%" />
          ))}
        </CenterGrid>
      </SafeArea>
    </AbsoluteFill>
  )
}

const SEGMENTS: React.FC[] = [CountUpDemo, BarDemo, LineDemo, TextDemo, CardDemo, LogoDemo]

const KitDemo: React.FC = () => (
  <AbsoluteFill style={{background: '#000'}}>
    {SEGMENTS.map((C, i) => (
      <Sequence key={i} from={i * 120} durationInFrames={120}><C /></Sequence>
    ))}
    <Sequence from={720} durationInFrames={180}>
      <SceneSequence scenes={TRANSITION_SCENES} transitionDuration={20} />
    </Sequence>
    <Sequence from={900} durationInFrames={120}><GridDemo /></Sequence>
  </AbsoluteFill>
)

const Portrait: React.FC = () => {
  const g = layoutGuide(1080, 1920)
  return (
    <AbsoluteFill style={{background: DARK, color: '#fff'}}>
      <SafeArea debug gap={60}>
        <TextReveal text="竖屏 9:16 安全区" fontSize={g.type.hero * 0.8} fontWeight={800} />
        <CountUp to={1200000} unit="万" suffix="篇" fontSize={g.type.hero * 1.2} color={GREEN} duration={60} />
        <StaggerIn direction="column" gap={30} stagger={8}>
          <FeatureCard tone="dark" icon="⚡" title="秒速记录" width={800} accent={GREEN} />
          <FeatureCard tone="dark" icon="🔗" title="双向链接" width={800} accent={GREEN} />
        </StaggerIn>
      </SafeArea>
    </AbsoluteFill>
  )
}

const Root: React.FC = () => (
  <>
    <Composition id="KitDemo" component={KitDemo} durationInFrames={1020} fps={30} width={1920} height={1080} />
    <Composition id="KitDemoPortrait" component={Portrait} durationInFrames={120} fps={30} width={1080} height={1920} />
  </>
)

registerRoot(Root)
