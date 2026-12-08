/**
 * open.ts - 知识库视图打开器
 *
 * 原实现通过 DSH 插件上下文注入 sidebar 控制器。Electron 版改为回调绑定：
 * GlpolyWorkbench 挂载时绑定一个「打开指定知识库视图」的实现（切到 iframe 面板）。
 *
 * 目录选择器改用 Electron 的 openFolderDialog。
 */

import type { KbView } from './desktopTicket'

type OpenTab = (view: KbView) => void

let opener: OpenTab | null = null

/** 绑定知识库视图打开器（由工作台在挂载时调用） */
export function bindOpener(openTab: OpenTab): () => void {
  opener = openTab
  return () => {
    if (opener === openTab) opener = null
  }
}

export type { KbView } from './desktopTicket'

/**
 * 让用户选择一个目录。
 * Electron 侧用系统目录选择对话框。
 */
export async function pickDirectory(): Promise<string | undefined> {
  try {
    const picked = await window.electronAPI.openFolderDialog()
    return picked?.path
  } catch {
    return undefined
  }
}

/** 记录最近打开的知识库视图 */
function rememberRecent(view: KbView): void {
  try {
    const KEY = 'glpoly.recent'
    const cur: Array<{ view: string; at: number }> = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    const next = [{ view, at: Date.now() }, ...cur.filter((x) => x.view !== view)].slice(0, 6)
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // 存储不可用时忽略
  }
}

/**
 * 打开一个知识库视图。
 * @param view - 目标视图 id。
 */
export function openKnowledgeBase(view: KbView = 'memory'): void {
  rememberRecent(view)
  opener?.(view)
}
