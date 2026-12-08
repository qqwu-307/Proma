/**
 * GlpolyEmbedView - 用原生 WebContentsView 嵌入服务端页面
 *
 * 替代 iframe：服务端登录靠「ticket → 302 → kb_sid cookie」，
 * iframe 里 cookie 属第三方上下文，SameSite=Lax 在跨站 frame 的 302 上不携带，
 * 导致登录态时有时无。用 WebContentsView 让页面成为顶层 WebContents，cookie 是一方的。
 *
 * 实现要点：
 * - 渲染进程只留一个透明占位 div，真实像素由原生视图盖在上面
 * - 用 ResizeObserver + 滚动监听把 getBoundingClientRect() 上报主进程
 * - 卸载时隐藏视图，避免盖住其他面板
 */

import * as React from 'react'

interface GlpolyEmbedViewProps {
  /** 目标页面地址（只允许 api.glpolyai.com.cn） */
  url: string
  /** 挂载期间是否可见 */
  visible?: boolean
  /** 额外 className */
  className?: string
  /** 加载提示文案 */
  loadingLabel?: string
}

/** 上报间隔下限，避免滚动时高频 IPC */
const REPORT_INTERVAL_MS = 50

function rectOf(el: HTMLElement): { x: number; y: number; width: number; height: number } {
  const rect = el.getBoundingClientRect()
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  }
}

export function GlpolyEmbedView({
  url,
  visible = true,
  className,
  loadingLabel = '正在连接页面…',
}: GlpolyEmbedViewProps): React.ReactElement {
  const hostRef = React.useRef<HTMLDivElement | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const lastReportRef = React.useRef<number>(0)
  const lastRectRef = React.useRef<string>('')

  // 上报位置：位置未变就跳过，降低 IPC 频率
  const report = React.useCallback((force = false): void => {
    const el = hostRef.current
    if (!el) return
    const now = Date.now()
    if (!force && now - lastReportRef.current < REPORT_INTERVAL_MS) return
    lastReportRef.current = now

    const rect = rectOf(el)
    const key = `${rect.x},${rect.y},${rect.width},${rect.height}`
    if (key === lastRectRef.current && !force) return
    lastRectRef.current = key

    // 宽度或高度为 0 时说明容器不可见，直接隐藏原生视图
    if (rect.width <= 0 || rect.height <= 0) {
      void window.electronAPI.hideGlpolyEmbed()
      return
    }

    void window.electronAPI.setGlpolyEmbedBounds(rect)
  }, [])

  // 首次显示 + url 变化
  React.useEffect(() => {
    const el = hostRef.current
    if (!el || !visible) return undefined

    let cancelled = false
    const rect = rectOf(el)
    if (rect.width <= 0 || rect.height <= 0) {
      // 布局尚未完成，等下一帧
      const raf = requestAnimationFrame(() => {
        if (cancelled) return
        const next = rectOf(el)
        window.electronAPI
          .showGlpolyEmbed(url, next)
          .catch((err: unknown) => {
            if (!cancelled) setError(err instanceof Error ? err.message : '嵌入页面失败')
          })
      })
      return () => {
        cancelled = true
        cancelAnimationFrame(raf)
      }
    }

    window.electronAPI
      .showGlpolyEmbed(url, rect)
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : '嵌入页面失败')
      })

    return () => {
      cancelled = true
    }
  }, [url, visible])

  // 尺寸与位置跟随
  React.useEffect(() => {
    const el = hostRef.current
    if (!el || !visible) return undefined

    const observer = new ResizeObserver(() => report())
    observer.observe(el)

    // 父容器滚动 / 窗口缩放 / 侧栏折叠都会改变位置，用捕获阶段监听全局事件
    const onScroll = (): void => report()
    const onResize = (): void => report(true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)

    const interval = window.setInterval(() => report(), 500)

    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
      window.clearInterval(interval)
    }
  }, [report, visible])

  // 卸载或隐藏时收起原生视图
  React.useEffect(() => {
    if (visible) return undefined
    void window.electronAPI.hideGlpolyEmbed()
    return undefined
  }, [visible])

  React.useEffect(() => {
    return () => {
      // 组件卸载：隐藏原生视图，避免盖住后续面板
      void window.electronAPI.hideGlpolyEmbed()
    }
  }, [])

  return (
    <div className={className} style={{ position: 'relative', display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {/* 占位层：真实内容由原生 WebContentsView 覆盖在此矩形上 */}
      <div
        ref={hostRef}
        style={{ flex: 1, width: '100%', minHeight: 0, background: '#fff' }}
        aria-label="嵌入式服务端页面"
      />
      {error && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'column',
            gap: 8,
            background: '#fff',
            fontSize: 12,
            color: '#b91c1c',
          }}
        >
          <span>页面嵌入失败：{error}</span>
        </div>
      )}
      {!error && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 12,
            color: '#a3a3a3',
            pointerEvents: 'none',
          }}
        >
          {loadingLabel}
        </div>
      )}
    </div>
  )
}
