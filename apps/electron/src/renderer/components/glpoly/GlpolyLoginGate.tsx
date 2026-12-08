/**
 * GlpolyLoginGate - 业务工作台登录门
 *
 * GLPOLY 的员工身份靠企微扫码换取 JWT；扫码走服务端页面，
 * 这里只负责：
 * - 判断当前是否已登录（localStorage 里有未过期令牌）
 * - 未登录时给出进入扫码页的入口与令牌粘贴兜底
 * - 登录后通知外层刷新
 *
 * 不在这里实现扫码协议本身，避免和服务端的登录流程产生第二套逻辑。
 */

import * as React from 'react'
import { AlertCircle, KeyRound, Loader2, LogIn } from 'lucide-react'
import { API_ORIGIN, onAuthChange, readToken, signIn, tokenRemaining } from './lib/auth'

interface GlpolyLoginGateProps {
  onSignedIn: () => void
}

/** 服务端扫码登录页（与企微入口同源） */
const LOGIN_URL = `${API_ORIGIN}/kb/`

export function GlpolyLoginGate({ onSignedIn }: GlpolyLoginGateProps): React.ReactElement {
  const [tokenInput, setTokenInput] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  // 其他标签页或主进程完成登录后，这里也要跟着放行
  React.useEffect(() => {
    return onAuthChange(() => {
      if (readToken() !== '') onSignedIn()
    })
  }, [onSignedIn])

  const handleOpenLogin = (): void => {
    window.electronAPI.openExternal(LOGIN_URL).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : '打开登录页失败')
    })
  }

  const handlePasteToken = async (): Promise<void> => {
    const token = tokenInput.trim()
    if (!token) {
      setError('请先粘贴员工令牌')
      return
    }
    if (tokenRemaining(token) <= 60_000) {
      setError('该令牌无效或已过期，请重新获取')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await signIn(token)
      setTokenInput('')
      onSignedIn()
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-6">
      <div className="w-full max-w-md space-y-4 rounded-xl border border-border/60 bg-content-area p-5">
        <div className="flex items-center gap-2">
          <LogIn size={16} className="text-primary" />
          <h2 className="text-sm font-semibold">登录 GLPOLY 业务工作台</h2>
        </div>

        <p className="text-xs leading-relaxed text-muted-foreground">
          业务面板的数据与权限都在服务端，需要先用企业微信扫码登录。登录后本机保存令牌，下次打开自动进入。
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOpenLogin}
            className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            <LogIn size={13} />
            打开企微扫码登录
          </button>
        </div>

        <div className="space-y-2 border-t border-border/50 pt-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground/80">
            <KeyRound size={12} className="text-muted-foreground" />
            已有令牌？直接粘贴
          </div>
          <textarea
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            placeholder="粘贴员工令牌（形如 eyJhbGciOi...）"
            rows={3}
            spellCheck={false}
            className="w-full resize-none rounded-md border border-border/60 bg-background px-2.5 py-2 font-mono text-[11px] text-foreground placeholder:text-muted-foreground/50 focus:border-primary/40 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void handlePasteToken()}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-md bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground transition-colors hover:bg-secondary/80 disabled:opacity-50"
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <LogIn size={13} />}
            {busy ? '验证中...' : '用该令牌登录'}
          </button>
        </div>

        {error && (
          <div className="flex items-start gap-1.5 rounded-md bg-destructive/5 px-2.5 py-2 text-[11px] text-destructive">
            <AlertCircle size={12} className="mt-px shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </div>
    </div>
  )
}
