/**
 * ComputerUseSettings - Computer Use（Cua Driver）设置页
 *
 * 这是给使用者看的「安装与状态」入口：
 * - 展示当前 Driver 安装状态（版本、路径、daemon 运行情况）
 * - 未安装时给出可复制的安装指令，使用者可直接贴进 Agent 会话让 Agent 安装
 * - 已安装时说明能力边界与用法示例
 *
 * 本页只做探测与引导，不在渲染进程执行安装或操作桌面。
 */

import * as React from 'react'
import {
  RefreshCw,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Monitor,
  Copy,
  Check,
  ClipboardCheck,
  ExternalLink,
  Wrench,
  ListChecks,
} from 'lucide-react'
import { detectIsWindows, detectIsMac } from '@/lib/platform'
import { cn } from '@/lib/utils'
import type { CuaDriverStatus } from '@/types/settings'
import { SettingsSection, SettingsCard, SettingsRow } from './primitives'
import { Badge } from '@/components/ui/badge'

/** 平台标签 */
function platformLabel(): string {
  if (detectIsWindows()) return 'Windows'
  if (detectIsMac()) return 'macOS'
  return 'Linux'
}

/** 给使用者的安装指令（可复制到 Agent 会话） */
const INSTALL_PROMPT = `请帮我在这台电脑上配置 Proma 的 Computer Use（Cua Driver）。

要求：
1. 先核实系统平台与架构，并检查是否已安装 Cua Driver。已有可用版本时不要重装、不升级、不要停止已运行的共享服务。
2. 仅确认未安装时，从 https://cdn.proma.cool/cua-driver/latest.yml 读取并锁定当前版本，下载与本机平台架构匹配的资产，校验文件大小与 SHA-256，验证发布者签名后再安装。
3. 安装到当前用户目录，保留全部组件；不要修改系统 PATH、不要改 ExecutionPolicy、不要自动注册开机启动。
4. 安装完成后运行 status、doctor、list_apps 验证，并把警告如实告诉我。
5. 最后在 ${'`'}~/.proma/computer-use.md${'`'} 保存配置记录，其中包含一行 ${'`'}driver_path: <可执行文件绝对路径>${'`'}。

注意：不要保存任何密钥、进程 ID、窗口 ID 或可过期凭据。`

/** 复制按钮 */
function CopyButton({ text, label = '复制' }: { text: string; label?: string }): React.ReactElement {
  const [copied, setCopied] = React.useState(false)

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch (error) {
      console.error('[Computer Use] 复制失败:', error)
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className="inline-flex items-center gap-1.5 rounded-md bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors"
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? '已复制' : label}
    </button>
  )
}

/** 状态徽章 */
function StatusBadge({ installed, daemonRunning }: { installed: boolean; daemonRunning: boolean }): React.ReactElement {
  if (!installed) {
    return (
      <Badge variant="secondary" className="gap-1">
        <AlertCircle className="h-3 w-3" />
        未安装
      </Badge>
    )
  }
  return (
    <Badge className={cn('gap-1', daemonRunning ? 'bg-emerald-600/90 hover:bg-emerald-600' : '')} variant={daemonRunning ? 'default' : 'secondary'}>
      <CheckCircle2 className="h-3 w-3" />
      {daemonRunning ? '已安装 · 服务运行中' : '已安装'}
    </Badge>
  )
}

export function ComputerUseSettings(): React.ReactElement {
  const [status, setStatus] = React.useState<CuaDriverStatus | null>(null)
  const [detecting, setDetecting] = React.useState(true)
  const [showInstallPrompt, setShowInstallPrompt] = React.useState(false)

  const detect = React.useCallback(async (): Promise<void> => {
    setDetecting(true)
    try {
      const result = await window.electronAPI.detectCuaDriver()
      setStatus(result)
      setShowInstallPrompt(!result.installed)
    } catch (error) {
      console.error('[Computer Use] 探测失败:', error)
      setStatus({
        installed: false,
        driverPath: null,
        version: null,
        daemonRunning: false,
        source: null,
        message: '探测失败，请重试',
      })
      setShowInstallPrompt(true)
    } finally {
      setDetecting(false)
    }
  }, [])

  React.useEffect(() => {
    void detect()
  }, [detect])

  const handleOpenGuide = (): void => {
    void window.electronAPI.openCuaGuide().catch((error) => {
      console.error('[Computer Use] 打开文档失败:', error)
    })
  }

  const installed = status?.installed ?? false

  return (
    <SettingsSection
      title="Computer Use"
      description="让 Agent 看见并操作电脑，协助你完成跨应用任务。"
      action={
        <button
          type="button"
          onClick={() => void detect()}
          disabled={detecting}
          className="inline-flex items-center gap-1.5 rounded-md bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors disabled:opacity-50"
        >
          {detecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          重新检测
        </button>
      }
    >
      {/* 设备与 Driver */}
      <div className="flex items-center justify-between px-1">
        <h4 className="text-sm font-medium">设备与 Driver</h4>
        <span className="text-xs text-muted-foreground">{platformLabel()}</span>
      </div>

      <SettingsCard>
        <div className="p-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md bg-muted">
              <Monitor className="h-4 w-4 text-muted-foreground" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">Cua Driver</span>
                {detecting ? (
                  <Badge variant="secondary" className="gap-1">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    检测中
                  </Badge>
                ) : (
                  <StatusBadge installed={installed} daemonRunning={status?.daemonRunning ?? false} />
                )}
              </div>

              {installed ? (
                <p className="mt-1.5 text-xs text-muted-foreground">
                  已检测到 Cua Driver。安装状态不代表服务已启动或系统权限已开启。
                  {status?.daemonRunning
                    ? '当前服务已运行，Agent 可以直接操作桌面。'
                    : '当前服务未运行，Agent 首次操作桌面时会需要启动服务。'}
                </p>
              ) : (
                <p className="mt-1.5 text-xs text-muted-foreground">
                  未检测到 Cua Driver。按下方步骤安装后，Agent 才能看见并操作这台电脑。
                </p>
              )}

              {status?.message && (
                <p className="mt-1 text-xs text-destructive">{status.message}</p>
              )}
            </div>
          </div>

          {/* 版本与路径行 */}
          {installed && status && (
            <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              <span>当前版本</span>
              <span className="font-mono text-foreground">cua-driver {status.version ?? '未知'}</span>
              {status.driverPath && (
                <>
                  <span className="text-muted-foreground/50">·</span>
                  <span className="break-all font-mono">{status.driverPath}</span>
                </>
              )}
            </div>
          )}

          {/* 未安装：安装入口 */}
          {!installed && !detecting && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowInstallPrompt((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 transition-colors"
              >
                <Wrench className="h-3.5 w-3.5" />
                {showInstallPrompt ? '收起安装步骤' : '查看安装步骤'}
              </button>
              <button
                type="button"
                onClick={handleOpenGuide}
                className="inline-flex items-center gap-1.5 rounded-md bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                官方文档
              </button>
            </div>
          )}
        </div>
      </SettingsCard>

      {/* 如何安装 */}
      {showInstallPrompt && (
        <SettingsCard>
          <div className="p-4">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-muted-foreground" />
              <h4 className="text-sm font-medium">如何安装</h4>
            </div>
            <p className="mt-1.5 text-xs text-muted-foreground">
              把下面这段要求复制给 Agent，Agent 会按步骤检测、下载、校验并安装；你也可以照着步骤自己做。
            </p>

            <pre className="mt-3 max-h-64 overflow-auto rounded-md border border-border/60 bg-muted/40 p-3 font-mono text-[11px] leading-relaxed text-foreground/90 whitespace-pre-wrap">
{INSTALL_PROMPT}
            </pre>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <CopyButton text={INSTALL_PROMPT} label="复制安装指令" />
              <button
                type="button"
                onClick={handleOpenGuide}
                className="inline-flex items-center gap-1.5 rounded-md bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground hover:bg-secondary/80 transition-colors"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                查看官方安装文档
              </button>
            </div>

            <p className="mt-3 text-[11px] leading-relaxed text-muted-foreground">
              安装状态与系统权限是两回事：装好之后首次操作桌面时，系统可能弹出辅助功能/录屏权限提示，需要你手动允许。
            </p>
          </div>
        </SettingsCard>
      )}

      {/* 需要帮助 */}
      <SettingsCard>
        <SettingsRow
          label="需要帮助？"
          description="让 Agent 检查现有安装、服务和权限，并协助解决问题。新开一个会话描述你的情况即可。"
        >
          <CopyButton
            text="请帮我检查这台电脑上 Cua Driver（Computer Use）的安装、服务与系统权限状态，定位问题并给出修复步骤。"
            label="复制求助指令"
          />
        </SettingsRow>
      </SettingsCard>

      {/* 配置后可以这样用 */}
      <div className="px-1 pt-1">
        <h4 className="text-sm font-medium">配置后可以这样用</h4>
        <p className="mt-1 text-xs text-muted-foreground">直接在 Agent 会话中描述任务。</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <SettingsCard className="p-4" divided={false}>
          <div className="flex items-center gap-2 text-sm font-medium">
            <ListChecks className="h-4 w-4 text-muted-foreground" />
            查看与整理
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            帮我看看微信里的新消息，整理待回复事项。
          </p>
        </SettingsCard>
        <SettingsCard className="p-4" divided={false}>
          <div className="flex items-center gap-2 text-sm font-medium">
            <ClipboardCheck className="h-4 w-4 text-muted-foreground" />
            操作前确认
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            帮我填写表单，提交前截图给我确认。
          </p>
        </SettingsCard>
      </div>
    </SettingsSection>
  )
}
