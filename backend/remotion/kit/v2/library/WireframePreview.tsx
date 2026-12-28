import React from 'react'
import {Wireframe} from '../Neon'
import {PreviewStage, previewAccent} from './PreviewStage'

export const WireframePreview: React.FC = () => <PreviewStage label="霓虹线框 / 参数旋转">
  <Wireframe shape="icosahedron" color={previewAccent} speed={0.15} size={190} strokeWidth={3} />
</PreviewStage>
