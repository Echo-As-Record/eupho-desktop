import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test'
import { TEST_INSTANCE } from '../../src/contracts/desktop'

type Probe = {
  binaryProbe: {
    open(
      other: boolean,
      userId: number,
      instance: number,
    ): Promise<{ instanceId: string; userId: number; id: string }>
    state: { calls: string[]; writes: number }
    release(): void
  }
}
type Bridge = {
  eupho: { call(method: string, args: unknown, options?: unknown): Promise<unknown> }
}

async function launch(
  run: (
    app: ElectronApplication,
    open: (other?: boolean, userId?: number, instance?: number) => Promise<Page>,
  ) => Promise<void>,
) {
  const app = await electron.launch({
    args: [
      '--user-data-dir=' + test.info().outputPath('runtime-profile'),
      'tests/fixtures/web-binary.mjs',
    ],
  })
  try {
    await app.firstWindow()
    await run(app, async (other = false, userId = 1, instance = 0) => {
      const [web, scope] = await Promise.all([
        app.context().waitForEvent('page'),
        app.evaluate(
          (_electron, { other, userId, instance }) =>
            (globalThis as typeof globalThis & Probe).binaryProbe.open(other, userId, instance),
          { other, userId, instance },
        ),
      ])
      expect(scope).toEqual({
        instanceId: instance === 0 ? TEST_INSTANCE : '01941f29-7c00-7a31-8d92-34a6d38c1e72',
        userId,
        id: other ? 'test.other.main' : 'test.binary.main',
      })
      return web
    })
  } finally {
    await app.close()
  }
}
const state = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as typeof globalThis & Probe).binaryProbe.state)

test('T10 业务主帧限制连接、设备、WebRTC 和子帧，不暴露桌面接口', async () => {
  await launch(async (app, open) => {
    const web = await open()
    const result = await web.evaluate(async () => {
      const permissions = await Promise.all(
        ['geolocation', 'microphone', 'camera'].map(
          async (name) =>
            (await navigator.permissions.query({ name: name as PermissionName })).state,
        ),
      )
      const frame = document.createElement('iframe')
      document.body.append(frame)
      const childBridge =
        !!frame.contentWindow &&
        ('eupho' in frame.contentWindow || 'euphoHost' in frame.contentWindow)
      frame.remove()
      // Use a packaged resource; no test should attempt to contact an external host.
      const fetchBlocked = await fetch('./probe.js').then(
        () => false,
        () => true,
      )
      return {
        permissions,
        childBridge,
        fetchBlocked,
        exposed: [
          'RTCPeerConnection',
          'webkitRTCPeerConnection',
          'WebTransport',
          'ear',
          'require',
          'process',
          'ipcRenderer',
        ].filter((key) => Reflect.get(window, key) !== undefined),
        popup: window.open('about:blank') === null,
      }
    })
    expect(result).toEqual({
      permissions: ['denied', 'denied', 'denied'],
      childBridge: false,
      fetchBlocked: true,
      exposed: [],
      popup: true,
    })
    expect(
      await app.evaluate(({ BrowserWindow, WebContentsView, session }) => {
        const wc = BrowserWindow.getAllWindows()[0]!.contentView.children.find(
          (v) => v instanceof WebContentsView,
        )!.webContents
        return {
          persistent: wc.session.isPersistent(),
          shared: wc.session === session.defaultSession,
          rtc: wc.getWebRTCIPHandlingPolicy(),
        }
      }),
    ).toEqual({ persistent: false, shared: false, rtc: 'disable_non_proxied_udp' })
    expect((await state(app)).calls).toEqual([])
  })
})

test('T06/T10 两实例、两应用和两账号共用相同归档与页面地址，不继承临时存储', async () => {
  await launch(async (app, open) => {
    let previous: Page | undefined
    for (const [other, userId, instance] of [
      [false, 1, 0],
      [true, 1, 0],
      [true, 2, 0],
      [false, 2, 0],
      [false, 2, 1],
      [false, 1, 1],
      [true, 1, 1],
      [true, 2, 1],
      [false, 1, 0],
    ] as const) {
      const web = await open(other, userId, instance)
      if (previous) await expect.poll(() => previous?.isClosed()).toBe(true)
      previous = web
      await expect(web).toHaveURL('eupho-app://bundle/index.html')
      expect(
        await web.evaluate(async () => {
          const before = [
            localStorage.getItem('marker'),
            sessionStorage.getItem('marker'),
            (await indexedDB.databases()).map((db) => db.name),
          ]
          localStorage.setItem('marker', 'synthetic')
          sessionStorage.setItem('marker', 'synthetic')
          await new Promise<void>((resolve, reject) => {
            const request = indexedDB.open('synthetic')
            request.onerror = () => reject(request.error)
            request.onsuccess = () => {
              request.result.close()
              resolve()
            }
          })
          return {
            before,
            after: [
              localStorage.getItem('marker'),
              sessionStorage.getItem('marker'),
              (await indexedDB.databases()).map((db) => db.name),
            ],
          }
        }),
      ).toEqual({ before: [null, null, []], after: ['synthetic', 'synthetic', ['synthetic']] })
    }
    expect((await state(app)).calls).toEqual([])
  })
})

test('T11 写入后响应中断或复核失败均为未知，业务拒绝须复核且不能触发平台动作', async () => {
  await launch(async (app, open) => {
    const web = await open()
    const call = (mode: string, binary = false) =>
      web.evaluate(
        async ({ mode, binary }) => {
          const { eupho } = window as unknown as Bridge
          try {
            return await eupho.call(
              binary ? 'thumbnail' : 'write',
              { mode, ...(mode === 'invalid' && { number: NaN }) },
              binary ? { responseType: 'blob' } : {},
            )
          } catch (error) {
            if (!(error instanceof Error)) throw error
            return { ...error, message: error.message }
          }
        },
        { mode, binary },
      )
    const platform = { source: 'platform', message: '应用请求未完成。' }
    const invalid = { ...platform, code: 'invalid-arguments', execution: 'not_started' }
    const unknown = { ...platform, code: 'request-failed', execution: 'unknown' }
    const rejected = {
      source: 'app',
      code: 'item.locked',
      message: '合成条目已锁定',
      details: { position: 1 },
    }
    expect(await call('invalid')).toEqual(invalid)
    expect(await call('validation')).toEqual(invalid)
    expect(await call('rejected')).toEqual(rejected)
    expect(await call('rejected', true)).toEqual(rejected)
    expect(await call('ambiguous')).toEqual(unknown)
    expect(await call('interrupted')).toEqual(unknown)
    expect(await call('late-validation')).toEqual(unknown)
    expect(await call('accepted')).toEqual({ stage: 'queued' })
    await expect(call('stale')).rejects.toThrow()
    await expect.poll(() => web.isClosed()).toBe(true)
    expect(await state(app)).toMatchObject({
      writes: 3,
      calls: [
        'validation',
        'rejected',
        'rejected',
        'ambiguous',
        'interrupted',
        'late-validation',
        'accepted',
        'stale',
      ],
    })
  })
})

test('T11 后发先回不串请求，旧页面迟到响应不进入新页面', async () => {
  await launch(async (app, open) => {
    const first = await open()
    const view = (page: Page, mode: string) =>
      page.evaluate((mode) => (window as unknown as Bridge).eupho.call('view', { mode }), mode)
    const slow = view(first, 'slow')
    await expect.poll(async () => (await state(app)).calls).toEqual(['slow'])
    expect(await view(first, 'fast')).toEqual({ mode: 'fast' })
    const release = () =>
      app.evaluate(() => (globalThis as typeof globalThis & Probe).binaryProbe.release())
    await release()
    expect(await slow).toEqual({ mode: 'slow' })
    const old = expect(view(first, 'slow')).rejects.toThrow()
    await expect.poll(async () => (await state(app)).calls).toEqual(['slow', 'fast', 'slow'])
    const next = await open()
    await old
    await release()
    expect(await view(next, 'new')).toEqual({ mode: 'new' })
    expect((await state(app)).calls).toEqual(['slow', 'fast', 'slow', 'new'])
  })
})
