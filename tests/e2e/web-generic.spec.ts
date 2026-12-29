import { _electron as electron, expect, test, type Page } from '@playwright/test'

type Probe = {
  inventory: {
    calls: string[]
    grants: string[][]
    prompts: string[]
    upgrade(): void
    changedTarget: boolean
  }
}
type Bridge = { eupho: { call(method: string): Promise<unknown> } }

const invoke = (web: Page, method: string) =>
  web.evaluate(
    (name) => (window as unknown as Bridge).eupho.call(name).catch((e) => e.code),
    method,
  )

async function launch() {
  const app = await electron.launch({
    args: [
      '--user-data-dir=' + test.info().outputPath('generic-profile'),
      'tests/fixtures/desktop.mjs',
    ],
    env: { ...process.env, EAR_FAKE_STATE: 'web-generic' },
  })
  try {
    const page = await app.firstWindow()
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const row = page.getByRole('article').filter({ hasText: '合成盘点' })
    const state = () =>
      app.evaluate(() => {
        const { calls, grants, prompts } = (globalThis as typeof globalThis & Probe).inventory
        return { calls, grants, prompts }
      })
    async function open(version: number) {
      const [web] = await Promise.all([
        app.context().waitForEvent('page', { timeout: 12000 }),
        row.getByRole('button', { name: '打开', exact: true }).click(),
      ])
      await expect(web.getByRole('heading', { name: `Panel ${version}` })).toBeVisible()
      await expect(button('合成盘点')).toHaveAttribute('aria-current', 'page')
      return web
    }
    await page.getByLabel('用户名').fill('test_user')
    await page.getByLabel('密码', { exact: true }).fill('synthetic-only')
    await button('登录').click()
    await button('添加应用').click()
    await row.getByRole('button', { name: '添加到侧栏' }).click()
    await expect(row.getByRole('button', { name: '打开', exact: true })).toBeEnabled()
    return { app, button, row, state, open }
  } catch (error) {
    await app.close()
    throw error
  }
}

test('通用宿主：新应用零权限启用，单独授权，换包重开及撤权清屏', async () => {
  const { app, button, row, state, open } = await launch()
  try {
    const first = await open(1)
    expect(await invoke(first, 'welcome')).toEqual({ greeting: '你好' })
    expect(await invoke(first, 'count_files')).toBe('permission-denied')
    expect(await invoke(first, 'browse')).toBe('method-not-exported')
    expect(await state()).toEqual({ calls: ['welcome'], grants: [[]], prompts: [] })

    await button('详情与权限').click()
    await row.getByRole('button', { name: '允许查看文件信息' }).click()
    await expect.poll(() => first.isClosed()).toBe(true)
    await expect(row.getByRole('button', { name: '撤回授权' })).toBeEnabled()
    const granted = await open(1)
    expect(await invoke(granted, 'count_files')).toEqual({ count: 3 })
    expect(await invoke(granted, 'read_file')).toBe('permission-denied')

    await app.evaluate(() => (globalThis as typeof globalThis & Probe).inventory.upgrade())
    await button('刷新').click()
    await expect.poll(() => granted.isClosed()).toBe(true)
    const upgraded = await open(2)
    expect(await invoke(upgraded, 'count_files')).toEqual({ count: 3 })
    expect(await invoke(upgraded, 'send_count')).toBe('permission-denied')
    await button('详情与权限').click()
    await row.getByRole('button', { name: '撤回授权' }).click()
    await expect.poll(() => upgraded.isClosed()).toBe(true)
    await expect(row.getByRole('button', { name: '允许查看文件信息' })).toBeEnabled()
    expect(await state()).toEqual({
      calls: ['welcome', 'count_files', 'count_files'],
      grants: [[], ['raw_data.read_metadata'], []],
      prompts: ['确认授权', '撤回授权'],
    })
  } finally {
    await app.close()
  }
})

test('T05 逐项确认新版外发范围；目录不可用时个人授权同 ID 换目标仍关页', async () => {
  const { app, button, row, state, open } = await launch()
  try {
    await app.evaluate(() => (globalThis as typeof globalThis & Probe).inventory.upgrade())
    await button('刷新').click()
    await row.getByRole('button', { name: '详情与权限' }).click()
    await expect(row).toContainText('report.invalid · 合成统计 · count')
    await row.getByRole('button', { name: '允许向此目标外发' }).click()
    await expect(row.getByRole('button', { name: '撤回授权' })).toBeEnabled()
    const web = await open(2)
    expect(await invoke(web, 'send_count')).toEqual({ accepted: true })
    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & Probe).inventory.changedTarget = true
    })
    await button('刷新').click()
    await expect.poll(() => web.isClosed()).toBe(true)
    expect(await state()).toEqual({
      calls: ['send_count'],
      grants: [[], ['data.egress']],
      prompts: ['确认授权'],
    })
  } finally {
    await app.close()
  }
})
