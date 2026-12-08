import { API_ORIGIN, API_ROOT, readToken } from './auth'

export type KbView = 'memory' | 'meeting' | 'mail' | 'docs' | 'libs' | 'status' | 'customer' | 'pack-admin'
export type DesktopView = KbView | 'analysis'

/** Mint one navigation URL for the current identity and a single page load. */
export async function desktopTicket(view: DesktopView, signal?: AbortSignal): Promise<string> {
  const token = readToken()
  if (token === '') throw new Error('请先登录 GLPOLY 工作台')
  const response = await fetch(`${API_ROOT}/auth/desktop-ticket`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ to: `/kb/${view}` }),
    signal: signal ?? null,
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(`页面登录失败（HTTP ${response.status}）`)
  const body = await response.json() as { url?: unknown }
  signal?.throwIfAborted()
  if (token !== readToken()) throw new Error('登录状态已变更，请重试')
  if (typeof body.url !== 'string') throw new Error('页面登录服务返回异常')

  const url = new URL(body.url, API_ORIGIN)
  const ticket = url.searchParams.get('ticket')
  if (url.origin !== API_ORIGIN || url.pathname !== '/kb/desk-login' || url.hash !== ''
    || url.username !== '' || url.password !== '' || url.searchParams.size !== 1
    || ticket === null || !/^[A-Za-z0-9_-]+$/.test(ticket)) {
    throw new Error('页面登录服务返回异常')
  }
  return url.href
}
