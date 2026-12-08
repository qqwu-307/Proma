/** Employee credential shared by renderer REST, host MCP and host model calls. */
export const API_ORIGIN = 'https://api.glpolyai.com.cn'
export const API_ROOT = `${API_ORIGIN}/kbmcp/api/v1`
export const TOKEN_KEY = 'glpoly.kb.token'
export const AUTH_CHANGED = 'glpoly:auth-changed'

const HOST_CREDENTIAL = 'GLPOLY_EMPLOYEE_TOKEN'
// Store an explicit signed-out state so both host connections agree immediately.
const SIGNED_OUT = 'signed-out'
const SKEW_MS = 60_000
const MAX_TIMEOUT = 2_147_000_000
// Server-side TOKEN_VER bumps invalidate every issued long-lived token at once.
// /pack/renew swaps a signature-valid, unexpired but stale token for a current one.
const RENEW_URL = `${API_ROOT}/pack/renew`
const RENEW_TIMEOUT = 8_000

type StoreCredential = (name: string, value: string) => Promise<void>
let storeCredential: StoreCredential | undefined
let hostReady = false
let tail = Promise.resolve()
let expiryTimer: number | undefined
let authProblem = ''
let renewing: Promise<string | null> | undefined

/** Unwrapped fetch, so renew/replay never re-enters the 401 guard. */
let nativeFetch: typeof globalThis.fetch | undefined
function rawFetch(): typeof globalThis.fetch {
  nativeFetch ??= globalThis.fetch.bind(globalThis)
  return nativeFetch
}

/** Decode the expiry for local scheduling. Each service validates the signature. */
export function tokenExpiry(token: string): number | null {
  const parts = token.split('.')
  const body = parts[1]
  if (parts.length !== 3 || body === undefined || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null
  try {
    const json: unknown = JSON.parse(atob(body.replace(/-/g, '+').replace(/_/g, '/')))
    const exp = (json as { exp?: unknown } | null)?.exp
    return typeof exp === 'number' && Number.isFinite(exp * 1000) ? exp * 1000 : null
  } catch {
    return null
  }
}

export function tokenRemaining(token: string): number {
  return (tokenExpiry(token) ?? -Infinity) - Date.now()
}

function raw(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? ''
  } catch {
    return ''
  }
}

export function readToken(): string {
  if (!hostReady) return ''
  const token = raw()
  return tokenRemaining(token) > SKEW_MS ? token : ''
}

export function readAuthProblem(): string {
  return authProblem
}

function announce(): void {
  window.dispatchEvent(new Event(AUTH_CHANGED))
}

function scheduleExpiry(): void {
  window.clearTimeout(expiryTimer)
  const token = raw()
  if (!hostReady || token === '') return
  const delay = Math.min(MAX_TIMEOUT, Math.max(0, tokenRemaining(token) - SKEW_MS))
  expiryTimer = window.setTimeout(() => {
    if (raw() !== token || tokenRemaining(token) > SKEW_MS) {
      scheduleExpiry()
    } else {
      void clearToken(token).catch(() => { /* sign-out status is shown by the gate */ })
    }
  }, delay)
}

function serialize<T>(run: () => Promise<T>): Promise<T> {
  const operation: Promise<T> = tail.then(async () => {
    const locks = window.navigator.locks
    if (locks === undefined) return run()
    // LockManager.request 的返回类型在部分 lib.dom 版本里是 Promise<any>，
    // 显式收敛回 T，避免 tail 链被推断成 Promise<Promise<T>>。
    return (await locks.request('glpoly:employee-credential', run)) as T
  })
  tail = operation.then(() => undefined, () => undefined)
  return operation
}

/**
 * Exchange a signature-valid but stale-version token for a current one.
 * Returns null for every failure (offline, 401, malformed reply) so callers can
 * keep the old credential and retry later instead of signing the user out.
 * Concurrent 401s share one request: the server is the single source of ordering.
 */
function renewCredential(stale: string): Promise<string | null> {
  renewing ??= (async (): Promise<string | null> => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), RENEW_TIMEOUT)
    try {
      const response = await rawFetch()(RENEW_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${stale}` },
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        signal: controller.signal,
      })
      if (!response.ok) return null
      const body = await response.json() as { token?: unknown }
      const token = typeof body.token === 'string' ? body.token : ''
      return tokenRemaining(token) > SKEW_MS ? token : null
    } catch {
      return null
    } finally {
      window.clearTimeout(timer)
      renewing = undefined
    }
  })()
  return renewing
}

/**
 * Swap in a renewed token without passing through the signed-out state.
 * Host goes first so the model gateway and MCP see the new credential even if
 * the renderer storage write fails.
 */
function adoptRenewed(token: string): Promise<void> {
  const store = storeCredential
  if (store === undefined) {
    localStorage.setItem(TOKEN_KEY, token)
    announce()
    scheduleExpiry()
    return Promise.resolve()
  }
  return serialize(async () => {
    if (storeCredential !== store) throw new Error('宿主凭据服务已变更')
    await store(HOST_CREDENTIAL, token)
    localStorage.setItem(TOKEN_KEY, token)
    authProblem = ''
    hostReady = true
    announce()
    scheduleExpiry()
  })
}

async function storeIdentity(store: StoreCredential, token: string): Promise<void> {
  authProblem = ''
  hostReady = false
  localStorage.removeItem(TOKEN_KEY)
  announce()
  try {
    await store(HOST_CREDENTIAL, token === '' ? SIGNED_OUT : token)
    if (token !== '') {
      if (tokenRemaining(token) <= SKEW_MS) {
        await store(HOST_CREDENTIAL, SIGNED_OUT)
        throw new Error('员工令牌已到期，请重新扫码')
      }
      try {
        localStorage.setItem(TOKEN_KEY, token)
      } catch (error) {
        await store(HOST_CREDENTIAL, SIGNED_OUT)
        throw error
      }
    }
    hostReady = storeCredential === store
  } catch {
    authProblem = '未能同步工作台登录状态，请确认客户端连接后重新登录'
    throw new Error(authProblem)
  } finally {
    scheduleExpiry()
    announce()
  }
}

/** Attach the existing host credential RPC and reconcile saved identity before unlocking. */
export function bindHostCredential(store: StoreCredential): () => void {
  storeCredential = store
  const onStorage = (event: StorageEvent): void => {
    if (event.key === null || event.key === TOKEN_KEY) scheduleExpiry()
  }
  window.addEventListener('storage', onStorage)
  void serialize(async () => {
    if (storeCredential !== store) return
    const saved = raw()
    let token = tokenRemaining(saved) > SKEW_MS ? saved : ''
    // A saved token can still be locally valid and server-rejected: TOKEN_VER
    // bumps retire every issued token at once. Try one silent renewal before
    // unlocking so the first REST/MCP call does not surface a 401 to the user.
    if (token !== '') {
      const renewed = await renewCredential(token)
      if (renewed !== null) token = renewed
    }
    await storeIdentity(store, token)
  }).catch(() => { /* sign-in stays available through the gate */ })
  return () => {
    window.removeEventListener('storage', onStorage)
    window.clearTimeout(expiryTimer)
    if (storeCredential === store) {
      storeCredential = undefined
      hostReady = false
      announce()
    }
  }
}

/** Open the renderer only after the same token has been validated and stored by Host. */
export async function signIn(token: string, signal?: AbortSignal): Promise<void> {
  if (tokenRemaining(token) <= SKEW_MS) throw new Error('员工令牌无效或即将到期，请重新扫码')
  const response = await fetch(`${API_ROOT}/me`, {
    signal: signal ?? null,
    headers: { Authorization: `Bearer ${token}` },
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(`身份验证失败（HTTP ${response.status}）`)
  const employee = await response.json() as { uid?: unknown }
  if (typeof employee.uid !== 'string' || employee.uid === '') throw new Error('身份服务未返回员工账号')
  await serialize(async () => {
    signal?.throwIfAborted()
    if (storeCredential === undefined) throw new Error('宿主凭据服务尚未就绪，请稍后重试')
    await storeIdentity(storeCredential, token)
  })
}

export function clearToken(expected?: string): Promise<void> {
  return serialize(async () => {
    if (expected !== undefined && raw() !== expected) return
    if (storeCredential === undefined) throw new Error('宿主凭据服务尚未就绪，请稍后重试')
    await storeIdentity(storeCredential, '')
  })
}

export function signOut(): Promise<void> {
  return clearToken()
}

export function onAuthChange(listener: () => void): () => void {
  const onStorage = (event: StorageEvent): void => {
    if (event.key === null || event.key === TOKEN_KEY) listener()
  }
  window.addEventListener(AUTH_CHANGED, listener)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(AUTH_CHANGED, listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** Retain the existing fetch observer for current, authenticated GLPOLY REST requests. */
export function installAuthGuard(): void {
  const flag = '__glpolyAuthGuard'
  const host = window as unknown as Record<string, unknown>
  if (host[flag] === true) return
  host[flag] = true

  const original = rawFetch()

  const handler = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // Clone before sending: a rejected POST body cannot be replayed afterwards.
    const replay = input instanceof Request ? input.clone() : undefined
    const response = await original(input, init)
    if (response.status !== 401) return response

    const target = new URL(input instanceof Request ? input.url : String(input), window.location.href)
    if (target.origin !== API_ORIGIN || !target.pathname.startsWith('/kbmcp/api/v1/')) return response
    // The renewal endpoint answers 401 for genuinely dead tokens; never recurse into itself.
    if (target.pathname === '/kbmcp/api/v1/pack/renew') return response

    const token = raw()
    const sent = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get('Authorization')
    if (token === '' || sent !== `Bearer ${token}`) return response

    // One silent renewal, then a single replay. Failure falls through to sign-out.
    const renewed = await renewCredential(token)
    if (renewed !== null && renewed !== token) {
      try {
        await adoptRenewed(renewed)
      } catch {
        void clearToken(token).catch(() => { /* sign-out status is shown by the gate */ })
        return response
      }
      const headers = new Headers(replay?.headers ?? (input instanceof Request ? input.headers : init?.headers))
      headers.set('Authorization', `Bearer ${renewed}`)
      return replay !== undefined
        ? original(new Request(replay, { headers }))
        : original(input, { ...init, headers })
    }

    void clearToken(token).catch(() => { /* sign-out status is shown by the gate */ })
    return response
  }

  // typeof fetch 还带 preconnect 等成员，用 Object.assign 保留原始表面，只覆盖调用行为。
  const patched = Object.assign(handler, original)
  ;(window as unknown as { fetch: typeof globalThis.fetch }).fetch = patched
}

// ===== Electron 宿主适配 =====

/**
 * 在 Electron 渲染进程中把凭据服务接到主进程。
 *
 * 原实现在 DSH 里通过插件上下文注入 store；这里改用 preload 暴露的
 * electronAPI.setGlpolyCredential。主进程保存后 MCP 与模型网关可直接读取，
 * 渲染进程仍以 localStorage 作为同源快速读取副本。
 *
 * @returns 清理函数（组件卸载时调用）。
 */
export function bindElectronHostCredential(): () => void {
  const api = (window as unknown as {
    electronAPI?: {
      setGlpolyCredential?: (name: string, value: string) => Promise<void>
      getGlpolyCredential?: (name?: string) => Promise<string>
    }
  }).electronAPI

  if (!api?.setGlpolyCredential) {
    // 没有 preload 通道时保持纯 localStorage 模式，不阻断使用。
    return () => {}
  }
  return bindHostCredential(async (name, value) => {
    await api.setGlpolyCredential!(name, value)
  })
}

/** 从主进程恢复一份已保存的令牌到 localStorage（冷启动时调用）。 */
export async function hydrateTokenFromHost(): Promise<void> {
  const api = (window as unknown as {
    electronAPI?: { getGlpolyCredential?: (name?: string) => Promise<string> }
  }).electronAPI
  if (!api?.getGlpolyCredential) return
  try {
    const token = await api.getGlpolyCredential(HOST_CREDENTIAL)
    if (typeof token === 'string' && token !== '' && tokenRemaining(token) > SKEW_MS) {
      localStorage.setItem(TOKEN_KEY, token)
      window.dispatchEvent(new Event(AUTH_CHANGED))
    }
  } catch {
    // 恢复失败时保持未登录状态，由登录门引导
  }
}
