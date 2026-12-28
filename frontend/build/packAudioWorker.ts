import { deflateRawSync } from 'node:zlib'
import { isCallExpression, isIdentifier, isNoSubstitutionTemplateLiteral, createSourceFile, ScriptTarget } from 'typescript'
import type { Plugin } from 'vite'

/**
 * Mediabunny 的 AAC 工厂把完整 Worker（含 WASM）放在一个带转义的模板字符串中。
 * 只压缩这个常量，首次导出时在本机恢复原文，再交还上游 inlineWorker 创建 Blob。
 * 这样 Electron file:// 下不依赖 fetch、CDN 或独立的 Worker 地址。
 */
export function packAudioWorker(): Plugin {
  return {
    name: 'fengmotion-pack-aac-worker', apply: 'build', enforce: 'pre',
    transform(code, id) {
      if (!id.replaceAll('\\', '/').endsWith('/@mediabunny/aac-encoder/dist/bundles/mediabunny-aac-encoder.mjs')) return
      const source = createSourceFile(id, code, ScriptTarget.ESNext)
      const args: { start: number; end: number; text: string }[] = []
      const visit = (node: import('typescript').Node) => {
        if (isCallExpression(node) && isIdentifier(node.expression) && node.expression.text === 'inlineWorker' &&
            node.arguments.length === 1 && isNoSubstitutionTemplateLiteral(node.arguments[0])) {
          const input = node.arguments[0]
          args.push({ start: input.getStart(source), end: input.end, text: input.text })
        }
        node.forEachChild(visit)
      }
      visit(source)
      if (args.length !== 1) throw new Error('AAC 编码器的 Worker 入口已变化，请复核打包和编码回归')
      const { start, end, text } = args[0]
      const packed = deflateRawSync(text, { level: 9 }).toString('base64')
      const decode = 'fmStr(fmInflate(fmBytes(atob(' + JSON.stringify(packed) + '),true)))'
      return {
        code: 'import {inflateSync as fmInflate, strToU8 as fmBytes, strFromU8 as fmStr} from "fflate";\n'
          + code.slice(0, start) + decode + code.slice(end),
        map: null,
      }
    },
  }
}
