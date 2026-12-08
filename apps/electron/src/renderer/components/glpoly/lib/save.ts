/**
 * save.ts - 把二进制交给 Electron 保存
 *
 * 原实现在 DSH 里用 window.dshDesktop.fileActions.save；Electron 里没有这个对象，
 * 也没法从渲染进程直接弹系统保存框（沙箱内）。这里改为：
 * - 优先用 a[download]（Chromium 在 Electron 中会触发 download 事件）
 * - 主进程侧通过 will-download 接管并弹保存框（见 glpoly-download-service）
 *
 * 保留同名函数签名，面板代码不需要改。
 */

/**
 * 触发一次文件保存。
 *
 * @param blob - 文件内容。
 * @param name - 建议文件名（含扩展名）。
 * @returns 是否成功发起保存（用户取消时由主进程侧处理）。
 */
export async function saveBlob(blob: Blob, name: string): Promise<boolean> {
  const url = URL.createObjectURL(blob)
  try {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    return true
  } catch {
    return false
  } finally {
    // 给下载留出启动时间再回收 URL
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
}
