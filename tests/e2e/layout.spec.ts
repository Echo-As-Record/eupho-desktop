import { test, expect, _electron as electron } from '@playwright/test'

test('桌面布局：最小窗口可访问导航、采集、资料、传输与服务端动作', async () => {
  const app = await electron.launch({
    args: [
      ...(process.platform === 'win32' ? ['--force-device-scale-factor=1'] : []),
      '--user-data-dir=' + test.info().outputPath('layout-profile'),
      'tests/fixtures/desktop.mjs',
    ],
    env: { ...process.env, EAR_FAKE_STATE: 'online' },
  })
  try {
    const page = await app.firstWindow()
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const snapshot = async (name: string) => {
      if (process.env.EAR_UI_PREVIEW === '1')
        await page.screenshot({
          path: `.cache/ui-check/${name}.png`,
          scale: 'css',
          animations: 'disabled',
        })
      const overflow = await page.evaluate(() =>
        Array.from(
          document.querySelectorAll(
            'html,.sidebar,.page,.content,section,.filters,.actions,.row,dialog,.settings-body,.setting-row',
          ),
        )
          .filter((el) => el.scrollWidth > el.clientWidth + 1)
          .map((el) => el.className || el.tagName),
      )
      expect(overflow).toEqual([])
    }
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(button('登录')).toBeEnabled()
    const mac = process.platform === 'darwin'
    const windows = process.platform === 'win32'
    const checkBrand = async () => {
      const brand = page.locator('.rail-head .brand')
      await expect(brand.locator('b')).toBeVisible()
      await expect(brand.locator('b')).toHaveText('Eupho', { useInnerText: true })
      await expect(brand.locator('img')).toHaveJSProperty('naturalWidth', 1024)
      const box = (await brand.boundingBox())!
      const rail = (await page.locator('.sidebar').boundingBox())!
      const toggle = (await button('收起侧栏').boundingBox())!
      const rightInset = rail.x + rail.width - toggle.x - toggle.width
      expect(box.x).toBeLessThan(26)
      expect(box.y).toBeGreaterThanOrEqual(48)
      expect(rightInset).toBeGreaterThanOrEqual(8)
      expect(rightInset).toBeLessThanOrEqual(16)
      expect(toggle.y).toBeGreaterThanOrEqual(0)
      expect(toggle.y + toggle.height).toBeLessThan(box.y)
      await expect(button('收起侧栏')).toHaveAttribute('aria-expanded', 'true')
    }
    await expect(page.locator('.art .brand')).toHaveText('Eupho Desktop')
    await expect(page.locator('.art .brand img')).toHaveJSProperty('naturalWidth', 1024)
    if (windows) {
      await expect(page.getByRole('main')).toHaveAttribute('data-titlebar', 'windows')
      expect(
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]!.isMenuBarVisible(),
        ),
      ).toBe(false)
      await expect
        .poll(() =>
          page.evaluate(() => {
            const overlay = (
              navigator as Navigator & { windowControlsOverlay?: { visible: boolean } }
            ).windowControlsOverlay
            return overlay?.visible
          }),
        )
        .toBe(true)
    }
    if (mac) {
      const frame = await app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0]!
        return {
          outer: window.getBounds(),
          content: window.getContentBounds(),
          controls: window.getWindowButtonPosition(),
        }
      })
      expect(frame.content.y).toBe(frame.outer.y)
      expect(frame.controls).toEqual({ x: 14, y: 20 })
      expect((await page.locator('.art .brand').boundingBox())!.y).toBeGreaterThanOrEqual(44)
      await expect(page.locator('.art')).toHaveCSS('-webkit-app-region', 'drag')
      await expect(button('不登录，直接使用')).toHaveCSS('-webkit-app-region', 'no-drag')
    }
    await snapshot('login')
    await button('不登录，直接使用').click()
    await expect(button('返回登录')).toBeVisible()
    await expect(button('账号文件')).toHaveCount(0)
    await expect(page.locator('.unlinked-files')).toHaveCount(0)
    await expect(page.locator('.local-privacy')).toBeVisible()
    await expect(button('添加应用')).toHaveCount(0)
    await snapshot('guest')
    await button('返回登录').click()
    await page.getByLabel('用户名').fill('test_user')
    await page.getByLabel('密码').fill('synthetic-only')
    await button('登录').click()
    await expect(button('资料库')).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('navigation', { name: '资料位置' })).toHaveCount(0)
    await expect(button('账号文件')).toHaveCount(0)
    await expect(button('仅本机')).toHaveCount(0)
    await expect(page.locator('.unlinked-files')).toHaveCount(0)
    await expect(button('添加应用')).toBeEnabled()
    await expect(button('服务器记录')).toHaveCount(0)
    await expect(page.locator('.lb-blank').getByRole('button')).toHaveText(['导入音频', '新建录音'])
    await expect(page.locator('header').getByRole('button', { name: '检查文件' })).toBeVisible()
    if (mac || windows) {
      await expect(page.locator('.page > header')).toHaveCSS('-webkit-app-region', 'drag')
      await expect(button('收起侧栏')).toHaveCSS('-webkit-app-region', 'no-drag')
      await checkBrand()
    }
    await snapshot('desk-empty')
    await button('收起侧栏').click()
    await expect(button('展开侧栏')).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('.rail-head .brand')).toBeHidden()
    await expect(button('录音与导入')).toBeVisible()
    await expect(page.locator('.sidebar')).toHaveCSS('width', mac ? '86px' : '62px')
    if (mac) expect((await button('展开侧栏').boundingBox())!.y).toBeGreaterThanOrEqual(44)
    await snapshot('rail-collapsed')
    await button('展开侧栏').click()
    await button('账号菜单').click()
    const account = page.getByRole('dialog', { name: '当前账号' })
    await expect(account.getByText('仅本次登录')).toBeVisible()
    await snapshot('account')
    await page.keyboard.press('Escape')
    await expect(account).toBeHidden()
    await button('导入音频').click()
    await expect(page.getByLabel('保存到', { exact: true })).toHaveCount(0)
    await expect(page.locator('.capture-target')).toContainText('test_user')
    await snapshot('import')
    await page.getByLabel('录音开始时间').fill('2026-12-17T14:00')
    await page.getByLabel('来源', { exact: true }).selectOption('voice_recorder')
    await button('确认导入').click()
    await button('上传').click()
    await expect(page.getByText(/上传详情/)).toBeVisible()
    await expect(page.locator('header').getByRole('button', { name: '新建录音' })).toBeVisible()
    await snapshot('library')
    await button('新建录音').click()
    await expect(button('开始录音')).toBeEnabled()
    await snapshot('capture')
    await page.keyboard.press('ControlOrMeta+k')
    const search = page.getByRole('combobox', { name: '搜索应用、文件或功能' })
    await search.fill('ear-synthetic')
    const results = page.getByRole('listbox', { name: '查找结果' })
    await expect(results.getByRole('option')).toHaveCount(1)
    await expect(results.getByRole('option')).toContainText('ear-synthetic.m4a')
    await snapshot('quick-find')
    await search.press('Enter')
    await expect(page.getByRole('article')).toContainText('ear-synthetic.m4a')
    await expect(button('资料库')).toHaveAttribute('aria-current', 'page')
    await button('快速查找').click()
    await search.fill('不存在的资料')
    await expect(results.getByRole('option')).toHaveCount(0)
    await expect(results).toContainText('没有找到匹配')
    await search.clear()
    await search.press('ArrowDown')
    await expect(results.getByRole('option', { selected: true })).toContainText('录音与导入')
    await snapshot('quick-find-pages')
    await search.press('Escape')
    await expect(button('资料库')).toHaveAttribute('aria-current', 'page')
    await button('快速查找').click()
    await search.fill('录音与导入')
    await search.press('Enter')
    await expect(button('开始录音')).toBeVisible()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(800, 640))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(800)
    if (mac || windows) await checkBrand()
    await snapshot('capture-narrow')
    await button('资料库').click()
    // Check the narrow Windows toolbar on every host. Only Windows exercises
    // the real native overlay; other platforms check its CSS fallback space.
    const main = page.getByRole('main')
    const actual = await main.getAttribute('data-titlebar')
    if (!windows) await main.evaluate((el) => el.setAttribute('data-titlebar', 'windows'))
    try {
      await checkBrand()
      await expect(page.locator('.page > header')).toHaveCSS('-webkit-app-region', 'drag')
      await expect(button('新建录音')).toHaveCSS('-webkit-app-region', 'no-drag')
      const bounds = await page.evaluate(() => {
        const overlay = (
          navigator as Navigator & { windowControlsOverlay?: { getTitlebarAreaRect(): DOMRect } }
        ).windowControlsOverlay
        const rect = overlay?.getTitlebarAreaRect()
        return {
          safeRight: rect?.width ? rect.right : window.innerWidth - 138,
          actionRight: document.querySelector('#page-actions')!.getBoundingClientRect().right,
          title: document.querySelector('.page-title h1')!.getBoundingClientRect().width,
        }
      })
      expect(bounds.actionRight).toBeLessThanOrEqual(bounds.safeRight)
      expect(bounds.title).toBeGreaterThan(50)
      await snapshot(windows ? 'windows-library' : 'windows-layout-simulation')
    } finally {
      if (!windows)
        await main.evaluate((el, value) => el.setAttribute('data-titlebar', value), actual!)
    }
    await button('详情').click()
    await snapshot('narrow')
    await button('录音与导入').click()
    await button('录音与导入设置').click()
    await expect(button('保存设置')).toBeDisabled()
    await page.getByLabel('录音分段时长').selectOption('5')
    await expect(button('保存设置')).toBeEnabled()
    await snapshot('preferences')
    await button('取消').click()
    await button('上传管理').click()
    await expect(button('暂停全部上传')).toBeEnabled()
    await snapshot('queue')
    await page.emulateMedia({ colorScheme: 'dark' })
    await button('自动上传设置').click()
    await expect(page.getByLabel('自动上传新录音')).toBeVisible()
    await snapshot('settings-receiver')
    await button('关闭设置').click()
    await button('资料库').click()
    await expect(button('服务器文件')).toHaveCount(0)
    await expect(button('下载到电脑')).toBeVisible()
    await snapshot('remote')
    await button('账号菜单').click()
    await button('退出登录').click()
    await expect(button('登录')).toBeEnabled()
    await snapshot('dark-login')
  } finally {
    await app.close()
  }
})
