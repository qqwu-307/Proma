export const PANEL_ID = '@glpoly/dsh-client-ui-kb/panel'

type Panel = 'home' | 'meeting' | 'mail' | 'customer' | 'analysis' | 'quality' | 'audit' | 'intel' | 'todo'
type Destination = { customer: string; mail: { uid: number; reply: boolean } }

let selectPanel: ((panel: Panel) => void) | undefined
let showWorkspace: ((file?: string) => void) | undefined
const pending: Partial<Destination> = {}
const events = new EventTarget()

export function bindNavigation(select: (panel: Panel) => void, workspace: (file?: string) => void): () => void {
  selectPanel = select
  showWorkspace = workspace
  return () => { selectPanel = undefined; showWorkspace = undefined; clearNavigation() }
}

export function clearNavigation(): void {
  delete pending.customer
  delete pending.mail
}

function deliver<K extends keyof Destination>(kind: K, value: Destination[K]): void {
  pending[kind] = value
  events.dispatchEvent(new Event(kind))
}

export function onNavigation<K extends keyof Destination>(kind: K, open: (value: Destination[K]) => void): () => void {
  const receive = (): void => {
    const value = pending[kind]
    if (value === undefined) return
    delete pending[kind]
    open(value)
  }
  events.addEventListener(kind, receive)
  receive()
  return () => events.removeEventListener(kind, receive)
}

export function openPanel(panel: Panel): void { selectPanel?.(panel) }
export function openCustomer(name: string): void { deliver('customer', name); openPanel('customer') }
export function openMail(uid: number, reply = false): void { deliver('mail', { uid, reply }); openPanel('mail') }
export function openWorkspace(file?: string): void {
  showWorkspace?.(file)
}
