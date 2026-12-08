import type { CSSProperties, ReactNode } from 'react'
import { DesktopTicketFrame } from './DesktopTicketFrame'

export function AnalysisFrame(): ReactNode {
  return (
    <div style={S.root}>
      <DesktopTicketFrame view="analysis" title="研发分析" style={S.frame} allow="clipboard-read; clipboard-write" />
    </div>
  )
}

const S = {
  root: { display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: '#fff' } as CSSProperties,
  frame: { flex: 1, width: '100%', border: 'none', background: '#fff' } as CSSProperties,
} satisfies Record<string, CSSProperties>
