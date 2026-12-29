export const HERO_CYCLES = [
  { l1: '从一句话，', l2a: '到一条', kw: '片子', accent: '#3B8CF8', reel: './media/home/reel-1.mp4', durationSec: 9 },
  { l1: '从一个念头，', l2a: '到一场', kw: '好戏', accent: '#39B7A8', reel: './media/home/reel-2.mp4', durationSec: 15 },
  { l1: '从一段故事，', l2a: '到一部', kw: '作品', accent: '#E08A3C', reel: './media/home/reel-3.mp4', durationSec: 6 },
]

export type HeroCopy = Pick<typeof HERO_CYCLES[number], 'l1' | 'l2a' | 'kw'>

const STEP = 104
const CHARACTER = 300
const READ = 3000

function beat(start: number, duration: number) {
  return { start, duration, end: start + duration }
}

/** 毫秒。后一个动作接住前一个动作的减速段，阅读时间从副标题完全落定算起。 */
export function heroTimeline(copy: HeroCopy) {
  const characters = (text: string, start: number) =>
    [...text].map((char, i) => ({ char, ...beat(start + i * STEP, CHARACTER) }))
  const first = characters(copy.l1, 0)
  const curve = beat(first.at(-1)!.end - 40, 600)
  const secondStart = curve.start + curve.duration * .8
  const second = characters(copy.l2a, secondStart)
  const keyword = characters(copy.kw, secondStart + second.length * STEP)
  const under = beat(keyword.at(-1)!.end - 48, 400)
  const seal = beat(under.end - 36, 380)
  const lead = beat(seal.start + 110, 480)
  return { first, curve, second, keyword, under, seal, lead, textMs: lead.end + READ }
}
