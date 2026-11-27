import React from 'react'
import {useVideoConfig} from 'remotion'
import {KeywordCard} from '../Talking'
import {PreviewStage} from './PreviewStage'

export const KeywordCardPreview: React.FC = () => {
  const {fps} = useVideoConfig()
  return <PreviewStage label="关键词卡 / 逐字弹入">
    <KeywordCard text="说清重点" sub="用关键词强调内容" y={0.48} fontSize={90} hold={Math.round(fps * 3.5)} />
  </PreviewStage>
}
