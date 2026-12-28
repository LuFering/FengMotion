import { Server, RequestError } from 'proxy-chain'

export type NetworkSession = Pick<Electron.Session, 'setProxy' | 'resolveProxy'>

export function proxyAddress(value: unknown): string {
  if (typeof value !== 'string' || !/^https?:\/\/|^socks5:\/\//i.test(value)) throw new Error('代理地址无效')
  const url = new URL(value)
  if (!url.hostname || url.username || url.password || url.search || url.hash || (url.pathname && url.pathname !== '/')
      || url.port === '0') throw new Error('代理地址不支持凭据和路径')
  return url.protocol + '//' + url.host + (url.protocol === 'socks5:' && !url.port ? ':1080' : '')
}

export function systemRoute(result: string) {
  const route = result.split(';')[0].trim()
  if (route === 'DIRECT') return undefined
  const [type, address] = route.split(/\s+/)
  const scheme = ({ PROXY: 'http', HTTPS: 'https', SOCKS: 'socks4', SOCKS4: 'socks4', SOCKS5: 'socks5h' } as Record<string,string>)[type]
  if (!scheme || !address) throw new Error('不支持的系统代理')
  return scheme + '://' + address
}

// JDK HttpClient 只接受 HTTP 代理。按目标域名复用 Chromium 的路由，限制为应用的 HTTPS 服务。
export async function configureNetwork(session: NetworkSession, mode: string, address: string, managed: boolean) {
  const custom = mode === 'custom' ? proxyAddress(address) : ''
  if (custom) await session.setProxy({ mode: 'fixed_servers', proxyRules: custom, proxyBypassRules: 'localhost;127.0.0.1;[::1]' })
  else await session.setProxy({ mode: mode === 'direct' ? 'direct' : 'system' })
  if (!managed || mode === 'direct') return null
  const allowed = new Set(['api.github.com', 'codeload.github.com', 'github.com', 'dashscope.aliyuncs.com'])
  if (process.env.FENGMOTION_EMBEDDING_ENDPOINT) {
    try { allowed.add(new URL(process.env.FENGMOTION_EMBEDDING_ENDPOINT).hostname) } catch { /* 后端负责报告地址无效 */ }
  }
  const server = new Server({
    host: '127.0.0.1', port: 0,
    prepareRequestFunction: async ({ hostname, port, isHttp }) => {
      if (isHttp || port !== 443 || !(allowed.has(hostname) || hostname.endsWith('.githubusercontent.com'))) {
        throw new RequestError('Destination unavailable', 403)
      }
      const upstreamProxyUrl = custom ? custom.replace(/^socks5:/, 'socks5h:')
        : systemRoute(await session.resolveProxy('https://' + hostname + '/'))
      return { upstreamProxyUrl }
    },
  })
  await server.listen()
  return server
}
