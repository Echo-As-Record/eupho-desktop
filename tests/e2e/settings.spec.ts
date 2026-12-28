import {
  test,
  expect,
  _electron as electron,
  type Page,
  type ElectronApplication,
} from '@playwright/test'

async function launch(mode: string, run: (page: Page, app: ElectronApplication) => Promise<void>) {
  const app = await electron.launch({
    args: [
      '--user-data-dir=' + test.info().outputPath('settings-profile'),
      'tests/fixtures/desktop.mjs',
    ],
    env: { ...process.env, EAR_FAKE_STATE: mode },
  })
  try {
    await run(await app.firstWindow(), app)
  } finally {
    await app.close()
  }
}

function controls(page: Page) {
  const panel = page.getByRole('dialog', { name: '设置' })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const group = (name: string) => panel.getByRole('button', { name, exact: true })
  async function login() {
    await page.getByLabel('用户名').fill('test_user')
    await page.getByLabel('密码').fill('synthetic-only')
    await button('登录').click()
    await expect(button('账号菜单')).toBeVisible()
  }
  return { panel, button, group, login }
}

test('统一设置：访客修改外观和采集偏好，重启登录后保留，换服前确认', async () => {
  await launch('online', async (page, app) => {
    // Remove Playwright's default light override so Electron controls the page.
    await page.emulateMedia({ colorScheme: null })
    const { panel, button, group } = controls(page)
    await button('不登录，直接使用').click()
    await button('设置').click()
    await expect(panel).toContainText('客户端版本')
    await expect(panel).toContainText(/\d+\.\d+\.\d+[-.\w]* · (本地构建|构建 \d+ · [a-f0-9]{8})/)
    await group('自动上传').click()
    await expect(panel.getByRole('checkbox')).toHaveCount(0)
    await group('空间与权限').click()
    await expect(panel).not.toContainText('账号文件')
    await group('外观').click()
    const radio = (name: string) => panel.getByRole('radio', { name })
    await expect(radio('跟随系统')).toBeChecked()
    await radio('跟随系统').press('ArrowRight')
    await expect(radio('浅色')).toBeChecked()
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    if (process.env.EAR_UI_PREVIEW === '1')
      await page.screenshot({
        path: '.cache/ui-check/theme-light.png',
        scale: 'css',
        animations: 'disabled',
      })
    await page.keyboard.press('ArrowRight')
    await expect(radio('深色')).toBeChecked()
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(27, 28, 32)')
    expect(await app.evaluate(({ nativeTheme }) => nativeTheme.themeSource)).toBe('dark')
    if (process.env.EAR_UI_PREVIEW === '1')
      await page.screenshot({
        path: '.cache/ui-check/theme-dark.png',
        scale: 'css',
        animations: 'disabled',
      })

    await group('录音与导入').click()
    await panel.getByLabel('录音分段时长').selectOption('15')
    await group('账号').click()
    await group('继续编辑').click()
    await expect(panel.getByLabel('录音分段时长')).toHaveValue('15')
    await page.keyboard.press('Escape')
    await group('放弃更改').click()
    await button('录音与导入').click()
    await button('录音与导入设置').click()
    await expect(panel.getByLabel('录音分段时长')).toHaveValue('30')
    await panel.getByLabel('录音分段时长').selectOption('5')
    await group('保存设置').click()
    await expect(panel).toHaveCount(0)
    await button('设置').click()
    await group('前往登录').click()
    await expect(button('登录')).toBeVisible()
  })
  await launch('online', async (page, app) => {
    await page.emulateMedia({ colorScheme: null })
    const { panel, button, group, login } = controls(page)
    await expect(button('登录')).toBeVisible()
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(27, 28, 32)')
    await login()
    await button('设置').click()
    await group('外观').click()
    await expect(panel.getByRole('radio', { name: '深色' })).toBeChecked()
    await panel.getByText('跟随系统', { exact: true }).click()
    await expect
      .poll(() => app.evaluate(({ nativeTheme }) => nativeTheme.themeSource))
      .toBe('system')
    await group('录音与导入').click()
    await expect(panel.getByLabel('录音分段时长')).toHaveValue('5')
    await group('自动上传').click()
    await panel.getByLabel('自动上传新导入的音频').check()
    await group('保存设置').click()
    // The native confirmation defaults to cancel in this profile.
    await expect(panel.getByRole('status')).toHaveText('设置未更改')
    await expect(panel.getByLabel('自动上传新导入的音频')).not.toBeChecked()
    await group('账号').click()
    await group('更换服务器').click()
    await group('取消').click()
    await expect(group('退出登录')).toBeVisible()
    await group('更换服务器').click()
    await group('退出并更换服务器').click()
    await expect(page.getByLabel('服务器地址')).toBeVisible()
    await expect(button('账号菜单')).toHaveCount(0)
  })
})

test('自动上传设置与上传管理共用策略，暂停期间入队，关闭期间不补传', async () => {
  await launch('transfer', async (page) => {
    const { panel, button, group, login } = controls(page)
    const importFile = async () => {
      await button('资料库').click()
      await button('导入音频').click()
      await page.getByLabel('录音开始时间').fill('2026-12-17T14:00')
      await button('确认导入').click()
      await expect(page.getByRole('status')).toContainText('已导入')
    }
    await login()
    await button('设置').click()
    await group('自动上传').click()
    const pause = group('暂停全部上传')
    await expect(pause).toHaveAccessibleDescription(/本机所有账号的手动上传、自动上传和重试/)
    await pause.click()
    await expect(group('恢复全部上传')).toBeEnabled()
    await panel.getByLabel('自动上传新导入的音频').check()
    await group('保存设置').click()
    await expect(panel.getByRole('status')).toHaveText('设置已保存')
    if (process.env.EAR_UI_PREVIEW === '1')
      await page.screenshot({
        path: '.cache/ui-check/settings.png',
        scale: 'css',
        animations: 'disabled',
      })
    await group('关闭设置').click()
    await importFile()
    await button('上传管理').click()
    await expect(button('恢复全部上传')).toBeVisible()
    await expect(page.locator('.transfer-job')).toHaveCount(1)
    await button('自动上传设置').click()
    await expect(panel.getByLabel('自动上传新导入的音频')).toBeChecked()
    await panel.getByLabel('自动上传新导入的音频').uncheck()
    await group('保存设置').click()
    await expect(page.locator('.transfer-job')).toContainText('已暂停')
    await importFile()
    await button('上传管理').click()
    await button('自动上传设置').click()
    await panel.getByLabel('自动上传新导入的音频').check()
    await group('保存设置').click()
    await expect(panel).toHaveCount(0)
    const resume = button('恢复全部上传')
    await expect(resume).toHaveAccessibleDescription(/单独暂停的任务仍需逐个恢复/)
    await expect(page.locator('.transfer-job').getByRole('button', { name: '恢复' })).toBeDisabled()
    await resume.click()
    await expect(button('暂停全部上传')).toBeEnabled()
    await expect(page.locator('.transfer-job').getByRole('button', { name: '恢复' })).toBeEnabled()
    const result = await page.evaluate(() => window.ear.transfers())
    if (!result.ok) throw new Error(result.error)
    expect(result.value.jobs).toHaveLength(1)
    expect(result.value.jobs[0]?.state).toBe('paused')
    expect(result.value.policy.auto).toEqual({ 'file-import': true, microphone: false })
  })
})
