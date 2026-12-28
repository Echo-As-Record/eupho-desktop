import { test, expect, _electron as electron } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { DesktopBridge } from '../../src/contracts/desktop'

declare global {
  interface Window {
    ear: DesktopBridge
  }
}

test('启动本地 React 窗口，不暴露 Node 或特权接口', async () => {
  const desktop = await electron.launch({
    args: ['--user-data-dir=' + test.info().outputPath('profile'), 'tests/fixtures/desktop.mjs'],
    timeout: 25000,
  })
  try {
    const page = await desktop.firstWindow()
    await expect(page).toHaveTitle('Eupho Desktop')
    expect(new URL(page.url()).protocol).toBe('file:')
    await expect(page.getByRole('main', { name: 'Eupho Desktop' })).toBeAttached()
    await expect(page.getByRole('heading', { name: '登录 Eupho' })).toBeVisible()
    const ui = new URL(page.url())
    const icon = fileURLToPath(new URL('eupho-dock.png', ui))
    expect(
      await desktop.evaluate(
        ({ nativeImage }, path) => nativeImage.createFromPath(path).getSize(),
        icon,
      ),
    ).toEqual({ width: 1024, height: 1024 })
    const ico = await readFile(new URL('eupho.ico', ui))
    expect(ico.readUInt32LE(0)).toBe(0x10000)
    const sizes = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + i * 16] || 256)
    expect(sizes).toEqual(expect.arrayContaining([16, 32, 48, 256]))
    expect(
      await desktop.evaluate(({ app }) => [
        app.getName(),
        app.getPath('userData'),
        app.getPath('sessionData'),
      ]),
    ).toEqual([
      'Eupho Desktop',
      test.info().outputPath('profile'),
      test.info().outputPath('profile'),
    ])
    expect(
      await page.evaluate(() => ['require', 'process', 'electron'].filter((k) => k in window)),
    ).toEqual([])
    await expect
      .poll(() =>
        desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible()),
      )
      .toBe(true)
    expect(await page.evaluate(() => window.open('about:blank') === null)).toBe(true)
    expect(desktop.windows()).toHaveLength(1)
    expect(await page.evaluate(() => Object.keys(window.ear).sort())).toEqual([
      'appCall',
      'appChange',
      'appClose',
      'appDraft',
      'appGrants',
      'appOpen',
      'appRemove',
      'appSettings',
      'appsList',
      'audit',
      'cancelDownload',
      'changeProcessor',
      'claim',
      'configure',
      'configureCollectors',
      'connect',
      'control',
      'discover',
      'download',
      'login',
      'logout',
      'micBegin',
      'micStop',
      'micWrite',
      'onMicShutdown',
      'onWebEvent',
      'processorSettings',
      'processors',
      'refresh',
      'register',
      'remoteDetail',
      'remoteList',
      'remove',
      'rename',
      'save',
      'saveAppSettings',
      'saveProcessorSettings',
      'select',
      'setPolicy',
      'setTheme',
      'state',
      'transfers',
      'upload',
      'webLayout',
      'webLeave',
    ])
    expect(
      await page.evaluate(async () => (await window.ear.setTheme('invalid' as never)).ok),
    ).toBe(false)
    expect(await page.evaluate(async () => (await window.ear.select()).ok)).toBe(false)
    expect(await page.evaluate(() => window.ear.processors())).toMatchObject({
      ok: false,
      code: 'session',
    })
    expect(
      await page.evaluate(() => window.ear.processorSettings('demo.speech.main', '1.0.0')),
    ).toMatchObject({ ok: false, code: 'session' })
    expect(
      await page.evaluate(() =>
        window.ear.saveProcessorSettings('demo.speech.main', '1.0.0', {
          base_settings_revision: 'a'.repeat(64),
          settings: { threshold: 0.5 },
        }),
      ),
    ).toMatchObject({ ok: false, code: 'session' })
    expect(await page.evaluate(() => window.ear.appsList())).toMatchObject({
      ok: false,
      code: 'session',
    })
    expect(
      await page.evaluate(() =>
        window.ear.appSettings('example.samples.record_count', '1'.repeat(64)),
      ),
    ).toMatchObject({ ok: false, code: 'session' })
    expect(
      await page.evaluate(() =>
        window.ear.saveAppSettings('example.samples.record_count', '1'.repeat(64), {
          base_settings_revision: '2'.repeat(64),
          settings: { by_type: true },
        }),
      ),
    ).toMatchObject({ ok: false, code: 'session' })
    expect(await page.evaluate(() => window.ear.audit())).toMatchObject({
      ok: false,
      code: 'session',
    })
    await page.getByRole('button', { name: '注册账号' }).click()
    await expect(page.getByRole('heading', { name: '注册 Eupho 账号' })).toBeVisible()
    await page.getByLabel('用户名').fill('test_user')
    await page.getByLabel('展示名（选填）').fill('Test')
    await page.getByLabel('密码', { exact: true }).fill('synthetic-only')
    await page.getByLabel('确认密码').fill('different')
    await page.getByRole('button', { name: '创建账号' }).click()
    await expect(page.getByRole('alert')).toContainText('不一致')
    await page.getByLabel('确认密码').fill('synthetic-only')
    await page.getByRole('button', { name: '创建账号' }).click()
    await expect(page.getByRole('status')).toContainText('注册成功')
    await expect(page.getByLabel('密码')).toHaveValue('')
    await page.getByLabel('用户名').fill('test_user')
    await page.getByLabel('密码').fill('not-correct')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('用户名或密码错误')
    await page.getByLabel('密码').fill('synthetic-only')
    await page.getByRole('button', { name: '登录', exact: true }).click()
    await page.getByRole('button', { name: '导入音频' }).click()
    await page.getByLabel('录音开始时间').fill('2026-12-17T14:00')
    await page.getByLabel('来源', { exact: true }).selectOption('voice_recorder')
    await page.getByRole('button', { name: '确认导入' }).click()
    await expect(page.getByRole('status')).toHaveText('已导入')
    await page.getByRole('button', { name: '检查文件' }).click()
    await expect(page.getByRole('status')).toContainText('已检查 1 个文件，未发现问题')
    await page.getByRole('button', { name: '上传', exact: true }).click()
    await expect(page.getByRole('status')).toHaveText('上传成功')
    const receipt = await page.locator('article code').textContent()
    expect(receipt).toContain('SHA-256')
    await page.getByText(/上传详情/).click()
    await page.getByRole('button', { name: '重新上传' }).click()
    await expect(page.getByRole('status')).toHaveText('上传成功')
    expect(await page.locator('article code').textContent()).toEqual(receipt)
    await page.getByRole('button', { name: '账号菜单' }).click()
    await page.getByRole('button', { name: '退出登录' }).click()
    await expect(page.getByLabel('用户名')).toBeVisible()
    expect(await page.evaluate(() => window.ear.state())).toMatchObject({
      ok: true,
      value: { user: null, items: [] },
    })
  } finally {
    await desktop.close()
  }
})
