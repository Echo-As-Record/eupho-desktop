import { existsSync } from 'node:fs'
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test'

type Probe = {
  webProbe: {
    calls: unknown[]
    fault: string
    downloads: number
    revokeRecords(): void
    allow: boolean
    ready: number
    discard: boolean
    prompts: unknown[]
  }
}
type Lifecycle = {
  eupho: EventTarget & { setTitle(title: string): void; setDirty(value: boolean): void }
}
async function launch(run: (page: Page, app: ElectronApplication) => Promise<void>) {
  const app = await electron.launch({
    args: [
      '--user-data-dir=' + test.info().outputPath('web-profile'),
      'tests/fixtures/desktop.mjs',
    ],
    env: { ...process.env, EAR_FAKE_STATE: 'web' },
  })
  try {
    const page = await app.firstWindow()
    await page.getByLabel('用户名').fill('test_user')
    await page.getByLabel('密码', { exact: true }).fill('synthetic-only')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await page.getByRole('button', { name: '添加应用', exact: true }).click()
    await run(page, app)
  } finally {
    await app
      .evaluate(() => {
        ;(globalThis as typeof globalThis & Probe).webProbe.discard = true
      })
      .catch(() => undefined)
    await app.close()
  }
}
const calls = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as typeof globalThis & Probe).webProbe.calls)
const card = (page: Page, title: string) => page.getByRole('article').filter({ hasText: title })
async function open(page: Page, app: ElectronApplication, title: string) {
  const [web] = await Promise.all([
    app.waitForEvent('window', { timeout: 12000 }),
    card(page, title).getByRole('button', { name: '打开', exact: true }).click(),
  ])
  await expect(web).toHaveURL('eupho-app://bundle/index.html')
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().some(
          (w) => w.isVisible() && w.webContents.getURL().startsWith('eupho-app:'),
        ),
      ),
    )
    .toBe(true)
  return web
}

test('dev0-3 空模板：拒绝错摘要，隔离窗口仅 ready，不探测业务；退出销毁', async () => {
  await launch(async (page, app) => {
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & Probe).webProbe.fault = 'hash'
    })
    await card(page, '空白应用').getByRole('button', { name: '打开', exact: true }).click()
    await expect(page.getByText('应用资源包不完整或校验失败。')).toBeVisible()
    expect(app.windows()).toHaveLength(1)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & Probe).webProbe.fault = ''
    })
    const web = await open(page, app, '空白应用')
    expect(await app.evaluate(() => (globalThis as typeof globalThis & Probe).webProbe.ready)).toBe(
      1,
    )
    expect(
      await web.evaluate(async () => {
        const bridge = (
          window as unknown as {
            eupho: {
              runtime: unknown
              call(method: string, args?: unknown, options?: unknown): Promise<unknown>
            }
          }
        ).eupho
        return {
          runtime: bridge.runtime,
          exposed: ['ear', 'require', 'process', 'ipcRenderer'].filter((k) => k in window),
          code: await bridge.call('hello').catch((e) => e.code),
          send: await bridge.call('hello', {}, { body: new Blob() }).catch((e) => e.code),
          popup: window.open('about:blank') === null,
        }
      }),
    ).toEqual({
      runtime: { platform: 'desktop', version: '1.0', storage: 'temporary' },
      exposed: [],
      code: 'method-not-exported',
      send: 'unsupported-operation',
      popup: true,
    })
    expect(await calls(app)).toEqual([])
    expect(await page.evaluate(() => window.ear.logout(true))).toMatchObject({ ok: true })
    await expect.poll(() => web.isClosed()).toBe(true)
  })
})

const fault = (app: ElectronApplication, mode: string) =>
  app.evaluate((_electron, value) => {
    ;(globalThis as typeof globalThis & Probe).webProbe.fault = value
  }, mode)
const downloads = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as typeof globalThis & Probe).webProbe.downloads)
const refresh = (page: Page) => page.getByRole('button', { name: '刷新', exact: true }).click()
const oldOpen = (page: Page) =>
  page.evaluate(() => window.ear.appOpen('example.blank.main', 'a'.repeat(64)))

test('T05 取消移除保留未保存页面和窗口存储', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    await web.evaluate(() => {
      localStorage.setItem('draft', 'synthetic')
      ;(window as unknown as Lifecycle).eupho.setDirty(true)
    })
    await expect.poll(() => nativeTitle(app)).toContain('未保存')
    const row = card(page, '空白应用')
    await row.getByRole('button', { name: '详情与权限' }).click()
    await row.getByRole('button', { name: '移除应用' }).click()
    await expect(page.getByText('已取消。', { exact: true })).toBeVisible()
    await expect(row.getByRole('button', { name: '移除应用' })).toBeEnabled()
    expect(web.isClosed()).toBe(false)
    expect(await web.evaluate(() => localStorage.getItem('draft'))).toBe('synthetic')
    expect(await downloads(app)).toBe(1)
  })
})

test('T05 目录故障本身不关窗，但个人授权已移除时仍须清屏', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    await fault(app, 'catalog')
    await refresh(page)
    await expect(page.getByRole('alert')).toContainText('应用加载失败')
    await expect(page.getByRole('heading', { name: /其他应用授权/ })).toBeVisible()
    await expect(card(page, 'example.blank.main')).toBeVisible()
    expect(web.isClosed()).toBe(false)
    await fault(app, 'catalog-revoked')
    await refresh(page)
    await expect(card(page, 'example.blank.main')).toHaveCount(0)
    await expect.poll(() => web.isClosed(), { timeout: 2000 }).toBe(true)
  })
})

test('T06 同修订换包关闭旧窗，保留移除入口；不兼容的 desktop 不回退到 default', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    const row = card(page, '空白应用')
    await fault(app, 'unverified')
    await refresh(page)
    await expect(row).toContainText('未通过桌面端核验')
    await expect.poll(() => web.isClosed()).toBe(true)
    await expect(row.getByRole('button', { name: '打开' })).toBeDisabled()
    await row.getByRole('button', { name: '详情与权限' }).click()
    await expect(row.getByRole('button', { name: '移除应用' })).toBeEnabled()
    expect(await oldOpen(page)).toMatchObject({ ok: false, code: 'app-incompatible' })
    await fault(app, 'runtime')
    await refresh(page)
    await expect(row).toContainText('没有兼容的桌面页面')
    await expect(row.getByRole('button', { name: '添加到侧栏' })).toBeDisabled()
    expect(await oldOpen(page)).toMatchObject({ ok: false, code: 'app-incompatible' })
    expect(await downloads(app)).toBe(1)
  })
})

test('T06 卸载后同 ID 重装拒绝旧修订，手动重开才重新下载且不继承存储', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    await web.evaluate(() => localStorage.setItem('old', 'yes'))
    await fault(app, 'removed')
    await refresh(page)
    await expect.poll(() => web.isClosed()).toBe(true)
    await expect(card(page, '空白应用')).toHaveCount(0)
    await fault(app, 'reinstalled')
    await refresh(page)
    await expect(card(page, '空白应用').getByRole('button', { name: '打开' })).toBeEnabled()
    expect(await oldOpen(page)).toMatchObject({ ok: false, code: 'app-changed' })
    expect(await downloads(app)).toBe(1)
    const next = await open(page, app, '空白应用')
    expect(await next.evaluate(() => localStorage.getItem('old'))).toBeNull()
    expect(await downloads(app)).toBe(2)
  })
})

test('目录和下载失败可手动恢复，下载期间授权或应用修订变化均不启动', async () => {
  await launch(async (page, app) => {
    const button = card(page, '空白应用').getByRole('button', { name: '打开' })
    await expect(button).toBeEnabled()
    await fault(app, 'catalog')
    await refresh(page)
    await expect(page.getByRole('alert')).toContainText('应用加载失败，请检查网络或服务器后刷新。')
    await fault(app, 'unavailable')
    await refresh(page)
    await button.click()
    await expect(page.getByText('应用服务暂不可用，请稍后刷新再试。')).toBeVisible()
    for (const change of ['policy', 'update']) {
      await fault(app, change)
      await button.click()
      await expect(page.getByText('应用或授权已变化，请刷新后重新打开。')).toBeVisible()
      await expect(button).toBeEnabled()
    }
    expect(await downloads(app)).toBe(3)
    expect(app.windows()).toHaveLength(1)
    expect(await app.evaluate(() => (globalThis as typeof globalThis & Probe).webProbe.ready)).toBe(
      0,
    )
  })
})

const prompts = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as typeof globalThis & Probe).webProbe.prompts)
const nativeTitle = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.getParentWindow())
      ?.getTitle(),
  )

// DevTools keyboard injection bypasses Electron's before-input-event.
function shortcut(app: ElectronApplication, command: 'back' | '=' | '0') {
  return app.evaluate(({ BrowserWindow }, command) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.getParentWindow())!
    win.focus()
    const mac = process.platform === 'darwin'
    const keyCode = command === 'back' ? (mac ? '[' : 'Left') : command
    const modifier = mac ? 'meta' : command === 'back' ? 'alt' : 'control'
    for (const type of ['keyDown', 'keyUp'] as const)
      win.webContents.sendInputEvent({ type, keyCode, modifiers: [modifier] })
  }, command)
}

test('T09 主题变量先于事件更新，缩放与中文输入不重载页面', async () => {
  await launch(async (page, app) => {
    expect(await page.evaluate(() => window.ear.setTheme('light'))).toMatchObject({ ok: true })
    const web = await open(page, app, '空白应用')
    // Clear Playwright's default light emulation so Electron controls the media query.
    await web.emulateMedia({ colorScheme: null })
    await web.evaluate(() => {
      const { eupho } = window as unknown as Lifecycle
      const field = document.createElement('input')
      document.body.append(field)
      eupho.addEventListener('themechange', () => {
        const style = getComputedStyle(document.documentElement)
        field.dataset.theme =
          style.colorScheme + ':' + style.getPropertyValue('--eupho-color-background').trim()
      })
    })
    const input = web.getByRole('textbox')
    await input.focus()
    await web.keyboard.insertText('中文输入测试')
    const zoom = () =>
      app.evaluate(({ BrowserWindow }) =>
        Math.round(
          BrowserWindow.getAllWindows()
            .find((w) => w.getParentWindow())!
            .webContents.getZoomFactor() * 100,
        ),
      )
    await shortcut(app, '=')
    await expect.poll(zoom).toBe(110)
    for (const source of ['dark', 'light'] as const) {
      expect(await page.evaluate((source) => window.ear.setTheme(source), source)).toMatchObject({
        ok: true,
      })
      await expect
        .poll(() => web.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches))
        .toBe(source === 'dark')
      await expect(input).toHaveAttribute(
        'data-theme',
        source === 'dark' ? 'dark:#1b1c20' : 'light:#fff',
      )
      await expect(input).toHaveValue('中文输入测试')
    }
    await shortcut(app, '0')
    await expect.poll(zoom).toBe(100)
    expect(await calls(app)).toEqual([])
    expect(await app.evaluate(() => (globalThis as typeof globalThis & Probe).webProbe.ready)).toBe(
      1,
    )
  })
})

test('T09 返回先交给页面，未保存由宿主确认，取消保留，清除后正常关闭', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    await web.evaluate(() => {
      const { eupho } = window as unknown as Lifecycle
      eupho.setTitle('编辑页')
      eupho.setTitle('忽略\n伪标题')
      document.title = '页面不能替换应用身份'
      eupho.setDirty(true)
      eupho.addEventListener(
        'backrequest',
        (event) => {
          event.preventDefault()
          document.body.dataset.back = String(event.defaultPrevented)
        },
        { once: true },
      )
      eupho.addEventListener('beforeclose', (event) => {
        event.preventDefault()
        document.body.dataset.close = String(event.defaultPrevented)
      })
    })
    await expect.poll(() => nativeTitle(app)).toBe('example.blank.main · Eupho · 未保存 — 编辑页')
    await shortcut(app, 'back')
    await expect(web.locator('body')).toHaveAttribute('data-back', 'true')
    expect(await prompts(app)).toEqual([])
    await shortcut(app, 'back')
    await expect.poll(() => prompts(app)).toEqual([['放弃更改并关闭', 0, 0]])
    await expect(web.locator('body')).toHaveAttribute('data-close', 'false')
    await web.evaluate(() => (window as unknown as Lifecycle).eupho.setDirty(false))
    await expect.poll(() => nativeTitle(app)).toBe('example.blank.main · Eupho — 编辑页')
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => w.getParentWindow())!
        .close(),
    )
    await expect.poll(() => web.isClosed()).toBe(true)
    expect(await prompts(app)).toHaveLength(1)
    expect(await calls(app)).toEqual([])
  })
})

test('T09 主窗关闭、退出和替换保护编辑中页面；显式放弃与退出账号分开处理', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    await web.evaluate(() => (window as unknown as Lifecycle).eupho.setDirty(true))
    await expect.poll(() => nativeTitle(app)).toContain('未保存')
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => !w.getParentWindow())!
        .close(),
    )
    await expect.poll(() => prompts(app)).toHaveLength(1)
    await app.evaluate(({ app }) => app.quit())
    await expect.poll(() => prompts(app)).toHaveLength(2)
    await card(page, '空白应用').getByRole('button', { name: '打开', exact: true }).click()
    await expect(page.getByText('已取消打开新窗口。')).toBeVisible()
    expect(web.isClosed()).toBe(false)
    expect(await prompts(app)).toHaveLength(3)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & Probe).webProbe.discard = true
    })
    const replacement = await open(page, app, '空白应用')
    await expect.poll(() => web.isClosed()).toBe(true)
    expect(await prompts(app)).toHaveLength(4)
    await replacement.evaluate(() => (window as unknown as Lifecycle).eupho.setDirty(true))
    await expect.poll(() => nativeTitle(app)).toContain('未保存')
    expect(await page.evaluate(() => window.ear.logout(true))).toMatchObject({ ok: true })
    await expect.poll(() => replacement.isClosed()).toBe(true)
    expect(await prompts(app)).toHaveLength(4)
    expect(await calls(app)).toEqual([])
  })
})

test('T09 关闭回执丢失时合并重复请求，允许等待或强制关闭，渲染进程丢失后可重开', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((w) => w.getParentWindow())!
      // Simulate a lost renderer acknowledgement without blocking a real process.
      win.webContents.ipc.removeAllListeners('web:ack')
      win.close()
      win.close()
    })
    await expect.poll(() => prompts(app)).toEqual([['强制关闭', 0, 0]])
    expect(web.isClosed()).toBe(false)
    await app.evaluate(({ BrowserWindow }) => {
      ;(globalThis as typeof globalThis & Probe).webProbe.discard = true
      BrowserWindow.getAllWindows()
        .find((w) => w.getParentWindow())!
        .close()
    })
    await expect.poll(() => web.isClosed()).toBe(true)
    expect(await prompts(app)).toHaveLength(2)
    const lost = await open(page, app, '空白应用')
    await lost.evaluate(() => (window as unknown as Lifecycle).eupho.setDirty(true))
    await expect.poll(() => nativeTitle(app)).toContain('未保存')
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((w) => w.getParentWindow())!
        .webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
    })
    await expect.poll(() => lost.isClosed()).toBe(true)
    await open(page, app, '空白应用')
    expect(await nativeTitle(app)).not.toContain('未保存')
    expect(await prompts(app)).toHaveLength(2)
    expect(await calls(app)).toEqual([])
  })
})

const recordsZip = '.cache/05a554a26b066abdb8e5cb6be0b3899bd57596b65b428d1c8f91804657766c23.zip'
test('T05 Records 取消撤权保留页面；目录故障期间个人授权缩减仍关窗', async () => {
  test.skip(!existsSync(recordsZip), '需要本地固定 Records ZIP，不在 CI 下载应用')
  await launch(async (page, app) => {
    const row = card(page, 'Eupho 记录')
    await row.getByRole('button', { name: '详情与权限' }).click()
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & Probe).webProbe.allow = true
    })
    await row.getByRole('button', { name: '允许读取记录' }).click()
    await expect(row.getByRole('button', { name: '撤回授权' })).toBeEnabled()
    const web = await open(page, app, 'Eupho 记录')
    await expect(web.getByText('第一条合成记录')).toBeVisible()
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & Probe).webProbe.allow = false
    })
    await row.getByRole('button', { name: '撤回授权' }).click()
    await expect(page.getByText('已取消。', { exact: true })).toBeVisible()
    await expect(row.getByRole('button', { name: '撤回授权' })).toBeEnabled()
    expect(web.isClosed()).toBe(false)
    await app.evaluate(() => (globalThis as typeof globalThis & Probe).webProbe.revokeRecords())
    await fault(app, 'catalog')
    await refresh(page)
    await expect(page.getByText('已取消。', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('alert')).toContainText('应用加载失败')
    await expect.poll(() => web.isClosed()).toBe(true)
    expect(await calls(app)).toHaveLength(1)
  })
})

test('Records #1 固定归档：拒绝、主动授权、翻页、按日读取及撤权清屏', async () => {
  test.skip(!existsSync(recordsZip), '需要本地固定 Records ZIP，不在 CI 下载应用')
  await launch(async (page, app) => {
    const title = 'Eupho 记录'
    const denied = await open(page, app, title)
    await expect(denied.getByRole('status')).toContainText('无法访问记录')
    expect(await calls(app)).toEqual([])
    const row = card(page, title)
    await row.getByRole('button', { name: '详情与权限' }).click()
    await row.getByRole('button', { name: '允许读取记录' }).click()
    await expect(page.getByText('已取消。', { exact: true })).toBeVisible()
    await expect(row.getByRole('button', { name: '允许读取记录' })).toBeEnabled()
    expect(denied.isClosed()).toBe(false)
    expect(await calls(app)).toEqual([])
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & Probe).webProbe.allow = true
    })
    await row.getByRole('button', { name: '允许读取记录' }).click()
    await expect(row.getByRole('button', { name: '撤回授权' })).toBeVisible()
    await expect.poll(() => denied.isClosed()).toBe(true)
    const web = await open(page, app, title)
    await expect(web.getByText('第一条合成记录')).toBeVisible()
    await web.getByRole('button', { name: '加载更早的记录' }).click()
    await expect(web.getByText('更早的合成记录')).toBeVisible()
    await web.getByRole('button', { name: '今天', exact: true }).click()
    await expect(web.getByText('第一条合成记录')).toBeVisible()
    const requests = await calls(app)
    expect(requests).toHaveLength(3)
    expect(requests[0]).toMatchObject({ method: 'browse', arguments: {} })
    expect(requests[1]).toEqual({
      app_id: 'eupho.records.main',
      app_revision: 'b'.repeat(64),
      method: 'browse',
      arguments: { cursor: 'page2' },
    })
    expect(requests[2]).toMatchObject({
      arguments: { start: expect.any(String), end: expect.any(String) },
    })
    await app.evaluate(() => (globalThis as typeof globalThis & Probe).webProbe.revokeRecords())
    await refresh(page)
    await expect.poll(() => web.isClosed()).toBe(true)
    await row.getByRole('button', { name: '允许读取记录' }).click()
    await expect(row.getByRole('button', { name: '撤回授权' })).toBeEnabled()
    const reopened = await open(page, app, title)
    await expect(reopened.getByText('第一条合成记录')).toBeVisible()
    await row.getByRole('button', { name: '撤回授权' }).click()
    await expect.poll(() => reopened.isClosed()).toBe(true)
    await expect(row.getByRole('button', { name: '允许读取记录' })).toBeVisible()
  })
})
