/**
 * useDesktopTicketUrl - 换取服务端页面的一次性登录地址
 *
 * 服务端登录链路：POST /auth/desktop-ticket（带员工 JWT）→ 返回
 * /kb/desk-login?ticket=<one-time>，该地址 302 到目标页面并种下 kb_sid cookie。
 *
 * 注意：ticket 是一次性的，每次重新加载都要重新申请，不能缓存复用。
 */

import { useEffect, useState } from 'react'
import { desktopTicket, type DesktopView } from './desktopTicket'
import { readToken } from './auth'

interface TicketState {
  url: string | null
  error: string | null
  loading: boolean
}

export function useDesktopTicketUrl(view: DesktopView, enabled = true): TicketState {
  const [state, setState] = useState<TicketState>({ url: null, error: null, loading: true })

  useEffect(() => {
    if (!enabled) {
      setState({ url: null, error: null, loading: false })
      return undefined
    }
    // 未登录时不发请求，避免必然的 401
    if (readToken() === '') {
      setState({ url: null, error: '请先登录 GLPOLY 工作台', loading: false })
      return undefined
    }

    const controller = new AbortController()
    let cancelled = false
    setState({ url: null, error: null, loading: true })

    desktopTicket(view, controller.signal)
      .then((url) => {
        if (!cancelled) setState({ url, error: null, loading: false })
      })
      .catch((error: unknown) => {
        if (cancelled) return
        // 主动取消不算错误
        if (error instanceof DOMException && error.name === 'AbortError') return
        setState({ url: null, error: error instanceof Error ? error.message : '页面登录失败', loading: false })
      })

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [view, enabled])

  return state
}
