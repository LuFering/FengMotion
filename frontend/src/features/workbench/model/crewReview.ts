import type { AudioPeaksResult } from '../hooks/useAudioPeaks'
import type { ReviewCue } from './reviewCues'
import type { ProjectBotTask } from '@/features/bots/model/projectTasks'

export function crewReviewCues(task: ProjectBotTask): ReviewCue[] {
  return (task.pins ?? []).map((pin, index) => ({
    time: pin.time, end: pin.end, round: 0, messageId: 'crew:' + task.taskId + ':' + index,
    reviewPin: { taskId: task.taskId, index, botId: task.botId },
    text: [pin.label, pin.track, task.botName ?? '审片'].filter(Boolean).join(' · '),
  }))
}

/** 在已解码混音中标记需试听的区间。旧预览只提供归一化波形时沿用相对低音量提示。 */
export function quietSpans(audio: AudioPeaksResult): ReviewCue[] {
  const { levels, duration } = audio
  if (!Number.isFinite(duration) || duration <= 0) return []
  const spans: ReviewCue[] = []
  function collect(values: Float32Array, step: number, min: number, matches: (v: number) => boolean, text: string) {
    let start = 0
    for (let i = 0; i <= values.length; i++) {
      if (i < values.length && matches(values[i])) continue
      const time = start * step
      const end = Math.min(duration, i * step)
      if (end - time >= min - 1e-8) spans.push({
        time, end, round: 0, messageId: 'crew:audio:' + start, text,
      })
      start = i + 1
    }
  }
  if (levels) {
    collect(levels.rms, 0.1, 3, v => v < 0.005, '成片混音持续偏低，建议试听')
    collect(levels.nearFullScale, 0.1, 0.2, v => v >= 0.1, '成片混音持续接近满幅，建议试听')
  } else if (audio.status === 'ready' && audio.rms?.length) {
    collect(audio.rms, duration / audio.rms.length, 3, v => v < 0.005, '成片混音持续偏低，建议试听')
  }
  return spans.sort((a, b) => a.time - b.time).slice(0, 8)
}
