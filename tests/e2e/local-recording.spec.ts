import { test, expect, _electron as electron } from '@playwright/test'

test('账号录音在登录过期后收尾到原账号，不转存到访客资料库', async () => {
  const app = await electron.launch({
    args: [
      '--user-data-dir=' + test.info().outputPath('local-recording'),
      '--use-fake-device-for-media-stream',
      'tests/fixtures/desktop.mjs',
    ],
    env: { ...process.env, EAR_FAKE_STATE: 'transfer' },
  })
  try {
    const page = await app.firstWindow()
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await page.getByLabel('用户名').fill('test_user')
    await page.getByLabel('密码').fill('synthetic-only')
    await button('登录').click()
    await button('新建录音').click()
    await expect(page.locator('.capture-target')).toContainText('test_user')
    await page.evaluate(() => {
      Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
        value: async () => {
          const ctx = new AudioContext({ sampleRate: 16000 })
          const tone = ctx.createOscillator(),
            output = ctx.createMediaStreamDestination()
          tone.connect(output)
          tone.start()
          await ctx.resume()
          return output.stream
        },
      })
    })
    await button('开始录音').click()
    await expect(page.getByRole('timer')).not.toHaveText('00:00:00', { timeout: 8500 })
    await app.evaluate(() => {
      Date.now = () => Date.UTC(2099, 0, 2)
    })
    await page.evaluate(() => {
      Date.now = () => Date.UTC(2099, 0, 2)
      window.dispatchEvent(new Event('focus'))
    })
    await expect(button('账号菜单')).toHaveCount(0)
    await expect(page.getByRole('alert')).toContainText('录音已保存至原账号')
    expect(await page.evaluate(() => window.ear.state())).toMatchObject({
      ok: true,
      value: { user: null, items: [], localItems: [], collectors: { recording: false } },
    })
    await button('不登录，直接使用').click()
    await expect(page.locator('article')).toHaveCount(0)
    await expect(button('上传')).toHaveCount(0)
    await button('返回登录').click()
    await app.evaluate(() => {
      Date.now = () => Date.UTC(2026, 11, 27)
    })
    await page.evaluate(() => {
      Date.now = () => Date.UTC(2026, 11, 27)
    })
    await page.getByLabel('用户名').fill('test_user')
    await page.getByLabel('密码').fill('synthetic-only')
    await button('登录').click()
    await expect(page.getByRole('article')).toContainText('麦克风')
    expect(await page.evaluate(() => window.ear.state())).toMatchObject({
      ok: true,
      value: { localItems: [], items: [{ capture: { collectorId: 'microphone' } }] },
    })
  } finally {
    await app.close()
  }
})
