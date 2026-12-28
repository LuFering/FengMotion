import { createHighlighterCore } from 'shiki/core'
import { createOnigurumaEngine } from 'shiki/engine/oniguruma'
import light from 'shiki/themes/github-light.mjs'
import dark from 'shiki/themes/github-dark.mjs'

/** 各语种分开加载，首段 JSON 不下载其他语法。别名与 Markdown 代码围栏的写法兼容。 */
const languages = {
  bash: () => import('shiki/langs/bash.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
}
type Language = keyof typeof languages
const aliases: Record<string, Language> = {
  sh: 'bash', shell: 'bash', ts: 'typescript', js: 'javascript', py: 'python', yml: 'yaml', md: 'markdown',
}

export async function createChatHighlighter() {
  const core = await createHighlighterCore({
    engine: createOnigurumaEngine(import('shiki/wasm')),
    themes: [light, dark],
  })
  const loading = new Map<Language, Promise<void>>()
  return async (code: string, requested: string) => {
    const lang = Object.hasOwn(aliases, requested) ? aliases[requested]
      : Object.hasOwn(languages, requested) ? requested as Language : 'text'
    if (lang !== 'text') {
      if (!loading.has(lang)) {
        const pending = core.loadLanguage(languages[lang]()).catch(error => { loading.delete(lang); throw error })
        loading.set(lang, pending)
      }
      await loading.get(lang)
    }
    return core.codeToHast(code, { lang, themes: { light: 'github-light', dark: 'github-dark' } })
  }
}
