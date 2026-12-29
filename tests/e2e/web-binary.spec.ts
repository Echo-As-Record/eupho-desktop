import { _electron as electron, expect, test } from '@playwright/test'

type Probe = {
  binaryProbe: {
    state: { calls: string[]; reading: boolean; cancelled: boolean; switched: boolean }
    open(): Promise<void>
    close(): void
  }
}
type Bridge = {
  eupho: { call(method: string, args: unknown, options: unknown): Promise<Blob> }
  paint(blob: Blob): Promise<HTMLImageElement>
}

test('T07/T08 正式内嵌视图：交付完整 Blob，拒绝发送，关闭和授权变化使在途结果失效', async () => {
  const app = await electron.launch({
    args: [
      '--user-data-dir=' + test.info().outputPath('binary-profile'),
      'tests/fixtures/web-binary.mjs',
    ],
  })
  try {
    await app.firstWindow()
    const state = () =>
      app.evaluate(() => (globalThis as typeof globalThis & Probe).binaryProbe.state)
    const open = async () => {
      const [page] = await Promise.all([
        app.context().waitForEvent('page'),
        app.evaluate(() => (globalThis as typeof globalThis & Probe).binaryProbe.open()),
      ])
      return page
    }
    await app.evaluate(({ nativeTheme }) => {
      nativeTheme.themeSource = 'light'
    })
    const page = await open()
    expect(
      await page.evaluate(() => (window as unknown as { firstTheme: unknown }).firstTheme),
    ).toEqual({ background: '#fff', text: '#23262c', scheme: 'light', light: true })
    expect(
      await page.evaluate(async () => {
        const { eupho } = window as unknown as Bridge
        const rejected = []
        for (const body of [new Blob(), new Blob(['a'])]) {
          rejected.push(
            await eupho
              .call('thumbnail', { mode: 'upload' }, { body, responseType: 'blob' })
              .catch(({ source, code, execution }) => ({ source, code, execution })),
          )
        }
        return rejected
      }),
    ).toEqual(
      Array(2).fill({
        source: 'platform',
        code: 'unsupported-operation',
        execution: 'not_started',
      }),
    )
    expect((await state()).calls).toEqual([])
    expect(
      await page.evaluate(async () => {
        const { eupho } = window as unknown as Bridge
        const receive = (mode: string) =>
          eupho.call('thumbnail', { mode }, { responseType: 'blob' })
        const bad = await receive('bad').catch(({ code, execution }) => ({ code, execution }))
        const empty = await receive('empty')
        const limit = await receive('limit')
        const png = await receive('png')
        const hash = await crypto.subtle.digest('SHA-256', await png.arrayBuffer())
        // Re-decoding the URL may hit an image cache. Observe the actual release instead.
        const revoked: string[] = []
        const release = URL.revokeObjectURL
        URL.revokeObjectURL = (value) => {
          release.call(URL, value)
          revoked.push(value)
        }
        const img = await (window as unknown as Bridge).paint(png).finally(() => {
          URL.revokeObjectURL = release
        })
        return {
          bad,
          empty: [empty instanceof Blob, empty.size],
          limit: [
            limit instanceof Blob,
            limit.size,
            new Uint8Array(await limit.slice(-1).arrayBuffer())[0],
          ],
          png: [png instanceof Blob, png.size, png.type, img.naturalWidth, img.naturalHeight],
          hash: Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join(''),
          revoked: revoked.length === 1 && revoked[0] === img.src,
        }
      }),
    ).toEqual({
      bad: { code: 'invalid-response', execution: 'unknown' },
      empty: [true, 0],
      limit: [true, 10_000_000, 0xa5],
      png: [true, 69, 'image/png', 1, 1],
      hash: 'd69816b759d930c3649c23f4afb813a57049f05cdc0687f06263b937539ad4ff',
      revoked: true,
    })
    await page.evaluate(() => {
      void (window as unknown as Bridge).eupho
        .call('thumbnail', { mode: 'stalled' }, { responseType: 'blob' })
        .catch(() => undefined)
    })
    await expect.poll(async () => (await state()).reading).toBe(true)
    expect(
      await page.evaluate(() =>
        (window as unknown as Bridge).eupho
          .call('thumbnail', { mode: 'parallel' }, { responseType: 'blob' })
          .catch(({ code }) => code),
      ),
    ).toBe('busy')
    await app.evaluate(() => (globalThis as typeof globalThis & Probe).binaryProbe.close())
    await expect.poll(async () => (await state()).cancelled).toBe(true)
    await expect.poll(() => page.isClosed()).toBe(true)
    for (const mode of ['changed', 'switch', 'revoked']) {
      const next = await open()
      await next.evaluate(async () => {
        const blob = await (window as unknown as Bridge).eupho.call(
          'thumbnail',
          { mode: 'png' },
          { responseType: 'blob' },
        )
        await (window as unknown as Bridge).paint(blob)
      })
      // Revocation alone leaves the decoded image visible; invalidation must detach the view.
      await expect(next.locator('img')).toBeVisible()
      const result = next.evaluate(async (mode) => {
        const file = await (window as unknown as Bridge).eupho.call(
          'thumbnail',
          { mode },
          { responseType: 'blob' },
        )
        return file.size
      }, mode)
      await expect(result).rejects.toThrow()
      await expect.poll(() => next.isClosed()).toBe(true)
      expect(
        await app.evaluate(({ BrowserWindow, WebContentsView }) =>
          BrowserWindow.getAllWindows()[0]!.contentView.children.some(
            (v) => v instanceof WebContentsView,
          ),
        ),
      ).toBe(false)
    }
    expect((await state()).switched).toBe(true)
    expect((await state()).calls).toEqual([
      'bad',
      'empty',
      'limit',
      'png',
      'stalled',
      'png',
      'changed',
      'png',
      'switch',
      'png',
      'revoked',
    ])
  } finally {
    await app.close()
  }
})
