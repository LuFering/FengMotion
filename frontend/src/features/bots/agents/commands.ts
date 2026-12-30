import { VIEW_META } from '@/shared/navigation/views'
import { domains, DOMAINS, policies, THEME, type Command, type EnvironmentCommand, type Page, type Policy, type Scope, type Theme } from './catalog'

export const pages: Page[] = ['home', 'conversation', 'production', 'assets', 'reference', 'methods', 'knowledge', 'environments', 'render', 'bots']
const aliases: Partial<Record<Page, string[]>> = {
  conversation: ['项目列表', '项目'], production: ['工作台'], assets: ['素材', '素材库'],
  reference: ['参考片', '参考库'], bots: ['bot 空间', 'bot空间', '专员管理'], render: ['交付'],
}
const themes: Record<Theme, string[]> = { light: ['浅色', '明亮'], dark: ['深色', '暗色'], tactile: ['纸感', '触感'] }
const clean = (text: string) => text.trim().replace(/^[：:\s「“]+|[」”]+$/g, '').trim()

export function parseEnvironment(raw: string, projectId?: string): EnvironmentCommand | string | undefined {
  const text = raw.trim().replace(/^(?:[@＠]?析境[，,：:\s]*)?(?:请|麻烦)?(?:帮我)?\s*/, '').replace(/[。！]$/, '')
  const attach = text.match(/^(?:把|将)?(.{0,120}?)环境(?:源)?\s*挂(?:载)?(?:到|进)(?:这个|当前|本)?项目(?:里|中)?$/)
    ?? text.match(/^(?:挂载|接入)\s*(.*?)环境(?:源)?$/)
  const refresh = text.match(/^(?:刷新|同步|更新)(?:一下)?\s*(.*?)环境(?:源)?(?:[，,\s]*(?:看看|看下|查看|并|了解|对比).*)?$/)
  const capture = text.match(/^(?:让析境)?(?:补拍|抓拍|补采)\s*(.*?)(?:环境)?(?:的新界面|新界面|界面|页面|环境)$/)
  const match = attach ?? refresh ?? capture
  if (!match) return
  if (!projectId) return '请先选择要委派析境的项目。'
  const query = clean(match[1].replace(/^(?:这个|当前|本)$/, ''))
  if (/[\\/]/.test(query)) return '只能使用已授权的来源名称，请先到资源库登记目录。'
  return { kind: attach ? 'environment.attach' : refresh ? 'environment.refresh' : 'environment.capture', query, projectId }
}

export function parseCommand(raw: string, scope: Scope): Command | string {
  const input = raw.trim().replace(/^(?:请|麻烦)?(?:帮我)?\s*/, '')
  // Only strip terminal punctuation on commands, never from the director's brief.
  const compose = input.match(/^(预填(?:创作)?|交给导演|发起创作|开始制作|制作视频)\s*[：:]?\s*(.*)$/s)
  if (compose) {
    if (!scope.projectId) return '请先打开一个项目，再把要求交给工作台。'
    if (!compose[2]) return '请填写创作要求。'
    return { kind: /^(预填|交给导演)/.test(compose[1]) ? 'draft' : 'start', projectId: scope.projectId, text: compose[2] }
  }
  const environment = parseEnvironment(raw, scope.projectId)
  if (environment) return environment
  const text = input.replace(/[。！]$/, '')
  const target = text.replace(/^(?:跳转到|切换到|切到|换到|打开|进入|前往|去|查看|回到|到)\s*/i, '').toLowerCase()
  if (/^(?:bot\s*(?:设置|与权限|权限)|全局\s*bot\s*(?:设置|权限)|专员设置)$/.test(target)) return { kind: 'botSettings', domain: 'global' }
  if (/^(?:设置|偏好设置)$/.test(target)) return { kind: 'settings', updates: false }
  if (/^(?:检查更新|检查软件更新|软件更新|更新设置|关于)$/.test(target)) return { kind: 'settings', updates: true }
  const tone = target.replace(/^(?:(?:把|将)?主题\s*)?(?:切换|换|改|设置?)?\s*(?:主题\s*)?(?:成|为|至|到)?\s*/, '').replace(/(?:主题|模式)$/, '').trim()
  for (const key of Object.keys(THEME) as Theme[]) {
    if ([key, ...themes[key]].includes(tone)) return { kind: 'theme', theme: key }
  }
  const view = pages.find(id => [VIEW_META[id].title.toLowerCase(), ...aliases[id] ?? []].includes(target))
  if (view) return { kind: 'navigate', view }
  const create = text.match(/^(?:新建|创建)(?:一个)?(?:视频)?(?:项目|创作)(.*)$/)
  if (create) {
    const name = clean(create[1])
    return name && name.length <= 80 ? { kind: 'create', name } : '请写下项目名，例如「新建项目 雨中的上海」（最多 80 字）。'
  }
  const lookup = (name: string) => {
    const match = scope.projects.filter(p => p.name === name || p.id === name)
    if (match.length === 1) return match[0].id
  }
  const open = text.match(/^(?:打开|切换到|切换|进入)项目(.+)$/)
  if (open) {
    const id = lookup(clean(open[1]))
    return id ? { kind: 'open', projectId: id } : '没有找到唯一匹配的项目，请用项目菜单选择。'
  }
  for (const domain of domains) {
    const { name } = DOMAINS[domain]
    if (target === name + '设置' || target === name + '专员设置') return { kind: 'botSettings', domain }
    if ([name + '状态', name + '权限', name + '的权限'].includes(target)) return { kind: 'inspect', domain }
    if (target === name || target === name + '专员') return { kind: 'visit', domain }
    const assign = text.match(new RegExp('^(指派|移除)\\s*' + name + '(?:专员)?(?:\\s*(?:到|给)\\s*(?:项目)?(.*))?$'))
    if (assign) {
      const id = assign[2] ? lookup(clean(assign[2])) : scope.projectId
      return id ? { kind: 'assign', projectId: id, domain, assigned: assign[1] === '指派' } : '请指定一个项目，例如「指派轨道编排到项目 春日」。'
    }
    for (const key of Object.keys(policies) as Policy[]) {
      if ([policies[key] + name, name + policies[key], name + '改为' + policies[key], name + '开' + policies[key]].includes(text.replaceAll(' ', ''))) {
        return { kind: 'policy', domain, policy: key }
      }
    }
  }
  return '我能执行应用内指令。试试「打开素材库」「新建项目 春日」「预填 片头用慢推」或「指派轨道编排」。'
}
