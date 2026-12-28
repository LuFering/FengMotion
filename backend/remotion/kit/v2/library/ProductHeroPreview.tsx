import React from 'react'
import {ProductHero} from '../Product'
import {PreviewStage, sampleProduct} from './PreviewStage'

export const ProductHeroPreview: React.FC = () => <PreviewStage label="产品主图 / 几何样品">
  <ProductHero src={sampleProduct} x={0.5} y={0.51} maxWidth={0.5} maxHeight={0.7} enter="scale" float={8} rotate={2} />
</PreviewStage>
