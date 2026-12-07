/**
 * GlpolyWorkbench - GLPOLY 业务工作台（方案 C 定制层入口）
 *
 * 这是从 DSH 迁移过来的业务面板容器：左侧 11 个业务面板导航，主区渲染当前面板。
 * 当前是骨架阶段——面板导航与容器已就绪，各面板体后续从 glpoly-kb 插件逐个搬迁。
 *
 * 数据与权限全部在服务端（kb-mcp 每次请求按 permissions.json 重算），
 * 客户端只持员工 JWT 并随请求带 Authorization 头。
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

/** 面板体占位：后续逐个替换成真实面板组件。 */
function PanelPlaceholder({ panel }: { panel: GlpolyPanelDef }): React.ReactElement {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-muted-foreground">
      <panel.icon size={40} strokeWidth={1.25} className="opacity-50" />
      <div className="text-sm font-medium">「{panel.label}」面板待迁移</div>
      <div className="text-xs text-muted-foreground/70">
        现有代码已就绪，服务端接口已通，Proma 底座接入后原样搬迁。
      </div>
    </div>
  )
}

export function GlpolyWorkbench(): React.ReactElement {
  const [panelId, setPanelId] = useAtom(glpolyPanelAtom)
  const current = GLPOLY_PANELS.find((p) => p.id === panelId) ?? GLPOLY_PANELS[0]!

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
              </button>
            )
          })}
        </div>
      </div>

      {/* 主区：渲染当前面板 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2.5 border-b border-border/60 px-4 py-3">
          <current.icon size={17} className="shrink-0 text-primary" />
          <span className="text-sm font-semibold">{current.label}</span>
          <span className="ml-1 truncate text-xs text-muted-foreground">{current.hint}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <PanelPlaceholder panel={current} />
        </div>
      </div>
    </div>
  )
}
