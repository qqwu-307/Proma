/**
 * glpoly-embed-service - 允许 GLPOLY 业务页在应用内被嵌入
 *
 * 服务端给 /kb/ 下发了 `content-security-policy: frame-ancestors 'self' dsh-app:`，
 * 只允许同源和 DSH 自定义协议。Electron 的 renderer 是 file:// 或
 * http://127.0.0.1:5173，不在白名单内，iframe 会被直接拒绝。
 *
 * 这里在**本应用 session 内**移除该页面的 frame-ancestors 指令（只对
 * api.glpolyai.com.cn 生效），使业务页可以内嵌显示。
 *
 * 边界：
 * - 只改响应头，不改服务端配置，也不影响其他域
 * - 只处理 CSP 里的 frame-ancestors，其余安全指令保持原样
 * - 不触碰 X-Frame-Options（若服务端后续加上，需要另行评估，不做静默绕过）
 */

import { session } from 'electron'

/** 需要允许内嵌的域名 */
const EMBED_HOST = 'https://api.glpolyai.com.cn'

/** 从 CSP 字符串中移除 frame-ancestors 指令 */
export function stripFrameAncestors(csp: string): string {
  return csp
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '' && !/^frame-ancestors\b/i.test(part))
    .join('; ')
}

/**
 * 安装响应头改写。必须在窗口创建前调用（在 bootstrap 早期）。
 */
export function installGlpolyEmbedHeaders(): void {
  const targetSession = session.defaultSession

  targetSession.webRequest.onHeadersReceived(
    { urls: [`${EMBED_HOST}/*`] },
    (details, callback) => {
      const headers = details.responseHeaders
      if (!headers) {
        callback({ responseHeaders: headers })
        return
      }

      // 找出 CSP 头（大小写不敏感）
      const cspKey = Object.keys(headers).find((key) => key.toLowerCase() === 'content-security-policy')
      if (!cspKey) {
        callback({ responseHeaders: headers })
        return
      }

      const values = headers[cspKey]
      if (!Array.isArray(values)) {
        callback({ responseHeaders: headers })
        return
      }

      const hadFrameAncestors = values.some((value) => /frame-ancestors\b/i.test(value))
      if (!hadFrameAncestors) {
        callback({ responseHeaders: headers })
        return
      }

      headers[cspKey] = values.map(stripFrameAncestors).filter((value) => value !== '')
      callback({ responseHeaders: headers })
    },
  )

  console.log('[GLPOLY] 已允许业务页在应用内嵌入（仅移除 frame-ancestors）')
}
