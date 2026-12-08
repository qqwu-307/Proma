/**
 * GlpolyWorkbench - GLPOLY 业务工作台（方案 C 定制层入口）
 *
 * 左侧 11 个业务面板导航，主区渲染当前面板。
 * 数据与权限全部在服务端（kb-mcp 每次请求按 permissions.json 重算），
 * 客户端只持员工 JWT 并随请求带 Authorization 头。
 *
 * 搬迁进度：情报监控 / 安全审计 / 统一待办 已接真实面板；
 * 其余面板保留占位，逐个替换。
 */
import * as React from 'react'
import { useAtom } from 'jotai'
import {
  LayoutGrid, ListChecks, Compass, TrendingUp, Mail, Mic,
  FlaskConical, ShieldCheck, Radar, FolderOpen, UserRound,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { glpolyPanelAtom, type GlpolyPanelId } from '@/atoms/active-view'
import { bindElectronHostCredential, hydrateTokenFromHost, readToken } from './lib/auth'
import { bindNavigation } from './lib/navigation'
import { GlpolyLoginGate } from './GlpolyLoginGate'
import { IntelPane } from './panes/IntelPane'
import { AuditPane } from './panes/AuditPane'
import { TodoPane } from './panes/TodoPane'

interface GlpolyPanelDef {
  id: GlpolyPanelId
  label: string
  hint: string
  icon: LucideIcon
}

const GLPOLY_PANELS: readonly GlpolyPanelDef[] = [
  { id: 'home', label: '今日工作', hint: '把散落各面板的事实汇总成一屏', icon: LayoutGrid },
  { id: 'todo', label: '统一待办', hint: '四源聚合：会议 · 邮件 · 客户 · 品质', icon: ListChecks },
  { id: 'customer', label: '客户罗盘', hint: '按客户名归档，邮件往来与进度', icon: Compass },
  { id: 'quality', label: '品质分析', hint: '客诉 / 制程异常总览 + 型号速查', icon: TrendingUp },
  { id: 'mail', label: '邮箱', hint: '往来邮件归档进知识库', icon: Mail },
  { id: 'meeting', label: 'AI 听记', hint: '边开会边记录，自动转待办', icon: Mic },
  { id: 'analysis', label: '研发分析', hint: '研发数据洞察', icon: FlaskConical },
  { id: 'audit', label: '安全审计', hint: '操作留痕与风险扫描', icon: ShieldCheck },
  { id: 'intel', label: '情报监控', hint: '竞品 / 招投标情报', icon: Radar },
  { id: 'workspace', label: '资料', hint: '工作区文件与最近产物', icon: FolderOpen },
  { id: 'me', label: '我的', hint: '身份 / 权限 / 版本', icon: UserRound },
]

/** 已接真实面板的面板 id */
const READY_PANELS = new Set<GlpolyPanelId>(['todo', 'audit', 'intel'])

/** 面板体占位：尚未搬迁的面板。 */
function PanelPlaceholder({ panel }: { panel: GlpolyPanelDef }): React.ReactElement {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
      <panel.icon size={40} strokeWidth={1.25} className="opacity-50" />
      <div className="text-sm font-medium">「{panel.label}」面板待迁移</div>
      <div className="text-xs text-muted-foreground/70">
        服务端接口已通，底座接入后原样搬迁。
      </div>
    </div>
  )
}

/** 按当前面板渲染真实组件 */
function renderPane(panelId: GlpolyPanelId): React.ReactElement | null {
  switch (panelId) {
    case 'todo':
      return <TodoPane />
    case 'audit':
      return <AuditPane />
    case 'intel':
      return <IntelPane />
    default:
      return null
  }
}

export function GlpolyWorkbench(): React.ReactElement {
  const [panelId, setPanelId] = useAtom(glpolyPanelAtom)
  const current = GLPOLY_PANELS.find((p) => p.id === panelId) ?? GLPOLY_PANELS[0]!
  const [signedIn, setSignedIn] = React.useState<boolean>(() => readToken() !== '')

  // 绑定 Electron 凭据桥 + 冷启动恢复令牌 + 面板间跳转
  React.useEffect(() => {
    const unbind = bindElectronHostCredential()
    void hydrateTokenFromHost().then(() => {
      if (readToken() !== '') setSignedIn(true)
    })
    return unbind
  }, [])

  React.useEffect(() => {
    return bindNavigation(
      (panel) => {
        // 面板跳转：映射到本工作台的面板 id
        const target = panel as GlpolyPanelId
        if (GLPOLY_PANELS.some((p) => p.id === target)) setPanelId(target)
      },
      () => {
        // 资料面板尚未搬迁，先切到占位
        setPanelId('workspace')
      },
    )
  }, [setPanelId])

  const pane = signedIn ? renderPane(panelId) : null

  return (
    <div className="flex h-full min-h-0 flex-1 overflow-hidden">
      {/* 左侧：业务面板导航 */}
      <div className="flex w-52 shrink-0 flex-col border-r border-border/60 bg-[hsl(var(--sidebar-surface))]">
        <div className="px-3 pb-1 pt-3 text-[11px] font-medium uppercase tracking-wider text-muted-foreground/70">
          业务入口
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin px-2 pb-3">
          {GLPOLY_PANELS.map((panel) => {
            const active = panel.id === current.id
            return (
              <button
                key={panel.id}
                type="button"
                onClick={() => setPanelId(panel.id)}
                className={cn(
                  'group flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors duration-100',
                  active
                    ? 'bg-primary/10 font-medium text-primary'
                    : 'text-foreground/75 hover:bg-foreground/[0.06] hover:text-foreground',
                )}
              >
                <panel.icon size={16} strokeWidth={active ? 2.2 : 1.8} className="shrink-0" />
                <span className="truncate">{panel.label}</span>
                {READY_PANELS.has(panel.id) && (
                  <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500/70" title="已接入" />
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* 主区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2.5 border-b border-border/60 px-4 py-3">
          <current.icon size={17} className="shrink-0 text-primary" />
          <span className="text-sm font-semibold">{current.label}</span>
          <span className="ml-1 truncate text-xs text-muted-foreground">{current.hint}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {!signedIn ? (
            <GlpolyLoginGate onSignedIn={() => setSignedIn(true)} />
          ) : pane ? (
            pane
          ) : (
            <PanelPlaceholder panel={current} />
          )}
        </div>
      </div>
    </div>
  )
}
