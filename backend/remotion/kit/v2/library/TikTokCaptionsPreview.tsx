import React from 'react'
import {TikTokCaptions} from '../TikTokCaptions'
import {captionsFromSentences} from '../captions'
import {PreviewStage} from './PreviewStage'

const captions = captionsFromSentences([
  {text: '每一个字跟随时间高亮', startMs: 200, endMs: 1900},
  {text: '让重点更加清晰', startMs: 2100, endMs: 3700},
])

export const TikTokCaptionsPreview: React.FC = () => <PreviewStage label="逐字字幕 / 示例时间戳">
  <TikTokCaptions captions={captions} position="center" keywords={['重点']} fontSize={64} maxCharsPerPage={12} />
</PreviewStage>
