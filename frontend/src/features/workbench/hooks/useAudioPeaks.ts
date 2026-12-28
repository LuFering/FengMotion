import { useEffect, useState } from 'react'

import { decodeAudioPeaks, emptyAudio, type AudioPeaksResult } from '../../../../live-preview/harness/audioPeaks'
export type { AudioPeaksResult }

const peaksCache = new Map<string, Promise<AudioPeaksResult>>()

export function useAudioPeaks(src: string | undefined, enabled: boolean): AudioPeaksResult {
  const [result, setResult] = useState<{ src: string; data: AudioPeaksResult }>()
  useEffect(() => {
    if (!enabled || !src) return
    let alive = true
    let pending = peaksCache.get(src)
    if (!pending) {
      pending = decodeAudioPeaks(src)
      if (peaksCache.size >= 8) peaksCache.delete(peaksCache.keys().next().value!)
      peaksCache.set(src, pending)
    }
    void pending.then(data => {
      if (data.status !== 'ready' && peaksCache.get(src) === pending) peaksCache.delete(src)
      if (alive) setResult({ src, data })
    })
    return () => { alive = false }
  }, [src, enabled])
  return enabled && result && result.src === src ? result.data : emptyAudio
}
