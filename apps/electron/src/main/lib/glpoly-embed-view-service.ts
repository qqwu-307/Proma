/**
 * glpoly-embed-view-service - 用 WebContentsView 嵌入 GLPOLY 服务端页面
 *
 * 为什么不用 iframe：服务端登录链路是「ticket → 302 → 带 kb_sid cookie」。
 * 在 file:// 顶层页的 iframe 里，cookie 属第三方上下文，SameSite=Lax 的
 * cookie 在跨站 frame 的 302 上不会携带，导致登录态时有时无（DSH 时期已踩过）。
 *
 * 改用 WebContentsView：页面成为独立的顶层 WebContents，cookie 是一方的，
 * 302 顶层导航正常携带。代价是要自己同步原生视图的 bounds。
 *
 * 坐标约定（与 browser-controller 一致）：
 * - renderer 上报 getBoundingClientRect() 的 CSS 像素
 * - 主进程乘以 webContents.getZoomFactor() 换算成 DIP 再 setBounds
 */

import { BrowserWindow, WebContentsView } from 'electron'
import { getMainWindow } from './main-window-store'

/** 只允许嵌入本域页面 */
const ALLOWED_ORIGIN = 'https://api.glpolyai.com.cn'

/** 嵌入视图的全局状态（同一时刻只显示一个面板，故单实例即可） */
interface EmbedState {
  view: WebContentsView
  /** 当前加载的 url，用于判断是否需要重新导航 */
  url: string
  /** 是否已挂到窗口 */
  attached: boolean
  visible: boolean
}

let state: EmbedState | null = null

export interface EmbedBounds {
  x: number
  y: number
  width: number
  height: number
}

function assertAllowed(url: string): URL {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error('嵌入地址非法')
  }
  if (parsed.origin !== ALLOWED_ORIGIN) {
    throw new Error(`只允许嵌入 ${ALLOWED_ORIGIN} 的页面`)
  }
  return parsed
}

/** 把 CSS 像素换算成 DIP（与 browser-controller 的 zoomFactor 处理一致） */
function toDeviceBounds(owner: BrowserWindow, bounds: EmbedBounds): Electron.Rectangle {
  const zoomFactor = owner.webContents.getZoomFactor() || 1
  return {
    x: Math.round(bounds.x * zoomFactor),
    y: Math.round(bounds.y * zoomFactor),
    width: Math.max(1, Math.round(bounds.width * zoomFactor)),
    height: Math.max(1, Math.round(bounds.height * zoomFactor)),
  }
}

/** 创建或复用嵌入视图 */
function ensureView(owner: BrowserWindow): EmbedState {
  if (state) {
    const contents = state.view.webContents
    if (!contents.isDestroyed()) return state
    // WebContents 已销毁：清掉旧状态重建
    state = null
  }

  const view = new WebContentsView({
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  })

  // 页面里的 window.open 一律拦截，避免弹出不可控窗口
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const created: EmbedState = { view, url: '', attached: false, visible: false }
  state = created

  view.webContents.on('destroyed', () => {
    if (state === created) state = null
  })

  // 仅主窗口销毁时一并清理，避免泄漏
  const destroyOnClose = (): void => {
    try {
      if (!view.webContents.isDestroyed()) view.webContents.close()
    } catch {
      // 已销毁
    }
    if (state === created) state = null
  }
  owner.once('closed', destroyOnClose)

  return created
}

/** 从窗口内容区移除原生视图 */
function detach(owner: BrowserWindow): void {
  if (!state || !state.attached) return
  try {
    if (!owner.isDestroyed()) owner.contentView.removeChildView(state.view)
  } catch {
    // owner/View 已销毁
  }
  state.attached = false
  state.visible = false
}

/** 挂到窗口内容区 */
function attach(owner: BrowserWindow): void {
  if (!state || state.attached) return
  try {
    owner.contentView.addChildView(state.view)
    state.attached = true
  } catch {
    state.attached = false
  }
}

/**
 * 显示嵌入页面。
 *
 * @param url 目标页面地址（只允许 api.glpolyai.com.cn）
 * @param bounds 渲染进程上报的 CSS 像素矩形
 */
export function showEmbed(url: string, bounds: EmbedBounds): void {
  assertAllowed(url)
  const owner = getMainWindow()
  if (!owner || owner.isDestroyed()) throw new Error('主窗口未就绪，无法嵌入页面')

  const current = ensureView(owner)

  // url 变化才重新导航，避免面板重排时反复刷新
  if (current.url !== url) {
    current.url = url
    void current.view.webContents.loadURL(url).catch((error: unknown) => {
      console.error('[GLPOLY 嵌入] 页面加载失败:', error)
    })
  }

  current.view.setBounds(toDeviceBounds(owner, bounds))
  attach(owner)
  if (!current.visible) {
    try {
      current.view.setVisible(true)
    } catch {
      // 已销毁
    }
    current.visible = true
  }
}

/** 更新位置（滚动、窗口缩放时调用） */
export function setEmbedBounds(bounds: EmbedBounds): void {
  if (!state || !state.attached) return
  const owner = getMainWindow()
  if (!owner || owner.isDestroyed()) return
  try {
    state.view.setBounds(toDeviceBounds(owner, bounds))
  } catch {
    // 已销毁
  }
}

/** 隐藏（切到其他面板时调用），保留页面状态以便切回 */
export function hideEmbed(): void {
  const owner = getMainWindow()
  if (!state) return
  if (owner && !owner.isDestroyed()) detach(owner)
  try {
    if (!state.view.webContents.isDestroyed()) state.view.setVisible(false)
  } catch {
    // 已销毁
  }
  if (state) state.visible = false
}

/** 彻底销毁（页面切换为不同业务页时释放内存） */
export function destroyEmbed(): void {
  const owner = getMainWindow()
  if (!state) return
  if (owner && !owner.isDestroyed()) detach(owner)
  try {
    if (!state.view.webContents.isDestroyed()) state.view.webContents.close()
  } catch {
    // 已销毁
  }
  state = null
}

/** 当前是否有可见的嵌入视图（供调试/状态查询） */
export function getEmbedState(): { url: string; visible: boolean } | null {
  if (!state) return null
  return { url: state.url, visible: state.visible }
}
