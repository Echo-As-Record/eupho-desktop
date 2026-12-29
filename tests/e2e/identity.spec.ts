import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page,
} from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { TEST_INSTANCE, TEST_ORIGIN, testTargets } from '../../src/contracts/desktop'

async function launch(
  mode: string,
  run: (page: Page, desktop: ElectronApplication) => Promise<void>,
) {
  const desktop = await electron.launch({
    args: [
      '--user-data-dir=' + test.info().outputPath('identity-profile'),
      'tests/fixtures/desktop.mjs',
    ],
    env: { ...process.env, EAR_FAKE_STATE: mode },
    timeout: 15000,
  })
  try {
    const page = await desktop.firstWindow()
    await run(page, desktop)
  } finally {
    await desktop.close()
  }
}

async function login(page: Page) {
  await page.getByLabel('用户名').fill('test_user')
  await page.getByLabel('密码').fill('synthetic-only')
  await page.getByLabel('记住登录').check()
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await checkRemembered(page)
}

async function checkRemembered(page: Page, expected?: string) {
  const menu = page.getByRole('dialog', { name: '当前账号' })
  await page.getByRole('button', { name: '账号菜单' }).click()
  await expect(menu.getByText('已记住登录', { exact: true })).toBeVisible()
  await expect(menu.getByRole('button', { name: /重新验证|重新连接/ })).toHaveCount(0)
  if (expected) await expect(menu.getByText(expected, { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
}

test('更换服务必须先核验并确认，已登录不能直接更换，重启仅恢复原目标', async () => {
  const alt = 'https://desktop-test.invalid'
  await launch('online', async (page) => {
    await expect(page.getByText(TEST_ORIGIN, { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeEnabled()
    expect(
      await page.evaluate(() => window.ear.configure('https://desktop-test.invalid', 'fake')),
    ).toMatchObject({ ok: false })
    await page.getByRole('button', { name: '更换服务器' }).click()
    await page.getByLabel('服务器地址').fill(alt)
    await page.getByRole('button', { name: '检查服务器' }).click()
    await expect(page.getByText('01941f29-7c00-7a31-8d92-34a6d38c1e71')).toBeVisible()
    await page.getByRole('button', { name: '确认切换' }).click()
    await expect(page.getByText('服务器已切换，请登录。')).toBeVisible()
    await login(page)
    await expect(page.getByRole('button', { name: '账号菜单' })).toContainText('用途未核实')
    expect(await page.evaluate(() => window.ear.transfers())).toMatchObject({
      ok: true,
      value: { cleanupAllowed: false },
    })
    expect(
      await page.evaluate(() =>
        window.ear.setPolicy({
          paused: false,
          auto: { microphone: false, 'file-import': false },
          retention: 7,
        }),
      ),
    ).toMatchObject({ ok: false })
    expect(await page.evaluate(() => window.ear.discover('https://example.org'))).toMatchObject({
      ok: false,
    })
    expect(JSON.stringify(await page.evaluate(() => window.ear.state()))).not.toContain(
      'synthetic-session',
    )
  })
  await launch('online', async (page) => {
    await checkRemembered(page, alt)
    await expect(page.getByRole('button', { name: '添加应用' })).toBeVisible()
  })
  await launch('revoked', async (page) => {
    await expect(page.getByLabel('用户名')).toBeVisible()
    expect(await page.evaluate(() => window.ear.state())).toMatchObject({
      ok: true,
      value: { items: [], user: null, remembered: false },
    })
  })
  await launch('offline', async (page) => {
    await expect(page.getByLabel('用户名')).toBeVisible()
  })
})

test('默认改到 20003 后不恢复 20002 登录、不转投待传原件；手动切回仍可见原任务', async () => {
  const old = testTargets[1]
  async function selectOld(page: Page) {
    await page.getByRole('button', { name: '更换服务器' }).click()
    await page.getByLabel('服务器地址').fill(old.origin)
    await page.getByRole('button', { name: '检查服务器' }).click()
    await expect(page.getByText(old.instanceId)).toBeVisible()
    await page.getByRole('button', { name: '确认切换' }).click()
    await expect(page.getByText('服务器已切换，请登录。')).toBeVisible()
    await login(page)
    await checkRemembered(page, old.origin)
  }
  await launch('transfer', async (page) => {
    await selectOld(page)
    expect(
      await page.evaluate(() =>
        window.ear.setPolicy({
          paused: true,
          auto: { 'file-import': true, microphone: false },
          retention: null,
        }),
      ),
    ).toMatchObject({ ok: true, value: { cleanupAllowed: false } })
    await page.getByRole('button', { name: '导入音频' }).click()
    await page.getByLabel('录音开始时间').fill('2026-12-17T14:00')
    await page.getByRole('button', { name: '确认导入' }).click()
    await expect(page.getByRole('status')).toHaveText('已导入，等待上传')
  })
  // Reproduce a previous build's implicit default in this isolated profile only.
  // It has a binding and a remembered login, but no manual server selection.
  const db = new DatabaseSync(
    test.info().outputPath('identity-profile', 'desktop-dev0-1', 'desktop.sqlite'),
  )
  try {
    expect(
      db
        .prepare("DELETE FROM settings WHERE scope='global' AND name='active-origin' AND value=?")
        .run(old.origin).changes,
    ).toBe(1)
  } finally {
    db.close()
  }
  await launch('transfer', async (page) => {
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeEnabled()
    await expect(page.getByText(/20003 与 20002 的账号和资料不互通/)).toBeVisible()
    expect(await page.evaluate(() => window.ear.state())).toMatchObject({
      ok: true,
      value: {
        origin: TEST_ORIGIN,
        user: null,
        remembered: false,
        info: { instance_id: TEST_INSTANCE },
      },
    })
    await login(page)
    await checkRemembered(page, TEST_ORIGIN)
    expect(await page.evaluate(() => window.ear.transfers())).toMatchObject({
      ok: true,
      value: { jobs: [], cleanupAllowed: false, policy: { auto: { 'file-import': false } } },
    })
    expect(await page.evaluate(() => window.ear.state())).toMatchObject({
      ok: true,
      value: { items: [] },
    })
    await page.getByRole('button', { name: '账号菜单' }).click()
    await page.getByRole('button', { name: '退出登录' }).click()
    await selectOld(page)
    expect(await page.evaluate(() => window.ear.transfers())).toMatchObject({
      ok: true,
      value: {
        jobs: [{ attempts: 0, auto: 'file-import' }],
        policy: { auto: { 'file-import': true } },
      },
    })
    await expect(page.getByRole('article')).toContainText('ear-synthetic.m4a')
  })
  await launch('transfer', async (page) => checkRemembered(page, old.origin))
})

test('尚未使用过 20002 时也拒绝其地址下的新实例身份', async () => {
  await launch('replaced', async (page) => {
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeEnabled()
    expect(
      await page.evaluate((origin) => window.ear.discover(origin), testTargets[1].origin),
    ).toMatchObject({ ok: false, code: 'instance-mismatch' })
    expect(await page.evaluate(() => window.ear.state())).toMatchObject({
      ok: true,
      value: { origin: TEST_ORIGIN, user: null },
    })
  })
})

async function checkRawData(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('导入音频').click()
  await page.getByLabel('录音开始时间').fill('2026-12-17T14:00')
  await page.getByLabel('来源', { exact: true }).selectOption('voice_recorder')
  await button('确认导入').click()
  await button('上传').click()
  await expect(page.getByRole('status')).toHaveText('上传成功')
  await button('刷新').click()
  await button('服务器详情').click()
  await expect(page.getByText('服务器保存时间')).toBeVisible()
  await expect(page.getByRole('article')).toContainText('ear-synthetic.m4a')
  await button('下载到电脑').click()
  await expect(page.getByRole('status')).toContainText('文件已核对')
  expect(await readFile(test.info().outputPath('identity-profile', 'verified.m4a'))).toEqual(
    await readFile('tests/fixtures/ear-synthetic.m4a'),
  )
}

test('dev0-3 目录故障：模块与授权列表 404 不阻断登录、导入、上传和原件回读', async () => {
  await launch('retired-catalog', async (page) => {
    await login(page)
    await page.getByRole('button', { name: '添加应用' }).click()
    await expect(page.getByRole('alert')).toContainText('应用加载失败')
    await page.getByRole('button', { name: '资料库', exact: true }).click()
    await checkRawData(page)
    await checkRemembered(page)
  })
})

test('自定义目标只提供 dev0-1：重启复核后保留基础资料能力，不显示应用入口', async () => {
  await launch('legacy-alt', async (page) => {
    await page.getByRole('button', { name: '更换服务器' }).click()
    await page.getByLabel('服务器地址').fill('https://desktop-test.invalid')
    await page.getByRole('button', { name: '检查服务器' }).click()
    await page.getByRole('button', { name: '确认切换' }).click()
    await expect(page.getByText('服务器已切换，请登录。')).toBeVisible()
    await login(page)
    await expect(page.getByRole('button', { name: '添加应用' })).toHaveCount(0)
  })
  await launch('legacy-alt', async (page) => {
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await checkRemembered(page)
    await expect(button('添加应用')).toHaveCount(0)
    await expect(page.getByText('我的应用', { exact: true })).toHaveCount(0)
    await checkRawData(page)
  })
})

test('服务维护锁定资料，重启后不能借离线解锁；显式在线复核可恢复原登录', async () => {
  await launch('online', login)
  await launch('maintenance', async (page) => {
    await expect(page.getByRole('button', { name: '重新连接' })).toBeEnabled()
    expect(await page.evaluate(() => window.ear.state())).toMatchObject({
      ok: true,
      value: { user: null, items: [], pendingRecheck: true },
    })
  })
  await launch('offline', async (page) => {
    await expect(page.getByRole('button', { name: '重新连接' })).toBeEnabled()
    await expect(page.getByRole('button', { name: '账号文件' })).toHaveCount(0)
  })
  await launch('maintenance', async (page) => {
    await page.getByRole('button', { name: '重新连接' }).click()
    await checkRemembered(page)
    await expect(page.getByRole('button', { name: '资料库' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })
})

test('联网时自动恢复登录，也可在离线时手动重连；在线不显示重连入口', async () => {
  await launch('online', login)
  for (const automatic of [true, false]) {
    await launch('offline', async (page, desktop) => {
      const menu = page.getByRole('dialog', { name: '当前账号' })
      await page.getByRole('button', { name: '账号菜单' }).click()
      await expect(menu.getByRole('button', { name: '重新连接' })).toBeEnabled()
      await menu.getByRole('button', { name: '账号设置' }).click()
      const panel = page.getByRole('dialog', { name: '设置', exact: true })
      const reconnect = panel.getByRole('button', { name: '重新连接' })
      await expect(panel).toContainText('当前服务器 · 离线')
      await expect(reconnect).toBeEnabled()
      await desktop.evaluate(() => {
        process.env.EAR_FAKE_STATE = 'online'
      })
      if (automatic) await page.evaluate(() => window.dispatchEvent(new Event('online')))
      else await reconnect.click()
      await expect(panel).toContainText('当前服务器 · 已连接')
      await expect(panel.getByRole('button', { name: /重新验证|重新连接/ })).toHaveCount(0)
      await panel.getByRole('button', { name: '关闭设置' }).click()
      await checkRemembered(page)
    })
  }
})

test('离线仅开放已有会话的本地副本；确认本地退出后不再恢复', async () => {
  await launch('online', async (page) => {
    await login(page)
    await page.getByRole('button', { name: '导入音频' }).click()
    await page.getByLabel('录音开始时间').fill('2026-12-17T14:00')
    await page.getByRole('button', { name: '确认导入' }).click()
    await expect(page.getByRole('status')).toHaveText('已导入')
  })
  await launch('offline', async (page) => {
    await expect(page.getByRole('button', { name: '账号菜单' })).toContainText('离线')
    await expect(page.getByRole('article')).toContainText('ear-synthetic.m4a')
    await expect(page.getByRole('button', { name: '上传', exact: true })).toBeDisabled()
    await page.getByRole('button', { name: '设置', exact: true }).click()
    const panel = page.getByRole('dialog')
    await expect(panel).toContainText('当前服务器 · 离线')
    await panel.getByRole('button', { name: '文件保留时间' }).click()
    await expect(panel.getByLabel('本地保留时间')).toBeDisabled()
    await panel.getByRole('button', { name: '自动上传' }).click()
    await expect(panel.getByLabel('自动上传新录音')).not.toBeChecked()
    await panel.getByRole('button', { name: '关闭设置' }).click()
    await page.getByRole('button', { name: '账号菜单' }).click()
    await page.getByRole('button', { name: '退出登录' }).click()
    await page.getByRole('button', { name: '仅退出本机' }).click()
    await expect(page.getByLabel('用户名')).toBeVisible()
  })
  await launch('online', async (page) => {
    await expect(page.getByLabel('用户名')).toBeVisible()
    await expect(page.getByText('ear-synthetic.m4a')).toHaveCount(0)
  })
})
