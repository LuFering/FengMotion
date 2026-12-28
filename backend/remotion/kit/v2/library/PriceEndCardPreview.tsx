import React from 'react'
import {PriceEndCard} from '../Product'
import {PreviewStage, previewAccent, sampleProduct} from './PreviewStage'

export const PriceEndCardPreview: React.FC = () => <PreviewStage label="价格收尾卡 / 示例价格">
  <PriceEndCard name="示例产品" price="¥399" originalPrice="¥499" priceLabel="示例价" product={sampleProduct} cta="了解更多" accent={previewAccent} />
</PreviewStage>
