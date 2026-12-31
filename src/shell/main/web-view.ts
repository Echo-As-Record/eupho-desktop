import { type BrowserWindow, session, WebContentsView } from 'electron'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { ApiError, type EarApi } from '../../infrastructure/http'
import { unpackFrontend } from '../../infrastructure/web-bundle'
import {
  AppError,
  coversGrant,
  mayInvoke,
  reviewMissing,
  sameAccess,
  webManifest,
} from '../../modules/apps'
import { SessionError, type Identity } from '../../modules/identity'
import type { AppGrant, AppSummary, WebApp, WebPermissionRequest } from '../../contracts/apps'
import type { WebBounds, WebEvent, WebHandle } from '../../contracts/desktop'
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
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src data:; img-src 'self' blob:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; frame-src 'none'; worker-src 'none'"

function isolatedView(files: ReadonlyMap<string, Uint8Array>) {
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
  const view = new WebContentsView({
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
  view.setVisible(false)
  const wc = view.webContents
  wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-frame-navigate', (e) => e.preventDefault())
  wc.on('will-redirect', (e) => e.preventDefault())
  wc.on('page-title-updated', (e) => e.preventDefault())
  wc.once('destroyed', () => {
    partition.protocol.unhandle('eupho-app')
    void partition.clearStorageData().catch(() => undefined)
  })
  return view
}

// The trusted desktop supplies CSS coordinates. Native child views use DIP, not
// device pixels. macOS traffic lights live in the rail; Windows overlays the top right.
function place(parent: BrowserWindow, view: WebContentsView, bounds: unknown) {
  if (!bounds || typeof bounds !== 'object') {
    if (view.webContents.isFocused()) parent.webContents.focus()
    return view.setVisible(false)
  }
  const { x, y, width, height } = bounds as WebBounds
  if (![x, y, width, height].every(Number.isFinite) || x < 56 || y < 0 || width <= 0 || height <= 0)
    return view.setVisible(false)
  const [w, h] = parent.getContentSize()
  const zoom = parent.webContents.getZoomFactor()
  const left = Math.ceil(x * zoom),
    top = Math.ceil(y * zoom)
  const right = Math.min(w!, Math.floor((x + width) * zoom))
  const bottom = Math.min(h!, Math.floor((y + height) * zoom))
  if (
    left < (process.platform === 'darwin' ? 86 : 56) ||
    (process.platform === 'win32' && top < 44) ||
    right <= left ||
    bottom <= top
  )
    return view.setVisible(false)
  view.setBounds({ x: left, y: top, width: right - left, height: bottom - top })
  if (!view.getVisible()) {
    view.setVisible(true)
    view.webContents.focus()
  }
}

// One foreground page per desktop session. A new view gets a new in-memory
// origin partition and cannot inherit an old IPC handler or an in-flight reply.
export class WebAppView {
  // A single-use hint, bound to the original session even across A → B → A.
  // Retain neither the call arguments nor any capability to replay it.
  private review?: { app: WebApp; hint: WebPermissionRequest; check: () => void }
  private active?: {
    controller: AbortController
    id: string
    app?: WebApp
    ticket?: string
    layout?: (bounds: unknown) => void
    requestClose?: () => Promise<boolean>
  }
  constructor(
    private readonly identity: Identity,
    private readonly api: EarApi,
    private readonly webSource: boolean,
  ) {}

  get isOpen() {
    return !!this.active
  }

  layout(ticket: unknown, bounds: unknown) {
    if (!this.active?.layout || this.active.ticket !== ticket) return false
    this.active.layout(bounds)
    return true
  }

  async leave(ticket: unknown) {
    // A page can be invalidated between the open reply and mounting the slot.
    if (!this.active) return true
    if (!this.active.requestClose || this.active.ticket !== ticket) return false
    return this.active.requestClose()
  }

  // User-initiated departure may be cancelled. Invalidation never waits on a page.
  async requestClose() {
    if (this.active?.requestClose) return this.active.requestClose()
    this.close()
    return true
  }

  close(id?: unknown) {
    if (id === undefined || this.review?.app.id === id) delete this.review
    if (id === undefined || this.active?.id === id) this.active?.controller.abort()
  }

  async reconcile<T extends AppGrant | AppSummary>(list: Promise<T[]>, review = false) {
    // A late directory response must not close a replacement view.
    const controller = this.active?.controller
    const pending = review && this.review
    const items = await list
    if (pending && pending === this.review) {
      delete this.review
      pending.check()
      const item: AppGrant | AppSummary | undefined = items.find(
        (entry) => entry.id === pending.app.id,
      )
      if (item && 'app_revision' in item) {
        const missing = reviewMissing(pending.app, item, pending.hint)
        if (missing) item.permissionRequest = missing
      }
    }
    const app = this.active?.app
    if (!app || controller !== this.active?.controller) return items
    const item: AppGrant | AppSummary | undefined = items.find((entry) => entry.id === app.id)
    if (!item?.enabled) this.close()
    else if ('app_revision' in item) {
      if (!sameAccess(item, app)) this.close()
    } else if (!coversGrant(item, app)) {
      // Personal grants are an upper bound, not the online policy revision.
      this.close()
    }
    return items
  }

  async open(parent: BrowserWindow, id: unknown, revision: unknown) {
    if (!this.webSource) throw new AppError('此服务器未获准分发桌面应用。', 'app-incompatible')
    if (typeof id !== 'string' || typeof revision !== 'string' || this.identity.status.offline)
      throw new AppError('请先连接服务器，刷新应用列表。')
    const account = this.identity.account()
    if (this.active && (!(await this.requestClose()) || this.active))
      throw new AppError('已取消切换应用。', 'denied')
    delete this.review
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
      if (!('frontend' in item) || !webManifest(item))
        throw new AppError('此版本没有兼容的桌面页面。', 'app-incompatible')
      if (
        item.id !== id ||
        !item.enabled ||
        item.app_revision !== revision ||
        (previous && !sameAccess(item, previous))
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
    let view: WebContentsView
    try {
      guard()
      view = isolatedView(files)
    } catch (error) {
      controller.abort()
      throw error
    }
    const wc = view.webContents
    const webTicket = randomUUID()
    const handle: WebHandle = { webTicket, title: '', dirty: false }
    const send = (event: WebEvent) => {
      if (!parent.isDestroyed() && !parent.webContents.isDestroyed())
        parent.webContents.send('ear:webEvent', event)
    }
    const valid = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) =>
      !signal.aborted &&
      event.sender === wc &&
      event.senderFrame === wc.mainFrame &&
      wc.getURL() === page
    const closed = () => controller.abort()
    parent.once('closed', closed)
    wc.once('render-process-gone', () => controller.abort('crash'))
    wc.once('destroyed', () => controller.abort('crash'))
    this.active.requestClose = bindWebLifecycle(
      parent,
      view,
      id,
      controller,
      valid,
      (title, dirty) => {
        handle.title = title
        handle.dirty = dirty
        send({ ...handle, kind: 'status' })
      },
      (kind) => send({ webTicket, kind }),
    )
    const ready = new Promise<void>((resolve) => {
      wc.ipc.on('web:ready', (event) => {
        if (valid(event)) resolve()
      })
      signal.addEventListener('abort', () => resolve(), { once: true })
    })
    signal.addEventListener(
      'abort',
      () => {
        parent.off('closed', closed)
        if (!parent.isDestroyed()) parent.contentView.removeChildView(view)
        if (!wc.isDestroyed()) wc.close({ waitForBeforeUnload: false })
        send({
          webTicket,
          kind:
            signal.reason === 'closed'
              ? 'closed'
              : signal.reason === 'crash'
                ? 'crash'
                : signal.reason === 'permission-review'
                  ? 'permission-review'
                  : 'invalidated',
        })
      },
      { once: true },
    )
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
          if (!mayInvoke(current, method)) return deny('permission-denied')
          progress.phase = 'calling'
          const reply = await this.api
            .webInvoke(token, current, method, args, lifetime, binary)
            .catch((error: unknown) => {
              if (error instanceof ApiError && error.webPermission && !lifetime.aborted) {
                check()
                guard()
                this.review = { app: current, hint: error.webPermission, check }
                controller.abort('permission-review')
              }
              throw error
            })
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
      parent.contentView.addChildView(view)
      await Promise.all([wc.loadURL(page), ready])
      guard()
      wc.on('did-start-navigation', (_event, _url, inPlace, main) => {
        if (main && !inPlace) controller.abort()
      })
      this.active.ticket = webTicket
      this.active.layout = (bounds) => place(parent, view, bounds)
      return handle
    } catch {
      controller.abort()
      throw new AppError('应用启动未完成，请重新打开。', 'app-unavailable')
    } finally {
      clearTimeout(timer)
    }
  }
}
