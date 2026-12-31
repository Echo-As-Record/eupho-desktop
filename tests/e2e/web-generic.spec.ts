import { _electron as electron, expect, test, type Page } from '@playwright/test'

type Probe = {
  inventory: {
    calls: string[]
    grants: string[][]
    scopes: string[][]
    prompts: string[]
    details: string[]
    cancelNext: boolean
    upgrade(): void
    enableDictionary(mode?: 'revoke-on-call'): void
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
    return { app, page, button, row, state, open }
  } catch (error) {
    await app.close()
    throw error
  }
}

test('宿主 CSP 仅为字体接受 data:，不允许内嵌图片、外部字体或网络连接', async () => {
  const { app, open } = await launch()
  try {
    const web = await open(1)
    // This fixture supplies no meta policy. Inspect the actual response policy
    // via a local blocked image, without issuing any external request.
    await web.evaluate(() => {
      document.addEventListener('securitypolicyviolation', (event) => {
        if (event.effectiveDirective === 'img-src')
          document.body.dataset.policy = event.originalPolicy
      })
      const image = new Image()
      image.src = 'data:image/png;base64,AA=='
      document.body.append(image)
    })
    await expect(web.locator('body')).toHaveAttribute('data-policy', /font-src data:/)
    const rules = (await web.locator('body').getAttribute('data-policy'))!
      .split(';')
      .map((rule) => rule.trim())
    expect(rules.filter((rule) => rule.includes('data:'))).toEqual(['font-src data:'])
    expect(rules).toEqual(
      expect.arrayContaining([
        "default-src 'none'",
        "connect-src 'none'",
        "script-src 'self'",
        "style-src 'self'",
      ]),
    )
  } finally {
    await app.close()
  }
})

test('通用宿主：新应用零权限启用，单独授权，换包重开及撤权清屏', async () => {
  const { app, button, row, state, open } = await launch()
  try {
    const first = await open(1)
    expect(await invoke(first, 'welcome')).toEqual({ greeting: '你好' })
    expect(await invoke(first, 'count_files')).toBe('permission-denied')
    expect(await invoke(first, 'browse')).toBe('method-not-exported')
    expect(await state()).toEqual({ calls: ['welcome'], grants: [[]], prompts: [] })

    await button('应用菜单').click()
    await button('详情与权限').click()
    await row.getByRole('button', { name: '允许查看文件信息' }).click()
    await expect.poll(() => first.isClosed()).toBe(true)
    await expect(row.getByRole('button', { name: '撤回授权' })).toBeEnabled()
    const granted = await open(1)
    expect(await invoke(granted, 'count_files')).toEqual({ count: 3 })
    expect(await invoke(granted, 'read_file')).toBe('permission-denied')

    await app.evaluate(() => (globalThis as typeof globalThis & Probe).inventory.upgrade())
    await button('应用菜单').click()
    await button('刷新应用信息与权限').click()
    await expect.poll(() => granted.isClosed()).toBe(true)
    const upgraded = await open(2)
    expect(await invoke(upgraded, 'count_files')).toEqual({ count: 3 })
    expect(await invoke(upgraded, 'send_count')).toBe('permission-denied')
    await button('应用菜单').click()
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

test('动态权限：取消、保留旧授权与外发范围、写入不重放及撤回', async () => {
  const { app, page, button, row, state, open } = await launch()
  try {
    await app.evaluate(() => (globalThis as typeof globalThis & Probe).inventory.enableDictionary())
    await button('刷新').click()
    const first = await open(2)
    expect(await invoke(first, 'revise')).toBe('permission-denied')
    await button('应用菜单').click()
    await button('详情与权限').click()
    const allow = row.getByRole('button', { name: '允许修订条目', exact: true })
    await expect(allow).toBeEnabled()
    await expect(row).toContainText('stock')
    await expect(row).toContainText('写入或计算')
    await expect(row).toContainText('仅修订合成<b>条目</b>。')
    await expect(row).toContainText('demo.retained')
    await expect(row).toContainText('demo.broken')
    await expect(row).not.toContainText(/错误定义|未申请的审计权限/)
    await expect(row.getByRole('button', { name: '允许查看文件信息' })).toHaveCount(0)
    // An invalid definition must also be rejected if the local UI sends the ID directly.
    expect(
      await page.evaluate(() =>
        window.ear.appChange('synthetic.inventory.main', 'b'.repeat(64), 'd'.repeat(64), {
          allow: 'demo.broken',
        }),
      ),
    ).toMatchObject({ ok: false })
    expect(await state()).toEqual({ calls: [], grants: [[]], prompts: [] })

    await app.evaluate(() => {
      ;(globalThis as typeof globalThis & Probe).inventory.cancelNext = true
    })
    await allow.click()
    await expect(page.getByText('已取消。', { exact: true })).toBeVisible()
    await expect(allow).toBeEnabled()
    expect(first.isClosed()).toBe(false)
    expect(await state()).toEqual({ calls: [], grants: [[]], prompts: ['确认授权'] })
    const detail = await app.evaluate(
      () => (globalThis as typeof globalThis & Probe).inventory.details[0],
    )
    expect(detail).toContain('修订条目')
    expect(detail).toContain('写入或计算')
    expect(detail).toContain('仅修订合成<b>条目</b>。')

    await allow.click()
    await expect.poll(() => first.isClosed()).toBe(true)
    const approved = await open(2)
    expect((await state()).calls).toEqual([])
    expect(await invoke(approved, 'revise')).toEqual({ revised: true })
    await button('应用菜单').click()
    await button('详情与权限').click()
    await row.getByRole('button', { name: '撤回授权' }).click()
    await expect.poll(() => approved.isClosed()).toBe(true)
    await expect(allow).toBeEnabled()
    const { calls, grants, prompts } = await state()
    expect(calls).toEqual(['revise'])
    expect(prompts).toEqual(['确认授权', '确认授权', '撤回授权'])
    expect(grants.map((ids) => ids.sort())).toEqual([
      [],
      ['data.egress', 'demo.retained', 'demo.revise'],
      [],
    ])
    expect(
      await app.evaluate(() => (globalThis as typeof globalThis & Probe).inventory.scopes),
    ).toEqual([[], ['report'], []])
  } finally {
    await app.close()
  }
})

test('动态权限：并发撤权 403 关闭旧页，手动刷新才提示缺项，不重放写入', async () => {
  const { app, button, row, state, open } = await launch()
  try {
    await app.evaluate(() =>
      (globalThis as typeof globalThis & Probe).inventory.enableDictionary('revoke-on-call'),
    )
    await button('刷新').click()
    const web = await open(2)
    await expect(invoke(web, 'revise')).rejects.toThrow()
    await expect.poll(() => web.isClosed()).toBe(true)
    const status = row.getByRole('status')
    const allow = row.getByRole('button', { name: '允许修订条目', exact: true })
    await expect(row.getByRole('button', { name: '打开', exact: true })).toBeEnabled()
    await expect(row).toContainText('修订条目')
    await expect(status).toHaveCount(0)
    await expect(allow).toHaveCount(0)

    await button('刷新').click()
    await expect(status).toContainText('上次操作缺少')
    await expect(status).toContainText('权限：demo.revise')
    await expect(status).toContainText('不会自动重试')
    await expect(allow).toBeEnabled()
    expect(await state()).toEqual({ calls: ['revise'], grants: [[]], prompts: [] })

    await allow.click()
    await expect(allow).toHaveCount(0)
    await open(2)
    expect(await state()).toMatchObject({ calls: ['revise'], prompts: ['确认授权'] })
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
    await button('应用菜单').click()
    await button('刷新应用信息与权限').click()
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
