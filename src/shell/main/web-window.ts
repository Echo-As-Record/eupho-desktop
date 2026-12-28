import { BrowserWindow, session } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { ApiError, type EarApi } from '../../infrastructure/http'
import { unpackFrontend } from '../../infrastructure/web-bundle'
import { AppError, trustedFrontend } from '../../modules/apps'
import { SessionError, type Identity } from '../../modules/identity'
import type { AppGrant, AppSummary, WebApp } from '../../contracts/apps'
import { bindWebLifecycle } from './web-lifecycle'

const base = 'eupho-app://bundle/'
const page = base + 'index.html'
const resources = new Map([
  ['html', 'text/html; charset=utf-8'],
  ['js', 'text/javascript; charset=utf-8'],
  ['css', 'text/css; charset=utf-8'],
  ['svg', 'image/svg+xml'],
  ['png', 'image/png'],
])
const csp =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; frame-src 'none'; worker-src 'none'"

function isolatedWindow(
  parent: BrowserWindow,
  app: WebApp,
  files: ReadonlyMap<string, Uint8Array>,
) {
  const partition = session.fromPartition(`web-${randomUUID()}`, { cache: false })
  partition.setPermissionCheckHandler(() => false)
  partition.setPermissionRequestHandler((_wc, _permission, done) => done(false))
  partition.setDevicePermissionHandler(() => false)
  partition.setDisplayMediaRequestHandler((_request, reply) => reply({}))
  partition.on('will-download', (event) => event.preventDefault())
  partition.webRequest.onBeforeRequest(({ url, resourceType }, reply) => {
    reply({
      cancel:
        !url.startsWith(base) ||
        resourceType === 'subFrame' ||
        (resourceType === 'mainFrame' && url !== page),
    })
  })
  partition.protocol.handle('eupho-app', (request) => {
    const key = request.url.slice(base.length)
    const data = files.get(key)
    const type = resources.get(key.split('.').at(-1)!)
    if (request.method !== 'GET' || !request.url.startsWith(base) || !data || !type)
      return new Response(null, { status: 404 })
    return new Response(Uint8Array.from(data), {
      headers: {
        'Content-Type': type,
        'Content-Security-Policy': csp,
        'Permissions-Policy':
          'camera=(), microphone=(), display-capture=(), geolocation=(), usb=(), serial=(), hid=(), clipboard-read=(), clipboard-write=()',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-DNS-Prefetch-Control': 'off',
      },
    })
  })
  const win = new BrowserWindow({
    parent,
    show: false,
    width: 980,
    height: 720,
    minWidth: 390,
    minHeight: 460,
    title: `${app.id} · Eupho`,
    autoHideMenuBar: true,
    webPreferences: {
      session: partition,
      preload: join(__dirname, '../preload/web.js'),
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      webSecurity: true,
      webviewTag: false,
      disableDialogs: true,
      navigateOnDragDrop: false,
      devTools: false,
      spellcheck: false,
    },
  })
  const wc = win.webContents
  wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-frame-navigate', (e) => e.preventDefault())
  wc.on('will-redirect', (e) => e.preventDefault())
  wc.on('page-title-updated', (e) => e.preventDefault())
  wc.once('render-process-gone', () => win.destroy())
  win.once('closed', () => {
    partition.protocol.unhandle('eupho-app')
    void partition.clearStorageData().catch(() => undefined)
  })
  return win
}

function sameAccess(item: AppSummary, app: WebApp) {
  return (
    item.enabled &&
    item.version === app.version &&
    item.app_revision === app.app_revision &&
    item.policy_revision === app.policy_revision &&
    item.granted_permissions.length === app.granted_permissions.length &&
    item.granted_permissions.every((p) => app.granted_permissions.includes(p))
  )
}

// One foreground page per desktop session. A new window gets a new in-memory
// origin partition and cannot inherit an old IPC handler or an in-flight reply.
export class WebWindow {
  private active?: {
    controller: AbortController
    id: string
    app?: WebApp
    requestClose?: () => Promise<boolean>
  }
  constructor(
    private readonly identity: Identity,
    private readonly api: EarApi,
    private readonly admit: typeof trustedFrontend = trustedFrontend,
  ) {}

  get isOpen() {
    return !!this.active
  }

  // User-initiated departure may be cancelled. Invalidation never waits on a page.
  async requestClose() {
    if (this.active?.requestClose) return this.active.requestClose()
    this.close()
    return true
  }

  close(id?: unknown) {
    if (id === undefined || this.active?.id === id) this.active?.controller.abort()
  }

  async reconcile<T extends AppGrant | AppSummary>(list: Promise<T[]>) {
    // A late directory response must not close a replacement window.
    const controller = this.active?.controller
    const items = await list
    const app = this.active?.app
    if (!app || controller !== this.active?.controller) return items
    const item: AppGrant | AppSummary | undefined = items.find((entry) => entry.id === app.id)
    if (!item?.enabled) this.close()
    else if ('app_revision' in item) {
      if (item.webStatus !== app.entry || !sameAccess(item, app)) this.close()
    } else if (!app.granted_permissions.every((p) => item.granted_permissions.includes(p))) {
      // Personal grants are an upper bound, not the online policy revision.
      this.close()
    }
    return items
  }

  async open(parent: BrowserWindow, id: unknown, revision: unknown) {
    if (typeof id !== 'string' || typeof revision !== 'string' || this.identity.status.offline)
      throw new AppError('请先连接服务器，刷新应用列表。')
    const account = this.identity.account()
    if (this.active && (!(await this.requestClose()) || this.active))
      throw new AppError('已取消打开新窗口。', 'denied')
    const controller = new AbortController()
    const { signal } = controller
    // Also invalidate an open that is still verifying the session or loading the directory.
    this.active = { controller, id }
    signal.addEventListener(
      'abort',
      () => {
        if (this.active?.controller === controller) delete this.active
      },
      { once: true },
    )
    const guard = () => {
      if (
        signal.aborted ||
        parent.isDestroyed() ||
        this.identity.user?.id !== account.userId ||
        this.identity.status.offline
      )
        throw new AppError('应用或会话已失效。')
    }
    const lookup = async (token: string, previous?: WebApp) => {
      guard()
      const item = await this.api.appInfo(token, id)
      guard()
      if ('frontend' in item && !item.frontend)
        throw new AppError('此版本没有兼容的桌面页面。', 'app-incompatible')
      if (!this.admit(item) || !item.frontend)
        throw new AppError('此应用版本尚未通过桌面端核验。', 'app-incompatible')
      if (
        !item.enabled ||
        item.app_revision !== revision ||
        (previous &&
          (!sameAccess(item, previous) ||
            item.entry !== previous.entry ||
            item.frontend.sha256 !== previous.frontend?.sha256 ||
            item.frontend.size !== previous.frontend.size ||
            item.frontend.runtime !== previous.frontend.runtime))
      )
        throw new AppError('应用或授权已变化，请刷新后重新打开。')
      return item
    }
    const { app, files } = await this.identity
      .authorized(account, async (token, check) => {
        const app = await lookup(token)
        check()
        this.active = { controller, id, app }
        const bytes = await this.api.frontend(token, app, signal)
        check()
        const files = await unpackFrontend(bytes, app.frontend!).catch(() => {
          throw new AppError('应用资源包不完整或校验失败。', 'integrity')
        })
        check()
        await lookup(token, app)
        return { app, files }
      })
      .catch((error: unknown) => {
        controller.abort()
        if (error instanceof ApiError) {
          if (error.code === 'timeout' || error.code === 'network')
            throw new AppError('连接服务器失败，请检查网络后重新打开应用。', error.code)
          if (error.status === 503)
            throw new AppError('应用服务暂不可用，请稍后刷新再试。', 'app-unavailable')
          if (error.code === 'integrity')
            throw new AppError('应用资源包不完整或校验失败。', 'integrity')
        }
        throw error
      })
    guard()
    const win = isolatedWindow(parent, app, files)
    const wc = win.webContents
    const valid = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) =>
      !signal.aborted &&
      event.sender === wc &&
      event.senderFrame === wc.mainFrame &&
      wc.getURL() === page
    this.active.requestClose = bindWebLifecycle(win, id, controller, valid)
    const ready = new Promise<void>((resolve) => {
      wc.ipc.on('web:ready', (event) => {
        if (valid(event)) resolve()
      })
      signal.addEventListener('abort', () => resolve(), { once: true })
    })
    signal.addEventListener(
      'abort',
      () => {
        if (!win.isDestroyed()) win.destroy()
      },
      { once: true },
    )
    win.once('closed', () => controller.abort())
    let pending = 0
    let receiving = false
    wc.ipc.handle('web:call', async (event, method: unknown, args: unknown, binary: unknown) => {
      const deny = (code: string) => ({ code, execution: 'not_started' })
      if (!valid(event)) return deny('invalidated')
      if (typeof binary !== 'boolean') return deny('invalid-arguments')
      if (typeof method !== 'string' || !app.methods.includes(method))
        return deny('method-not-exported')
      if (pending >= 4 || (binary && receiving)) return deny('busy')
      if (binary) receiving = true
      pending++
      const deadline = binary ? AbortSignal.timeout(30_000) : undefined
      const lifetime = deadline ? AbortSignal.any([signal, deadline]) : signal
      const progress: { phase: 'checking' | 'calling' | 'rechecking' } = { phase: 'checking' }
      try {
        const result = await this.identity.authorized(account, async (token, check) => {
          lifetime.throwIfAborted()
          const current = await lookup(token, app)
          check()
          lifetime.throwIfAborted()
          const needs = current.needs[method]
          if (
            !needs ||
            needs.scope_ids.length ||
            !needs.permissions.every((p) => current.granted_permissions.includes(p))
          )
            return deny('permission-denied')
          progress.phase = 'calling'
          const reply = await this.api.webInvoke(token, current, method, args, lifetime, binary)
          progress.phase = 'rechecking'
          lifetime.throwIfAborted()
          check()
          await lookup(token, app)
          return reply
        })
        guard()
        lifetime.throwIfAborted()
        return result
      } catch (error) {
        if (
          error instanceof AppError ||
          error instanceof SessionError ||
          this.identity.user?.id !== account.userId ||
          this.identity.status.offline ||
          (error instanceof ApiError && [401, 403, 404, 409].includes(error.status ?? 0))
        )
          controller.abort()
        if (
          progress.phase === 'calling' &&
          error instanceof ApiError &&
          error.code === 'invalid-input' &&
          (error.status === undefined ||
            (error.status === 422 && error.problem === 'validation-error'))
        )
          return deny('invalid-arguments')
        const code = signal.aborted
          ? 'invalidated'
          : deadline?.aborted || (error instanceof ApiError && error.code === 'timeout')
            ? 'timeout'
            : error instanceof ApiError && error.code === 'integrity'
              ? 'invalid-response'
              : 'request-failed'
        return progress.phase === 'checking' ? deny(code) : { code, execution: 'unknown' }
      } finally {
        if (binary) receiving = false
        pending--
      }
    })
    const timer = setTimeout(() => controller.abort(), 10000)
    try {
      await Promise.all([win.loadURL(page), ready])
      guard()
      wc.on('did-start-navigation', (_event, _url, inPlace, main) => {
        if (main && !inPlace) controller.abort()
      })
      win.show()
    } catch {
      controller.abort()
      throw new AppError('应用启动未完成，请重新打开。', 'app-unavailable')
    } finally {
      clearTimeout(timer)
    }
  }
}
