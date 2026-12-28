import React from 'react'
import {useVideoConfig} from 'remotion'
import {Shockwave} from '../Neon'
import {PreviewStage, previewAccent} from './PreviewStage'

export const ShockwavePreview: React.FC = () => {
  const {fps} = useVideoConfig()
  return <PreviewStage label="扩散冲击波 / 示例触发点">
    {[200, 1500, 2800].map((atMs) => <Shockwave key={atMs} atMs={atMs} color={previewAccent} rings={2} radius={470} duration={Math.round(fps * 0.8)} />)}
  </PreviewStage>
}
