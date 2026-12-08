/**
 * GlpolyWorkbench - GLPOLY 业务工作台（方案 C 定制层入口）
 *
 * 左侧 11 个业务面板导航，主区渲染当前面板。
 * 数据与权限全部在服务端（kb-mcp 每次请求按 permissions.json 重算），
 * 客户端只持员工 JWT 并随请求带 Authorization 头。
 *
 * 面板来源：从 DSH 客户端原样搬迁（只改 import 路径 + 换宿主适配层）。
 */
import * as React from 'react'
import { useAtom, useAtomValue } from 'jotai'
import {
  LayoutGrid, ListChecks, Compass, TrendingUp, Mail, Mic,
  FlaskConical, ShieldCheck, Radar, FolderOpen, UserRound, NotebookPen,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { glpolyPanelAtom, type GlpolyPanelId } from '@/atoms/active-view'
import { agentWorkspacesAtom, currentAgentWorkspaceIdAtom } from '@/atoms/agent-atoms'
import { bindElectronHostCredential, hydrateTokenFromHost, readToken } from './lib/auth'
import { bindNavigation } from './lib/navigation'
import { bindLocalFilesWorkspace } from './lib/localFiles'
import { bindOpener } from './lib/open'
import type { KbView } from './lib/desktopTicket'
import { GlpolyLoginGate } from './GlpolyLoginGate'
import { HomePane } from './panes/HomePane'
import { TodoPane } from './panes/TodoPane'
import { CustomerPane } from './panes/CustomerPane'
import { QualityPane } from './panes/QualityPane'
import { MailPane } from './panes/MailPane'
import { NotesPane } from './panes/NotesPane'
import { AuditPane } from './panes/AuditPane'
import { IntelPane } from './panes/IntelPane'
import { WorkspacePane } from './panes/WorkspacePane'
import { MyPane } from './panes/MyPane'
import { KbPane } from './KbPane'
import { AnalysisFrame } from './AnalysisFrame'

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
  { id: 'notes', label: '笔记', hint: '随记与 Markdown 笔记', icon: NotebookPen },
  { id: 'analysis', label: '研发分析', hint: '研发数据洞察', icon: FlaskConical },
  { id: 'audit', label: '安全审计', hint: '操作留痕与风险扫描', icon: ShieldCheck },
  { id: 'intel', label: '情报监控', hint: '竞品 / 招投标情报', icon: Radar },
  { id: 'workspace', label: '资料', hint: '工作区文件与最近产物', icon: FolderOpen },
  { id: 'me', label: '我的', hint: '身份 / 权限 / 版本', icon: UserRound },
]

export function GlpolyWorkbench(): React.ReactElement {
  const [panelId, setPanelId] = useAtom(glpolyPanelAtom)
  const current = GLPOLY_PANELS.find((p) => p.id === panelId) ?? GLPOLY_PANELS[0]!
  const [signedIn, setSignedIn] = React.useState<boolean>(() => readToken() !== '')
  // 本机文件服务必须绑定真实工作区，否则资料面板会读到别的目录
  const workspaceId = useAtomValue(currentAgentWorkspaceIdAtom)
  const workspaces = useAtomValue(agentWorkspacesAtom)
  const workspaceSlug = workspaces.find((w) => w.id === workspaceId)?.slug ?? null
  /** 资料面板的文件导航状态（openWorkspace 触发） */
  const [workspaceNav, setWorkspaceNav] = React.useState<{ file: string | undefined; revision: number }>({
    file: undefined,
    revision: 0,
  })
  /** 知识库 iframe 视图（openKnowledgeBase 触发） */
  const [kbView, setKbView] = React.useState<KbView | null>(null)

  // 绑定凭据桥 + 冷启动恢复令牌
  React.useEffect(() => {
    const unbind = bindElectronHostCredential()
    void hydrateTokenFromHost().then(() => {
      if (readToken() !== '') setSignedIn(true)
    })
    return unbind
  }, [])

  // 面板间跳转与知识库视图
  React.useEffect(() => {
    const unbindNav = bindNavigation(
      (panel) => {
        const target = panel as GlpolyPanelId
        if (GLPOLY_PANELS.some((p) => p.id === target)) setPanelId(target)
      },
      (file) => {
        setWorkspaceNav((prev) => ({ file, revision: prev.revision + 1 }))
        setPanelId('workspace')
      },
    )
    const unbindOpener = bindOpener((view) => {
      setKbView(view)
      setPanelId('meeting')
    })
    return () => {
      unbindNav()
      unbindOpener()
    }
  }, [setPanelId])

  // 本机文件服务按当前工作区绑定
  React.useEffect(() => {
    if (!workspaceSlug) return undefined
    return bindLocalFilesWorkspace(workspaceSlug)
  }, [workspaceSlug])

  const renderPane = (): React.ReactNode => {
    switch (panelId) {
      case 'home':
        return <HomePane />
      case 'todo':
        return <TodoPane />
      case 'customer':
        return <CustomerPane />
      case 'quality':
        return <QualityPane />
      case 'mail':
        return <MailPane />
      case 'notes':
        return <NotesPane />
      case 'audit':
        return <AuditPane />
      case 'intel':
        return <IntelPane />
      case 'workspace':
        return <WorkspacePane navigation={workspaceNav} />
      case 'me':
        return <MyPane />
      case 'meeting':
        // AI 听记走服务端页面（iframe），首次进入默认 memory 视图
        return <KbPane initialView={kbView ?? 'meeting'} />
      case 'analysis':
        return <AnalysisFrame />
      default:
        return null
    }
  }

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
                <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500/70" title="已接入" />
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
          {!signedIn ? <GlpolyLoginGate onSignedIn={() => setSignedIn(true)} /> : renderPane()}
        </div>
      </div>
    </div>
  )
}
