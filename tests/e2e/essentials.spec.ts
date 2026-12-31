import { existsSync } from 'node:fs'
import { _electron as electron, expect, test } from '@playwright/test'
import { essentialsZips } from '../fixtures/essentials.mjs'

type Probe = { essentials: { calls: string[]; modules: { granted_permissions: string[] }[] } }
type Bridge = { eupho: { call(method: string, args: object): Promise<unknown> } }

test('Essentials：新模块不继承旧授权，记录公式离线显示、任务读取与撤权隔离', async () => {
  test.skip(!essentialsZips.every(existsSync), '需要本地固定 Essentials 两份 ZIP，不在 CI 下载应用')
  const app = await electron.launch({
    args: ['--user-data-dir=' + test.info().outputPath('profile'), 'tests/fixtures/desktop.mjs'],
    env: { ...process.env, EAR_FAKE_STATE: 'essentials' },
  })
  try {
    const page = await app.firstWindow()
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const state = () =>
      app.evaluate(() => {
        const { calls, modules } = (globalThis as typeof globalThis & Probe).essentials
        return { calls, grants: modules.map((item) => item.granted_permissions) }
      })
    const row = (name: string) =>
      page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) })
    async function open(
      name: string,
      trigger = row(name).getByRole('button', { name: '打开', exact: true }),
    ) {
      const [web] = await Promise.all([
        app.context().waitForEvent('page', { timeout: 12000 }),
        trigger.click(),
      ])
      await expect(button(name)).toHaveAttribute('aria-current', 'page')
      return web
    }
    async function change(name: string, action: string) {
      await button('应用菜单').click()
      await button('详情与权限').click()
      await row(name).getByRole('button', { name: action, exact: true }).click()
    }
    await page.getByLabel('用户名').fill('test_user')
    await page.getByLabel('密码', { exact: true }).fill('synthetic-only')
    await button('登录').click()
    await button('添加应用').click()
    const denied = await open('记录')
    await expect(denied.getByText(/无法访问记录/)).toBeVisible()
    expect(await state()).toEqual({ calls: [], grants: [[], []] })
    await change('记录', '允许读取记录')
    await expect.poll(() => denied.isClosed()).toBe(true)
    const reader = await open('记录')
    await reader.locator('article button[aria-expanded]').click()
    await expect(reader.locator('.markdown strong')).toHaveText('合成推导')
    await expect(reader.locator('.formula math')).toHaveCount(1)
    const fonts = await reader.evaluate(async () => {
      await document.fonts.ready
      return Array.from(document.fonts)
        .filter((f) => f.family.includes('KaTeX'))
        .map((f) => f.status)
    })
    expect(fonts).toContain('loaded')
    expect(fonts).not.toContain('error')
    await reader.getByText('查看原文').click()
    await expect(reader.locator('.original')).toContainText('**合成推导**')
    const pending = await open('处理任务', button('处理任务'))
    await expect.poll(() => reader.isClosed()).toBe(true)
    await expect(pending.getByText(/无法读取任务/)).toBeVisible()
    expect((await state()).calls).toContain('histogram')
    expect((await state()).calls.every((m) => ['histogram', 'browse'].includes(m))).toBe(true)
    await change('处理任务', '允许读取处理任务')
    await expect.poll(() => pending.isClosed()).toBe(true)
    const processing = await open('处理任务')
    await expect(processing.locator('#feed .row strong')).toHaveText('合成笔记')
    const before = await state()
    expect(before.grants).toEqual([['records.read'], ['processing.read']])
    expect(before.calls).toEqual(expect.arrayContaining(['tasks', 'processors']))
    expect(
      await processing.evaluate(() =>
        (window as unknown as Bridge).eupho
          .call('source', { raw_data_id: '2' })
          .catch((e) => e.code),
      ),
    ).toBe('permission-denied')
    expect(await state()).toEqual(before)
    await change('处理任务', '撤回授权')
    await expect.poll(() => processing.isClosed()).toBe(true)
    expect((await state()).grants).toEqual([['records.read'], []])
    const reopened = await open('记录')
    await expect(reopened.locator('article button[aria-expanded]')).toBeVisible()
    await change('记录', '撤回授权')
    await expect.poll(() => reopened.isClosed()).toBe(true)
    expect((await state()).grants).toEqual([[], []])
  } finally {
    await app.close()
  }
})
