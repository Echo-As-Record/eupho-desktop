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
    upgradeRecords(): void
    useActivities(): void
    allow: boolean
    ready: number
    discard: boolean
    prompts: unknown[]
  }
}
type Lifecycle = {
  eupho: EventTarget & { setTitle(title: string): void; setDirty(value: boolean): void }
}
async function launch(
  run: (page: Page, app: ElectronApplication) => Promise<void>,
  custom = false,
) {
  const app = await electron.launch({
    args: [
      ...(process.platform === 'win32' ? ['--force-device-scale-factor=1'] : []),
      '--user-data-dir=' + test.info().outputPath('web-profile'),
      'tests/fixtures/desktop.mjs',
    ],
    env: { ...process.env, EAR_FAKE_STATE: 'web' },
  })
  try {
    const page = await app.firstWindow()
    if (custom) {
      await button(page, '更换服务器').click()
      await page.getByLabel('服务器地址').fill('https://desktop-test.invalid')
      await button(page, '检查服务器').click()
      await button(page, '确认切换').click()
      await expect(page.getByText('服务器已切换，请登录。')).toBeVisible()
    }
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
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const surface = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow, WebContentsView }) => {
    const windows = BrowserWindow.getAllWindows()
    const views = windows[0]!.contentView.children.filter((v) => v instanceof WebContentsView)
    return {
      windows: windows.length,
      count: views.length,
      visible: views[0]?.getVisible(),
      bounds: views[0]?.getBounds(),
    }
  })
async function open(
  page: Page,
  app: ElectronApplication,
  title: string,
  trigger = card(page, title).getByRole('button', { name: '打开', exact: true }),
) {
  const [web] = await Promise.all([
    app.context().waitForEvent('page', { timeout: 12000 }),
    trigger.click(),
  ])
  await expect(web).toHaveURL('eupho-app://bundle/index.html')
  await expect.poll(() => surface(app)).toMatchObject({ windows: 1, count: 1, visible: true })
  await expect(button(page, title)).toHaveAttribute('aria-current', 'page')
  return web
}

test('dev0-3 空模板：拒绝错摘要，隔离视图仅 ready，不探测业务；退出销毁', async () => {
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
    const web = await open(page, app, '空白应用', button(page, '重新加载'))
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
async function webAction(page: Page, name: string) {
  await button(page, '应用菜单').click()
  await button(page, name).click()
}
const oldOpen = (page: Page) =>
  page.evaluate(() => window.ear.appOpen('example.blank.main', 'a'.repeat(64)))

test('自定义 dev0-3 实例可登录，但不能分发已知应用或扩权', async () => {
  await launch(async (page, app) => {
    const row = card(page, '空白应用')
    await expect(row).toContainText('此服务器未获准分发桌面应用')
    await expect(row.getByRole('button', { name: '打开' })).toBeDisabled()
    const denied = { ok: false, code: 'app-incompatible' }
    expect(await oldOpen(page)).toMatchObject(denied)
    expect(
      await page.evaluate(() =>
        window.ear.appChange('eupho.records.main', 'b'.repeat(64), '1'.repeat(64), {
          allow: 'records.read',
        }),
      ),
    ).toMatchObject(denied)
    expect(await downloads(app)).toBe(0)
    expect(await surface(app)).toMatchObject({ count: 0 })
  }, true)
})

test('T05 取消移除保留未保存页面和临时存储', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    await web.evaluate(() => {
      localStorage.setItem('draft', 'synthetic')
      ;(window as unknown as Lifecycle).eupho.setDirty(true)
    })
    await expect.poll(() => appTitle(page)).toContain('未保存')
    const row = card(page, '空白应用')
    await webAction(page, '详情与权限')
    await row.getByRole('button', { name: '移除应用' }).click()
    await expect(page.getByText('已取消。', { exact: true })).toBeVisible()
    await expect(row.getByRole('button', { name: '移除应用' })).toBeEnabled()
    expect(web.isClosed()).toBe(false)
    expect(await web.evaluate(() => localStorage.getItem('draft'))).toBe('synthetic')
    expect(await downloads(app)).toBe(1)
  })
})

test('T05 目录故障本身不关闭页面，但个人授权已移除时仍须清屏', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    await webAction(page, '详情与权限')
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

test('T06 同修订换包关闭旧页面，保留移除入口；不兼容的 desktop 不回退到 default', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    const row = card(page, '空白应用')
    await fault(app, 'changed-hash')
    await webAction(page, '刷新应用信息与权限')
    await expect.poll(() => web.isClosed()).toBe(true)
    await expect(row.getByRole('button', { name: '打开' })).toBeEnabled()
    await expect(row.getByRole('button', { name: '移除应用' })).toBeEnabled()
    expect(await downloads(app)).toBe(1)
    expect(await oldOpen(page)).toMatchObject({ ok: false, code: 'integrity' })
    expect(await downloads(app)).toBe(2)
    expect(await surface(app)).toMatchObject({ windows: 1, count: 0 })
    await fault(app, 'runtime')
    await refresh(page)
    await expect(row).toContainText('没有兼容的桌面页面')
    await expect(row.getByRole('button', { name: '添加到侧栏' })).toBeDisabled()
    expect(await oldOpen(page)).toMatchObject({ ok: false, code: 'app-incompatible' })
    expect(await downloads(app)).toBe(2)
  })
})

test('T06 卸载后同 ID 重装拒绝旧修订，手动重开才重新下载且不继承存储', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    await web.evaluate(() => localStorage.setItem('old', 'yes'))
    await fault(app, 'removed')
    await webAction(page, '刷新应用信息与权限')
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
    const start = card(page, '空白应用').getByRole('button', { name: '打开' })
    await expect(start).toBeEnabled()
    await fault(app, 'catalog')
    await refresh(page)
    await expect(page.getByRole('alert')).toContainText('应用加载失败，请检查网络或服务器后刷新。')
    await fault(app, 'unavailable')
    await refresh(page)
    await start.click()
    await expect(page.getByText('应用服务暂不可用，请稍后刷新再试。')).toBeVisible()
    for (const change of ['policy', 'update']) {
      await fault(app, change)
      await button(page, '重新加载').click()
      await expect(page.getByText('应用或授权已变化，请刷新后重新打开。')).toBeVisible()
      await expect(button(page, '重新加载')).toBeEnabled()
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
const appTitle = (page: Page) => page.locator('.web-link .app-link').getAttribute('title')

// DevTools keyboard injection bypasses Electron's before-input-event.
function shortcut(app: ElectronApplication, command: 'back' | '=' | '0' | 'k' | 'F6') {
  return app.evaluate(({ BrowserWindow, WebContentsView }, command) => {
    const win = BrowserWindow.getAllWindows()[0]!
    const wc = win.contentView.children.find((v) => v instanceof WebContentsView)!.webContents
    win.focus()
    wc.focus()
    const mac = process.platform === 'darwin'
    const keyCode = command === 'back' ? (mac ? '[' : 'Left') : command
    const modifier = mac ? 'meta' : command === 'back' ? 'alt' : 'control'
    for (const type of ['keyDown', 'keyUp'] as const)
      wc.sendInputEvent({ type, keyCode, modifiers: command === 'F6' ? [] : [modifier] })
  }, command)
}

test('T09 单一主窗口：视图跟随侧栏和窗口，搜索、设置、账号菜单不被遮挡', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    const fits = async () => {
      const slot = await page.locator('.web-surface').boundingBox()
      const { bounds } = await surface(app)
      return (
        !!slot &&
        !!bounds &&
        Math.abs(slot.x - bounds.x) < 1 &&
        Math.abs(slot.y - bounds.y) < 1 &&
        Math.abs(slot.width - bounds.width) < 2 &&
        Math.abs(slot.height - bounds.height) < 2
      )
    }
    await expect.poll(fits).toBe(true)
    const initial = (await surface(app)).bounds!
    await expect(page.locator('.page > header')).toHaveCount(0)
    if (process.platform === 'win32') expect(initial.y).toBeGreaterThanOrEqual(44)
    else expect(initial.y).toBe(0)
    expect(await page.evaluate(() => window.ear.webLayout('stale', null))).toEqual({
      ok: true,
      value: false,
    })
    expect(await page.evaluate(() => window.ear.webLeave('stale'))).toEqual({
      ok: true,
      value: false,
    })
    expect(await surface(app)).toMatchObject({ visible: true, bounds: initial })
    await button(page, '收起侧栏').click()
    await expect.poll(async () => (await surface(app)).bounds!.width).toBeGreaterThan(initial.width)
    await expect.poll(fits).toBe(true)
    await expect(button(page, '应用菜单')).toBeInViewport()
    await shortcut(app, 'F6')
    const menu = page.getByRole('dialog', { name: '应用菜单' })
    await expect(menu).toContainText('example.blank.main')
    await expect.poll(() => surface(app)).toMatchObject({ visible: false })
    await page.keyboard.press('Escape')
    await expect.poll(() => surface(app)).toMatchObject({ visible: true })
    await button(page, '应用菜单').focus()
    await page.keyboard.press('Enter')
    await expect(menu).toBeVisible()
    await button(page, '详情与权限').click()
    await expect(card(page, '空白应用')).toBeVisible()
    await button(page, '返回应用').click()
    await expect.poll(() => surface(app)).toMatchObject({ visible: true })
    await button(page, '展开侧栏').click()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(840, 660))
    await expect.poll(async () => (await surface(app)).bounds!.width).toBeLessThan(initial.width)
    await expect.poll(fits).toBe(true)
    for (const name of ['搜索', '设置', '账号菜单']) {
      if (name === '搜索') {
        await shortcut(app, 'k')
        await expect(page.getByRole('combobox')).toBeFocused()
      } else await button(page, name).click()
      await expect.poll(() => surface(app)).toMatchObject({ visible: false })
      await page.keyboard.press('Escape')
      await expect.poll(() => surface(app)).toMatchObject({ visible: true })
    }
    expect(web.isClosed()).toBe(false)
    expect(await app.evaluate(() => (globalThis as typeof globalThis & Probe).webProbe.ready)).toBe(
      1,
    )
    await button(page, '资料库').click()
    await expect.poll(() => surface(app)).toMatchObject({ windows: 1, count: 0 })
  })
})

test('T09 目录故障保留应用菜单；重新加载先保护编辑，再重新校验并隔离存储', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    await web.evaluate(() => {
      localStorage.setItem('old', 'draft')
      ;(window as unknown as Lifecycle).eupho.setDirty(true)
    })
    await expect(page.locator('.dirty-mark')).toBeVisible()
    await fault(app, 'catalog')
    await webAction(page, '刷新应用信息与权限')
    await expect(page.getByRole('alert')).toContainText('应用加载失败')
    await webAction(page, '重新加载应用')
    await expect.poll(() => prompts(app)).toEqual([['放弃更改并关闭', 0, 0]])
    expect(await downloads(app)).toBe(1)
    expect(await web.evaluate(() => localStorage.getItem('old'))).toBe('draft')
    await fault(app, '')
    await webAction(page, '刷新应用信息与权限')
    await expect(page.getByRole('alert')).toHaveCount(0)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & Probe).webProbe.discard = true
    })
    await button(page, '应用菜单').click()
    const next = await open(page, app, '空白应用', button(page, '重新加载应用'))
    expect(web.isClosed()).toBe(true)
    expect(await downloads(app)).toBe(2)
    expect(await next.evaluate(() => localStorage.getItem('old'))).toBeNull()
    expect(await calls(app)).toEqual([])
  })
})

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
        field.dataset.theme = [
          style.colorScheme,
          matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
          style.getPropertyValue('--eupho-color-background').trim(),
          style.getPropertyValue('--eupho-color-text').trim(),
        ].join(':')
      })
    })
    const input = web.getByRole('textbox')
    await input.focus()
    await web.keyboard.insertText('中文输入测试')
    const zoom = () =>
      app.evaluate(({ BrowserWindow, WebContentsView }) =>
        Math.round(
          BrowserWindow.getAllWindows()[0]!
            .contentView.children.find((v) => v instanceof WebContentsView)!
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
        source === 'dark' ? 'dark:dark:#1b1c20:#f0f1f3' : 'light:light:#fff:#23262c',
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
    await expect.poll(() => appTitle(page)).toBe('空白应用 · 未保存 — 编辑页')
    await shortcut(app, 'back')
    await expect(web.locator('body')).toHaveAttribute('data-back', 'true')
    expect(await prompts(app)).toEqual([])
    await shortcut(app, 'back')
    await expect.poll(() => prompts(app)).toEqual([['放弃更改并关闭', 0, 0]])
    await expect(web.locator('body')).toHaveAttribute('data-close', 'false')
    await web.evaluate(() => (window as unknown as Lifecycle).eupho.setDirty(false))
    await expect.poll(() => appTitle(page)).toBe('空白应用 — 编辑页')
    await webAction(page, '返回应用目录')
    await expect.poll(() => web.isClosed()).toBe(true)
    expect(await prompts(app)).toHaveLength(1)
    expect(await calls(app)).toEqual([])
  })
})

test('T09 主窗关闭、退出和替换保护编辑中页面；显式放弃与退出账号分开处理', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    await web.evaluate(() => (window as unknown as Lifecycle).eupho.setDirty(true))
    await expect.poll(() => appTitle(page)).toContain('未保存')
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((w) => !w.getParentWindow())!
        .close(),
    )
    await expect.poll(() => prompts(app)).toHaveLength(1)
    await app.evaluate(({ app }) => app.quit())
    await expect.poll(() => prompts(app)).toHaveLength(2)
    await button(page, '资料库').click()
    await expect.poll(() => prompts(app)).toHaveLength(3)
    expect(web.isClosed()).toBe(false)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & Probe).webProbe.discard = true
    })
    await button(page, '资料库').click()
    await expect.poll(() => web.isClosed()).toBe(true)
    expect(await prompts(app)).toHaveLength(4)
    const replacement = await open(page, app, '空白应用', button(page, '空白应用'))
    await replacement.evaluate(() => (window as unknown as Lifecycle).eupho.setDirty(true))
    await expect.poll(() => appTitle(page)).toContain('未保存')
    expect(await page.evaluate(() => window.ear.logout(true))).toMatchObject({ ok: true })
    await expect.poll(() => replacement.isClosed()).toBe(true)
    expect(await prompts(app)).toHaveLength(4)
    expect(await calls(app)).toEqual([])
  })
})

test('T09 关闭回执丢失时合并重复请求，允许等待或强制关闭，渲染进程丢失后可重开', async () => {
  await launch(async (page, app) => {
    const web = await open(page, app, '空白应用')
    await app.evaluate(({ BrowserWindow, WebContentsView }) => {
      const win = BrowserWindow.getAllWindows()[0]!.contentView.children.find(
        (v) => v instanceof WebContentsView,
      )!
      // Simulate a lost renderer acknowledgement without blocking a real process.
      win.webContents.ipc.removeAllListeners('web:ack')
    })
    await button(page, '应用菜单').click()
    const back = button(page, '返回应用目录')
    await back.evaluate((node: HTMLButtonElement) => {
      node.click()
      node.click()
    })
    await expect.poll(() => prompts(app)).toEqual([['强制关闭', 0, 0]])
    expect(web.isClosed()).toBe(false)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & Probe).webProbe.discard = true
    })
    await webAction(page, '返回应用目录')
    await expect.poll(() => web.isClosed()).toBe(true)
    expect(await prompts(app)).toHaveLength(2)
    const lost = await open(page, app, '空白应用')
    await lost.evaluate(() => (window as unknown as Lifecycle).eupho.setDirty(true))
    await expect.poll(() => appTitle(page)).toContain('未保存')
    await app.evaluate(({ BrowserWindow, WebContentsView }) => {
      BrowserWindow.getAllWindows()[0]!
        .contentView.children.find((v) => v instanceof WebContentsView)!
        .webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
    })
    await expect.poll(() => lost.isClosed()).toBe(true)
    await expect(page.getByText('应用页面意外关闭，请重新加载。')).toBeVisible()
    await open(page, app, '空白应用', button(page, '重新加载'))
    expect(await appTitle(page)).not.toContain('未保存')
    expect(await prompts(app)).toHaveLength(2)
    expect(await calls(app)).toEqual([])
  })
})

const recordsZip = '.cache/e7a53d78e33235a4c8807f04e36e8ce150126bdbf7938b17cd363e193a4b8550.zip'
const compactZip = '.cache/fed3142bb9914881f61681f99ca554dfa24e58cb7a384eb2f8931cee126af9ea.zip'

test('同一宿主内 Records #2 升级到 #4：替换页面、新版默认隐藏及按需显示基础记录', async () => {
  test.skip(
    !existsSync(recordsZip) || !existsSync(compactZip),
    '需要本地 Records #2 和 #4 两份固定 ZIP',
  )
  await launch(async (page, app) => {
    await fault(app, 'only-base')
    const row = card(page, 'Eupho 记录')
    await row.getByRole('button', { name: '详情与权限' }).click()
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & Probe).webProbe.allow = true
    })
    await row.getByRole('button', { name: '允许读取记录' }).click()
    await expect(row.getByRole('button', { name: '撤回授权' })).toBeEnabled()
    const old = await open(page, app, 'Eupho 记录')
    await expect(old.getByText('合成基础记录')).toBeVisible()
    await expect(old.locator('article time small')).toHaveCount(1)
    await old.evaluate(() => localStorage.setItem('previous', 'synthetic'))
    await app.evaluate(() => (globalThis as typeof globalThis & Probe).webProbe.upgradeRecords())
    await webAction(page, '刷新应用信息与权限')
    await expect.poll(() => old.isClosed()).toBe(true)
    await expect(page.getByRole('heading', { name: '记录', exact: true })).toBeVisible()
    expect(
      await page.evaluate(() => window.ear.appOpen('eupho.records.main', 'b'.repeat(64))),
    ).toMatchObject({ ok: false, code: 'app-changed' })
    expect(await downloads(app)).toBe(1)
    const web = await open(page, app, '记录')
    expect(await downloads(app)).toBe(2)
    expect(await web.evaluate(() => localStorage.getItem('previous'))).toBeNull()
    const toggle = button(web, '显示基础记录')
    const status = web.getByRole('status')
    const feed = web.getByRole('main', { name: '记录列表' })
    await expect(web.getByRole('navigation', { name: '浏览范围' })).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(status).toHaveText('已上传 1 份数据，还没有处理结果')
    await expect(feed.getByRole('article')).toHaveCount(0)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(feed.getByText('合成基础记录')).toBeVisible()
    await expect(feed.locator('article time small')).toHaveCount(0)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(status).toHaveText('已上传 1 份数据，还没有处理结果')
    await expect(feed.getByRole('article')).toHaveCount(0)
    const request = {
      app_id: 'eupho.records.main',
      app_revision: 'f'.repeat(64),
      method: 'browse',
      arguments: {},
    }
    expect(await calls(app)).toEqual([
      { ...request, app_revision: 'b'.repeat(64) },
      request,
      { ...request, arguments: { base: true } },
      request,
    ])
  })
})

async function checkReaderTheme(page: Page, app: ElectronApplication, web: Page) {
  // Resize only the isolated view: the workspace minimum width is 800 DIP.
  await app.evaluate(({ BrowserWindow, WebContentsView }) => {
    const view = BrowserWindow.getAllWindows()[0]!.contentView.children.find(
      (v) => v instanceof WebContentsView,
    )!
    view.setBounds({ ...view.getBounds(), width: 320 })
  })
  await expect.poll(() => web.evaluate(() => innerWidth)).toBe(320)
  await web.emulateMedia({ colorScheme: null })
  await web.evaluate(() =>
    document.documentElement.style.setProperty('--eupho-font-size-body', '26px'),
  )
  await expect(web.locator('article.note p')).toHaveCSS('font-size', '26px')
  await expect(web.locator('article.note time')).toHaveCSS('font-size', '21.125px')
  await expect(web.locator('#feed h2 small').first()).toHaveCSS('font-size', '21.125px')
  await button(web, '展开全文').click()
  const labels = web.locator('#feed article strong')
  await expect(labels).toHaveText(['随记', '环境声音', '位置'])
  for (const source of ['dark', 'light'] as const) {
    expect(await page.evaluate((value) => window.ear.setTheme(value), source)).toMatchObject({
      ok: true,
    })
    await expect(web.locator('html')).toHaveCSS('color-scheme', source)
    await expect(button(web, '收起')).toHaveAttribute('aria-expanded', 'true')
    expect(
      await web.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      ),
    ).toBe(true)
    const ratios = await labels.evaluateAll((nodes) => {
      // WCAG relative luminance; the pinned reader paints labels on the opaque root.
      function luminance(rgb: string) {
        const [r, g, b] = rgb.match(/\d+/g)!.map((v) => {
          const c = Number(v) / 255
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
      }
      const bg = luminance(getComputedStyle(document.documentElement).backgroundColor)
      return nodes.map((node) => {
        const fg = luminance(getComputedStyle(node).color)
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
      })
    })
    expect(Math.min(...ratios)).toBeGreaterThanOrEqual(4.5)
  }
  expect(await calls(app)).toHaveLength(1)
}
test('T05 Records 取消撤权保留页面；目录故障期间个人授权缩减仍关闭页面', async () => {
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
    await webAction(page, '详情与权限')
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

test('Records #2 固定归档：授权、窄屏大字与主题、翻页、按日读取及撤权清屏', async () => {
  test.skip(!existsSync(recordsZip), '需要本地固定 Records ZIP，不在 CI 下载应用')
  await launch(async (page, app) => {
    const title = 'Eupho 记录'
    const previous = await open(page, app, '空白应用')
    const denied = await open(page, app, title, button(page, title))
    await expect.poll(() => previous.isClosed()).toBe(true)
    await expect(denied.getByRole('status')).toContainText('无法访问记录')
    expect(await calls(app)).toEqual([])
    const row = card(page, title)
    await webAction(page, '详情与权限')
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
    await checkReaderTheme(page, app, web)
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
    await webAction(page, '刷新应用信息与权限')
    await expect.poll(() => web.isClosed()).toBe(true)
    await row.getByRole('button', { name: '允许读取记录' }).click()
    await expect(row.getByRole('button', { name: '撤回授权' })).toBeEnabled()
    const reopened = await open(page, app, title)
    await expect(reopened.getByText('第一条合成记录')).toBeVisible()
    await webAction(page, '详情与权限')
    await row.getByRole('button', { name: '撤回授权' }).click()
    await expect.poll(() => reopened.isClosed()).toBe(true)
    await expect(row.getByRole('button', { name: '允许读取记录' })).toBeVisible()
  })
})

test('活动时间线：先授权再按时段读取、展开依据、撤权关闭', async () => {
  test.skip(
    !existsSync('.cache/fe12158602d3f365deeb3e057b2030a33155ad67705eb9ad303b88c288315506.zip'),
    '需要本地活动时间线归档',
  )
  await launch(async (page, app) => {
    await app.evaluate(() => (globalThis as typeof globalThis & Probe).webProbe.useActivities())
    await refresh(page)
    const title = '活动时间线'
    const denied = await open(page, app, title)
    await expect(denied.getByText(/允许读取记录/)).toBeVisible()
    expect(await calls(app)).toEqual([])
    await webAction(page, '详情与权限')
    const row = card(page, title)
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & Probe).webProbe.allow = true
    })
    await row.getByRole('button', { name: '允许读取记录' }).click()
    await expect(row.getByRole('button', { name: '撤回授权' })).toBeVisible()
    const view = await open(page, app, title)
    await view.locator('summary').click()
    await expect(view.getByText('我正在写代码')).toBeVisible()
    await view.getByLabel('时段', { exact: true }).selectOption('2')
    await expect.poll(async () => (await calls(app)).length).toBe(2)
    await expect(view.locator('time')).toContainText('06:00')
    await webAction(page, '详情与权限')
    await row.getByRole('button', { name: '撤回授权' }).click()
    await expect.poll(() => view.isClosed()).toBe(true)
  })
})
