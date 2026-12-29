import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test'

// Only the main process of the isolated test entry has this driver. Nothing
// here requires a network connection, a live installation or a real account.
type Driver = { events: string[]; choices: number[]; fault: string }
const report = '个人日报'
const rehearsal = '排练曲单'
const daylist = '随手清单'
const daylistId = 'example.samples.daylist'
const stats = '每日记录统计'
const statsId = 'example.samples.record_count'
const rehearsalId = 'demo.setlist.main'
const processorId = 'demo.speech.main'
const reportId = 'ear.daily_report.main'
const day = '2026-12-21'

async function events(app: ElectronApplication) {
  return app.evaluate(
    () => (globalThis as typeof globalThis & { appsProbe: Driver }).appsProbe.events,
  )
}

async function arrange(
  app: ElectronApplication,
  choices: number[] = [],
  fault:
    | ''
    | 'revision'
    | 'policy'
    | 'extended'
    | 'disabled'
    | 'offline-conflict'
    | 'processor-expand'
    | 'processor-conflict'
    | 'processor-timeout'
    | 'processor-offline'
    | 'settings-conflict'
    | 'settings-timeout' = '',
) {
  await app.evaluate(
    (_, options) => {
      const probe = (globalThis as typeof globalThis & { appsProbe: Driver }).appsProbe
      probe.choices = options.choices
      probe.fault = options.fault
      probe.events.length = 0
    },
    { choices, fault },
  )
}

async function login(page: Page, username: string) {
  await page.getByLabel('用户名').fill(username)
  await page.getByLabel('密码', { exact: true }).fill('synthetic-only')
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await expect(page.getByRole('button', { name: '添加应用', exact: true })).toBeVisible()
}

async function launch(
  run: (page: Page, app: ElectronApplication) => Promise<void>,
  state: 'apps' | 'web-settings' = 'apps',
) {
  const app = await electron.launch({
    args: [
      ...(process.platform === 'win32' ? ['--force-device-scale-factor=1'] : []),
      '--user-data-dir=' + test.info().outputPath('apps-profile'),
      'tests/fixtures/desktop.mjs',
    ],
    env: { ...process.env, EAR_FAKE_STATE: state },
  })
  try {
    const page = await app.firstWindow()
    await login(page, 'test_user')
    await run(page, app)
  } finally {
    await app.close()
  }
}

function controls(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const card = (name: string) => page.getByRole('article').filter({ hasText: name })
  const manage = (name: string, action: string) =>
    card(name).getByRole('button', { name: action, exact: true })
  const intent = (slot: string) => page.locator(`[data-intent="${slot}"]`)
  const rows = page.locator('article[data-row]')
  const add = async (name: string) => {
    await manage(name, '添加到侧栏').click()
    await expect(manage(name, '打开')).toBeVisible()
    await expect(button(name)).toBeEnabled()
  }
  const open = async (name: string, label = '选择日期') => {
    await button(name).click()
    await button('打开月历').click()
    const date = page.getByLabel(label, { exact: true })
    await expect(date).toBeEnabled()
    await date.fill(day)
    await button('前往').click()
    await expect(page.locator('.ae-week [aria-current="date"]')).toHaveAttribute('data-date', day)
    await expect(page.locator('.ae-sheet [data-intent]').first()).toBeVisible()
  }
  const save = async () => {
    await intent('save').click()
    await expect(intent('edit')).toBeEnabled()
    await expect(page.locator('[data-app-notice="save"]')).toContainText('已保存')
  }
  const draftSaved = () => expect(page.locator('[data-local]')).toContainText('本机草稿已保存')
  const keys = () => rows.evaluateAll((list) => list.map((node) => node.getAttribute('data-row')))
  return { button, manage, open, add, save, intent, rows, draftSaved, keys }
}

async function snapshot(page: Page, name: string) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  ).toBe(true)
  if (process.env.EAR_UI_PREVIEW === '1')
    await page.screenshot({
      path: `.cache/ui-check/apps-${name}.png`,
      scale: 'css',
      animations: 'disabled',
    })
}

test('处理器授权：设置独立于开关，取消、批准、扩权冲突、离线撤销后保留设置', async () => {
  await launch(async (page, app) => {
    const { button } = controls(page)
    const panel = page.getByRole('dialog', { name: '设置', exact: true })
    const refresh = button('刷新处理器')
    const toggle = panel.getByRole('switch', { name: '测试处理器', exact: true })
    const expand = button('查看新范围')
    const preferences = button('处理器设置')
    const { dialog, field, action, save, commit, close } = settingsPanel(page, '处理器设置')
    const language = field('转写语言')
    const punctuation = field('自动添加标点')
    const duration = field('最短语音时长（毫秒）')
    const settingsWrite = `settings:PUT:${processorId}`
    const writes = async () =>
      (await events(app)).filter((e) => /^(processor|access|settings:PUT|revoke):/.test(e))
    await button('设置').click()
    await button('模块设置').click()
    await expect(toggle).toBeEnabled()
    await expect(toggle).not.toBeChecked()
    await expect(panel).not.toContainText(daylist)
    await arrange(app)
    await preferences.click()
    await expect(dialog).toContainText('测试处理器')
    await language.selectOption({ label: '中文' })
    await snapshot(page, 'processor-settings')
    await commit()
    await close()
    await expect(toggle).not.toBeChecked()
    expect(await writes()).toEqual([settingsWrite])
    expect((await events(app)).some((event) => event.startsWith('dialog:'))).toBe(false)

    await arrange(app, [0, 1])
    await toggle.click()
    await expect(toggle).toBeEnabled()
    await expect(toggle).not.toBeChecked()
    expect(await events(app)).toContainEqual(
      expect.stringMatching(/dialog:0:.*test_user.*demo\.speech\.main.*audio\/mp4/s),
    )
    expect(await writes()).toEqual([])
    await toggle.click()
    await expect(toggle).toBeChecked()
    expect(await writes()).toEqual(['processor:PUT'])

    await preferences.click()
    await expect(language.locator('option:checked')).toHaveText('中文')
    await expect(duration).toHaveValue('200')
    await punctuation.uncheck()
    await arrange(app, [], 'settings-conflict')
    await save.click()
    await expect(dialog.getByRole('alert')).toContainText('设置有更新')
    await action('保留我的修改').click()
    await expect(duration).toHaveValue('500')
    await expect(punctuation).not.toBeChecked()
    expect(await writes()).toEqual([settingsWrite])
    await commit()
    await close()
    await expect(toggle).toBeChecked()
    expect(await writes()).toEqual([settingsWrite, settingsWrite])

    await arrange(app, [], 'processor-expand')
    await refresh.click()
    await expect(panel).toContainText('部分已授权')
    await expect(toggle).toBeChecked()
    await panel.getByText('处理范围', { exact: true }).click()
    const active = panel.getByText('当前可处理', { exact: true }).locator('..')
    await expect(active).toContainText('audio/mp4')
    await expect(active).not.toContainText('audio/wav')
    await expect(panel).toContainText('audio/wav')
    await snapshot(page, 'processors')
    await arrange(app, [1], 'processor-conflict')
    await expand.click()
    await expect(panel.getByRole('alert')).toBeVisible()
    await expect(expand).toBeEnabled()
    await expect(toggle).toBeChecked()
    expect(await writes()).toEqual(['processor:PUT'])
    expect(await events(app)).toContainEqual(expect.stringMatching(/dialog:1:扩大.*audio\/wav/s))
    await arrange(app, [1], 'processor-timeout')
    await expand.click()
    await expect(panel.getByText('已授权', { exact: true })).toBeVisible()
    await expect(panel.getByRole('alert')).toContainText('已重新读取授权')
    expect(await events(app)).toContain('timeout:processor')
    expect(await writes()).toEqual(['processor:PUT'])
    await arrange(app, [1], 'processor-offline')
    await refresh.click()
    await expect(panel).toContainText('暂不在线 · 已授权')
    await expect(preferences).toHaveCount(0)
    const offline = panel.getByRole('switch', { name: processorId, exact: true })
    await expect(offline).toBeChecked()
    await offline.click()
    await expect(panel).toContainText('没有可用或已授权的处理器')
    expect(await writes()).toEqual(['processor:DELETE'])
    await arrange(app)
    await refresh.click()
    await expect(toggle).toBeEnabled()
    await expect(toggle).not.toBeChecked()
    await preferences.click()
    await expect(language.locator('option:checked')).toHaveText('中文')
    await expect(duration).toHaveValue('500')
    await expect(punctuation).not.toBeChecked()
    await close()
    expect(await writes()).toEqual([])
    expect(await page.evaluate(() => window.ear.transfers())).toMatchObject({
      ok: true,
      value: { jobs: [], policy: { auto: { microphone: false, 'file-import': false } } },
    })
  })
})

test('应用目录只显示应用；两份声明通过同一编辑器创建、重排、重读并按模块隔离草稿', async () => {
  await launch(async (page, app) => {
    const { button, manage, open, add, save, intent, rows, draftSaved, keys } = controls(page)
    await page.emulateMedia({ colorScheme: 'light' })
    await button('添加应用').click()
    await expect(manage(report, '添加到侧栏')).toBeVisible()
    await expect(manage(rehearsal, '添加到侧栏')).toBeVisible()
    await expect(page.getByText('测试处理器')).toHaveCount(0)
    await expect(button(report)).toHaveCount(0)
    await snapshot(page, 'catalog')
    const search = page.getByRole('searchbox', { name: '搜索应用' })
    await search.fill(daylist)
    await expect(manage(daylist, '添加到侧栏')).toBeVisible()
    await expect(manage(report, '添加到侧栏')).toHaveCount(0)
    await search.clear()
    await add(report)
    await add(rehearsal)
    const log = await events(app)
    expect(log.filter((s) => s.startsWith('access:'))).toEqual([
      `access:${reportId}:none`,
      `access:${rehearsalId}:none`,
    ])
    expect(log.some((s) => s.startsWith('confirm:'))).toBe(false)

    for (const f of [
      {
        name: report,
        edit: '编写',
        save: '保存',
        title: '标题',
        body: '正文',
        variant: 'desktop',
        texts: ['演示准备', '完成客户端评审'],
        note: '回顾 **界面交互** 与草稿恢复。',
      },
      {
        name: rehearsal,
        edit: '编排',
        save: '保存曲单',
        title: '曲名',
        body: '排练提示',
        variant: 'default',
        texts: ['序章', '归途'],
        note: '第二段保持 **平稳**，注意过渡。',
      },
    ]) {
      await open(f.name)
      expect(await events(app)).toContain(`page:${f.variant}`)
      await expect(intent('generate')).toHaveCount(f.name === report ? 1 : 0)
      await button(f.edit).click()
      for (const [i, title] of f.texts.entries()) {
        await button('新增一项').click()
        await expect(button(f.save)).toBeDisabled()
        await rows.nth(i).getByLabel(f.title, { exact: true }).fill(title)
        await rows
          .nth(i)
          .getByLabel(f.body, { exact: true })
          .fill(i === 0 ? f.note : '合成演示内容')
      }
      await draftSaved()
      const original = await keys()
      expect(new Set(original).size).toBe(2)
      await save()
      await expect(rows).toHaveCount(2)
      expect(await keys()).toEqual(original)
      if (f.name === report)
        await expect(rows.first().locator('strong').filter({ hasText: '界面交互' })).toBeVisible()
      else await expect(rows.first()).toContainText(f.note)
      await button(f.edit).click()
      await rows.last().getByRole('button', { name: '上移', exact: true }).press('Enter')
      await draftSaved()
      await save()
      await button('资料库').click()
      await open(f.name)
      await expect(rows).toHaveCount(2)
      expect(await keys()).toEqual(original.reverse())
      await expect(rows.first()).toContainText(f.texts[1]!)
      await snapshot(page, f.variant)
    }
    await open(report)
    await intent('edit').click()
    await rows.first().getByLabel('正文', { exact: true }).fill('仅日报保留的合成草稿')
    await draftSaved()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(800, 640))
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(800)
    await page.emulateMedia({ colorScheme: 'dark' })
    await snapshot(page, 'narrow')
    await open(rehearsal)
    await expect(rows.first()).toContainText('归途')
    await expect(page.locator('body')).not.toContainText('仅日报保留的合成草稿')
    await open(report)
    await expect(rows.first().getByLabel('正文', { exact: true })).toHaveValue(
      '仅日报保留的合成草稿',
    )
    await expect(page.getByText(/已恢复本机草稿/)).toBeVisible()
    expect((await events(app)).filter((s) => s.startsWith('save:'))).toHaveLength(4)
    await arrange(app, [], 'revision')
    await intent('save').click()
    await expect(page.getByText(/其他设备有更新/).first()).toBeVisible()
    await expect(intent('save')).toBeDisabled()
    await expect(rows.first().getByLabel('正文', { exact: true })).toHaveValue(
      '仅日报保留的合成草稿',
    )
    await page.getByText('对比最新内容', { exact: true }).click()
    await expect(page.getByText(/另一端的合成修订/).first()).toBeVisible()
    expect(
      (await events(app)).filter((s) => s.startsWith('save:') || s.startsWith('conflict:')),
    ).toEqual([`save:${reportId}`, 'conflict:revision'])
    await snapshot(page, 'conflict')
  })
})

test('主动生成才询问全部记录；拒绝或授予均不代为重发，移除撤权而不删除文档', async () => {
  await launch(async (page, app) => {
    const { button, manage, open, add, save, intent, rows } = controls(page)
    await button('添加应用').click()
    await add(report)
    await open(report)
    await intent('edit').click()
    await button('新增一项').click()
    await rows.first().getByLabel('标题', { exact: true }).fill('无额外授权的手写日报')
    await save()
    for (const answer of [0, 1]) {
      await arrange(app, [1, answer])
      await button('更多操作').click()
      await intent('generate').click()
      const expected = `confirm:records:${answer}`
      await expect.poll(() => events(app)).toContain(expected)
      if (answer) await expect.poll(() => events(app)).toContain(`access:${reportId}:records.read`)
      const notice = answer ? 'app-granted' : 'app-permission'
      await expect(page.locator(`[data-app-notice="${notice}"]`)).toBeVisible()
      await expect(intent('generate')).toBeEnabled()
      const log = await events(app)
      const denied = log.indexOf('denied:403')
      expect(denied).toBeGreaterThan(log.indexOf(`generate:${reportId}`))
      expect(log.indexOf(expected, denied + 1)).toBeGreaterThan(denied)
      expect(log.slice(denied + 1, log.indexOf(expected, denied + 1)).includes('catalog')).toBe(
        true,
      )
      expect(log.filter((s) => s.startsWith('generate:'))).toHaveLength(1)
      expect(log.filter((s) => s.startsWith('access:'))).toHaveLength(answer)
      await expect(rows.first()).toContainText('无额外授权的手写日报')
    }
    await arrange(app, [1])
    await button('更多操作').click()
    await intent('generate').click()
    await expect.poll(() => events(app)).toContain('accepted:202')
    await expect(page.locator('[data-app-notice="generate"]')).toBeVisible()
    const after = await events(app)
    expect(after.slice(after.indexOf('accepted:202') + 1)).toContain(`load:${reportId}`)
    expect(after.filter((s) => s.startsWith('generate:'))).toHaveLength(1)
    await expect(rows.first()).toContainText('无额外授权的手写日报')
    await button('更多操作').click()
    await button('应用权限').click()
    await expect(manage(report, '撤回授权')).toBeVisible()
    await snapshot(page, 'granted')
    await arrange(app, [0, 1])
    await manage(report, '移除应用').click()
    await expect.poll(() => events(app)).toContainEqual(expect.stringMatching(/^confirm:.*:0$/))
    await expect(button(report)).toBeVisible()
    expect((await events(app)).some((s) => /^(access|revoke):/.test(s))).toBe(false)
    await manage(report, '移除应用').click()
    await expect(button(report)).toHaveCount(0)
    expect(await events(app)).toContain(`revoke:${reportId}`)
    await add(report)
    await open(report)
    await expect(rows.first()).toContainText('无额外授权的手写日报')
    expect((await events(app)).filter((s) => /^(access|revoke|delete):/.test(s))).toEqual([
      `revoke:${reportId}`,
      `access:${reportId}:none`,
    ])
  })
})

test('应用已提交但网关返回 policy-conflict：保留快照并重读，不自动重试或重新授权', async () => {
  await launch(async (page, app) => {
    const { button, add, open, intent, rows, draftSaved } = controls(page)
    await button('添加应用').click()
    await add(report)
    await open(report)
    await intent('edit').click()
    await button('新增一项').click()
    await rows.first().getByLabel('标题', { exact: true }).fill('待核对的手写输入')
    await draftSaved()
    await arrange(app, [], 'policy')
    await intent('save').click()
    await expect(page.getByText(/还不能确认是否成功/).first()).toBeVisible()
    await expect(rows.first().getByLabel('标题', { exact: true })).toHaveValue('待核对的手写输入')
    await expect
      .poll(async () => {
        const log = await events(app)
        const conflict = log.indexOf('conflict:policy')
        return conflict >= 0 && log.slice(conflict + 1).includes(`load:${reportId}`)
      })
      .toBe(true)
    expect((await events(app)).filter((s) => /^(save|access|confirm):/.test(s))).toEqual([
      `save:${reportId}`,
    ])
  })
})

test('交付出现扩展字段只读，不覆盖草稿；服务端停用后关闭页面', async () => {
  await launch(async (page, app) => {
    const { button, add, open, intent, rows, draftSaved, save } = controls(page)
    await button('添加应用').click()
    await add(report)
    await open(report)
    await intent('edit').click()
    await button('新增一项').click()
    const title = rows.first().getByLabel('标题', { exact: true })
    await title.fill('服务器上的合成原文')
    await save()
    await intent('edit').click()
    await title.fill('本机的合成编辑')
    await draftSaved()
    await arrange(app, [], 'extended')
    await button('刷新').click()
    await expect(page.getByText(/仅支持查看/)).toBeVisible()
    await expect(rows.first()).toContainText('服务器上的合成原文')
    await expect(page.locator('[data-intent]')).toHaveCount(0)
    await expect(page.getByText('合成扩展字段')).toHaveCount(0)
    expect(
      (await events(app)).filter((entry) => /^(save|access|generate|delete):/.test(entry)),
    ).toEqual([])
    await arrange(app)
    await button('刷新').click()
    await expect(title).toHaveValue('本机的合成编辑')
    await arrange(app, [], 'disabled')
    await button('刷新').click()
    await expect(button(report)).toHaveCount(0)
    await expect(rows).toHaveCount(0)
    await expect(page.getByText(/应用或权限有变/)).toBeVisible()
    expect(
      (await events(app)).filter((entry) => /^(save|access|generate|delete):/.test(entry)),
    ).toEqual([])
  })
})

test('随手清单：原始声明零授权添加、两项排序读回与冲突草稿保留', async () => {
  await launch(async (page, app) => {
    const { button, open, add, save, rows, draftSaved, keys, intent } = controls(page)
    await page.emulateMedia({ colorScheme: 'light' })
    await button('添加应用').click()
    await add(daylist)
    await open(daylist, '日期')
    await expect(page.getByText('这一天还没有内容')).toBeVisible()
    await expect(intent('generate')).toHaveCount(0)
    await expect(button('添加事项')).toBeEnabled()
    await snapshot(page, 'daylist-empty')
    const first = rows.first().getByLabel('事项', { exact: true })
    await button('添加事项').click()
    await expect(first).toBeFocused()
    for (const invalid of ['   ', '测'.repeat(513)]) {
      await first.fill(invalid)
      await expect(button('保存清单')).toHaveCount(0)
    }
    await first.fill('核对清单')
    await first.press('End')
    await first.press('Enter')
    await expect(first).toHaveValue('核对清单\n')
    await first.fill('核对清单和保存日期')
    await first.press('ControlOrMeta+Enter')
    const second = rows.last().getByLabel('事项', { exact: true })
    await expect(second).toBeFocused()
    await second.fill('检查重排顺序')
    await expect(rows.locator('textarea')).toHaveCount(1)
    await draftSaved()
    await snapshot(page, 'daylist-edit')
    const original = await keys()
    expect(new Set(original).size).toBe(2)
    await second.press('Alt+ArrowUp')
    expect(await keys()).toEqual([...original].reverse())
    await first.press('Alt+ArrowDown')
    expect(await keys()).toEqual(original)
    await rows.last().getByRole('button', { name: '移除', exact: true }).click()
    await expect(rows).toHaveCount(1)
    await button('撤销移除').click()
    expect(await keys()).toEqual(original)
    await button('上移').last().press('Enter')
    await draftSaved()
    await save()
    await button('资料库').click()
    await open(daylist, '日期')
    await expect(rows).toHaveCount(2)
    expect(await keys()).toEqual(original.reverse())
    await expect(rows.first()).toContainText('检查重排顺序')
    await expect(rows.last()).toContainText('核对清单和保存日期')
    expect((await events(app)).filter((s) => /^(access|confirm|save|generate):/.test(s))).toEqual([
      `access:${daylistId}:none`,
      `save:${daylistId}`,
    ])
    await snapshot(page, 'daylist')
    await expect(button('删除当天清单')).toHaveCount(0)
    await button('打开月历').click()
    const calendar = page.getByRole('dialog', { name: '月历' })
    await expect(calendar.getByRole('button', { name: `${day} 已有内容` })).toHaveAttribute(
      'aria-current',
      'date',
    )
    await snapshot(page, 'daylist-calendar')
    await button('下个月').click()
    await expect(calendar.getByText('2027年1月')).toBeVisible()
    await expect(calendar.locator('[aria-current]')).toHaveCount(0)
    await expect(calendar.locator('[data-date] i')).toHaveCount(0)
    await button('上个月').click()
    await calendar.getByRole('button', { name: `${day} 已有内容` }).click()
    await expect(calendar).toBeHidden()
    await button('后一天').click()
    await expect(page.getByText('这一天还没有内容')).toBeVisible()
    await button('编辑').click()
    await save()
    await expect(page.getByText('已保存空列表')).toBeVisible()
    await arrange(app, [0, 1])
    await button('更多操作').click()
    await expect(button('应用设置')).toHaveCount(0)
    await button('删除当天清单').click()
    await expect(page.getByText('已取消操作')).toBeVisible()
    await expect(page.getByText('已保存空列表')).toBeVisible()
    expect((await events(app)).some((s) => s.startsWith('delete:'))).toBe(false)
    await button('更多操作').click()
    await button('删除当天清单').click()
    await expect(page.getByText('这一天还没有内容')).toBeVisible()
    await expect(button('删除当天清单')).toHaveCount(0)
    expect((await events(app)).filter((s) => s.startsWith('delete:'))).toEqual([
      `delete:${daylistId}`,
    ])
    await button('前一天').click()
    await expect(rows).toHaveCount(2)
    await expect(intent('edit')).toBeEnabled()
    await rows.first().getByText('检查重排顺序').click()
    await expect(first).toBeFocused()
    await expect(rows.last().getByLabel('事项', { exact: true })).toHaveCount(0)
    await first.fill('冲突后只保留在本机的合成草稿')
    await draftSaved()
    await arrange(app, [], 'revision')
    await button('保存清单').click()
    await expect(page.getByText(/其他设备有更新/).first()).toBeVisible()
    await expect(first).toHaveValue('冲突后只保留在本机的合成草稿')
    await button('资料库').click()
    await open(daylist, '日期')
    await expect(first).toHaveValue('冲突后只保留在本机的合成草稿')
    await expect(button('保存清单')).toBeDisabled()
    await page.getByText('对比最新内容', { exact: true }).click()
    await expect(page.getByText('另一端的合成修订', { exact: true })).toBeVisible()
    expect((await events(app)).filter((s) => /^(save|conflict|revoke|access):/.test(s))).toEqual([
      `save:${daylistId}`,
      'conflict:revision',
    ])
    await snapshot(page, 'daylist-conflict')
  })
})

test('随手清单离线：从我的授权按撤销修订 DELETE，不再请求页面或调用业务', async () => {
  await launch(async (page, app) => {
    const { button, manage, add } = controls(page)
    await button('添加应用').click()
    await add(daylist)
    await arrange(app, [1, 1], 'offline-conflict')
    await button('刷新').click()
    await expect(button(daylist)).toHaveCount(0)
    const revoke = manage(daylistId, '撤销授权')
    await expect(revoke).toBeEnabled()
    await snapshot(page, 'offline-grant')
    await revoke.click()
    await expect
      .poll(async () => {
        const log = await events(app)
        const conflict = log.indexOf('conflict:grant')
        return conflict >= 0 && log.slice(conflict + 1).includes('grants')
      })
      .toBe(true)
    await expect(revoke).toBeEnabled()
    expect((await events(app)).filter((s) => /^(attempt-revoke|revoke):/.test(s))).toEqual([
      `attempt-revoke:${daylistId}`,
    ])
    await revoke.click()
    await expect.poll(() => events(app)).toContain(`revoke:${daylistId}`)
    await expect(revoke).toHaveCount(0)
    const log = await events(app)
    expect(log.filter((s) => s === 'confirm:action:1')).toHaveLength(2)
    expect(log.filter((s) => /^(access|load|index|page|revoke):/.test(s))).toEqual([
      `revoke:${daylistId}`,
    ])
  })
})

function settingsPanel(page: Page, title = '应用设置') {
  const dialog = page.getByRole('dialog', { name: title, exact: true })
  const field = (title: string) => dialog.getByLabel(title, { exact: true })
  const action = (name: string) => dialog.getByRole('button', { name, exact: true })
  const save = action('保存设置')
  const byType = field('显示每种记录的条数')
  const close = async () => {
    await action(`关闭${title}`).click()
    await expect(dialog).toBeHidden()
  }
  const commit = async () => {
    await save.click()
    await expect(dialog.getByRole('status')).toContainText('设置已保存')
    await expect(save).toBeDisabled()
  }
  return { dialog, field, action, byType, save, close, commit }
}

test('每日统计：先改设置不等于添加或授权；页面内只在主动刷新时读取新值', async () => {
  await launch(async (page, app) => {
    const { button, add, manage, rows } = controls(page)
    const { dialog, byType, save, commit, close } = settingsPanel(page)
    await page.emulateMedia({ colorScheme: 'light' })
    await button('添加应用').click()
    await expect(manage(stats, '应用设置')).toBeEnabled()
    await expect(manage(daylist, '应用设置')).toHaveCount(0)
    await expect(manage(report, '应用设置')).toHaveCount(0)
    await arrange(app)
    await manage(stats, '应用设置').click()
    await expect(dialog).toContainText(stats)
    await expect(byType).toBeEnabled()
    await expect(byType).not.toBeChecked()
    await expect(save).toBeDisabled()
    await byType.check()
    await snapshot(page, 'settings-stats')
    await commit()
    await close()
    await expect(button(stats)).toHaveCount(0)
    await expect(manage(stats, '添加到侧栏')).toBeEnabled()
    expect(
      (await events(app)).filter((s) =>
        /^(access|confirm|revoke|page|load|index|save|delete|generate|settings:PUT):/.test(s),
      ),
    ).toEqual([`settings:PUT:${statsId}`])
    await add(stats)
    await arrange(app, [0, 1])
    await button(stats).click()
    const ask = page.locator('[data-request-permission]')
    await expect(ask).toBeEnabled()
    expect((await events(app)).filter((s) => /^(access|confirm):/.test(s))).toEqual([])
    await expect(page.locator('[data-intent],[data-local]')).toHaveCount(0)
    await ask.click()
    await expect.poll(() => events(app)).toContain('confirm:records:0')
    expect((await events(app)).some((s) => s.startsWith('access:'))).toBe(false)
    await expect(ask).toBeEnabled()
    await ask.click()
    await expect.poll(() => events(app)).toContain(`access:${statsId}:records.read`)
    await expect(page.getByText(/授权已更新/)).toBeVisible()
    await expect(rows).toHaveCount(0)
    const log = await events(app)
    expect(
      log
        .slice(log.lastIndexOf(`access:${statsId}:records.read`) + 1)
        .some((s) => /^(load|index):/.test(s)),
    ).toBe(false)
    await button('刷新').click()
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText('记录总数：3')
    await expect(rows.last()).toContainText('audio：3')
    await expect(page.locator('[data-intent],[data-local]')).toHaveCount(0)
    await expect(button('添加事项')).toHaveCount(0)
    await expect(button('刷新')).toBeEnabled()
    await snapshot(page, 'stats')
    await arrange(app)
    await button('更多操作').click()
    await button('应用设置').click()
    await expect(byType).toBeChecked()
    await byType.uncheck()
    await commit()
    await close()
    await expect(rows).toHaveCount(2)
    expect(
      (await events(app)).filter((s) =>
        /^(access|confirm|revoke|load|index|save|delete|generate|settings:PUT):/.test(s),
      ),
    ).toEqual([`settings:PUT:${statsId}`])
    await button('刷新').click()
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText('记录总数：3')
    await expect(page.locator('[data-intent],[data-local]')).toHaveCount(0)
    await button('添加应用').click()
    await arrange(app, [1])
    await manage(stats, '详情与权限').click()
    await manage(stats, '撤回授权').click()
    await expect.poll(() => events(app)).toContain(`access:${statsId}:none`)
    await expect(button(stats)).toBeEnabled()
    await expect(manage(stats, '撤回授权')).toHaveCount(0)
    await button(stats).click()
    await expect(ask).toBeEnabled()
    await expect(rows).toHaveCount(0)
    expect((await events(app)).filter((s) => /^(save|delete|revoke|generate):/.test(s))).toEqual([])
  })
})

test('个人设置：类型、上下限、放弃修改及恢复默认均以当前声明为准', async () => {
  await launch(async (page, app) => {
    const { button, manage } = controls(page)
    const { dialog, action, field, save, commit, close } = settingsPanel(page)
    const show = field('显示排练提示'),
      count = field('每组曲目数'),
      speed = field('练习速度'),
      heading = field('曲单名称'),
      order = field('排序方式')
    const open = manage(rehearsal, '应用设置')
    await button('添加应用').click()
    await open.click()
    await expect(dialog).toContainText(rehearsal)
    await expect(show).toBeChecked()
    await count.fill('1.5')
    await expect(count).toHaveAttribute('aria-invalid', 'true')
    await expect(save).toBeDisabled()
    await count.fill('12')
    await speed.fill('2.1')
    await expect(save).toBeDisabled()
    await speed.fill('1.25')
    await heading.fill('')
    await expect(save).toBeDisabled()
    await heading.fill('末场合奏🎵')
    await order.selectOption({ label: '按曲名' })
    await show.uncheck()
    await page.keyboard.press('Escape')
    await action('继续编辑').click()
    await expect(heading).toHaveValue('末场合奏🎵')
    await snapshot(page, 'settings-fields')
    await commit()
    await close()
    await open.click()
    await expect(count).toHaveValue('12')
    await expect(speed).toHaveValue('1.25')
    await expect(show).not.toBeChecked()
    await expect(heading).toHaveValue('末场合奏🎵')
    await expect(order.locator('option:checked')).toHaveText('按曲名')
    await action('恢复默认').click()
    await expect(count).toHaveValue('4')
    await expect(show).toBeChecked()
    await expect(heading).toHaveValue('排练')
    await expect(order.locator('option:checked')).toHaveText('曲目顺序')
    await action('关闭应用设置').click()
    await action('放弃更改').click()
    await expect(dialog).toBeHidden()
    await open.click()
    await expect(count).toHaveValue('12')
    await action('恢复默认').click()
    await commit()
    await close()
    await open.click()
    await expect(count).toHaveValue('4')
    await expect(save).toBeDisabled()
    await close()
    expect(
      (await events(app)).filter((s) => /^(access|confirm|revoke|settings:PUT):/.test(s)),
    ).toEqual(Array(2).fill(`settings:PUT:${rehearsalId}`))
  })
})

test('设置 409：重读时保留输入，用户确认后才按新设置修订提交', async () => {
  await launch(async (page, app) => {
    const { button, manage } = controls(page)
    const { dialog, action, field, save, commit, close } = settingsPanel(page)
    const open = manage(rehearsal, '应用设置')
    await page.emulateMedia({ colorScheme: 'dark' })
    await button('添加应用').click()
    await open.click()
    const heading = field('曲单名称')
    await heading.fill('当前输入')
    await arrange(app, [], 'settings-conflict')
    await save.click()
    await expect(dialog.getByRole('alert')).toContainText('设置有更新')
    await expect(action('保留我的修改')).toBeEnabled()
    await expect(heading).toHaveValue('当前输入')
    await expect(dialog).toContainText('另一设备')
    await expect(heading).toBeDisabled()
    await expect(save).toHaveCount(0)
    await snapshot(page, 'settings-conflict')
    await action('保留我的修改').click()
    await expect(heading).toHaveValue('当前输入')
    await expect(field('每组曲目数')).toHaveValue('9')
    const log = await events(app)
    expect(log).toContain('conflict:settings')
    expect(log.slice(log.indexOf('conflict:settings'))).toContain(`settings:GET:${rehearsalId}`)
    expect(log.filter((s) => s.startsWith('settings:PUT:'))).toEqual([
      `settings:PUT:${rehearsalId}`,
    ])
    await commit()
    await close()
    await open.click()
    await expect(heading).toHaveValue('当前输入')
    await expect(field('每组曲目数')).toHaveValue('9')
    expect(
      (await events(app)).filter((s) => /^(access|confirm|revoke|settings:PUT):/.test(s)),
    ).toEqual(Array(2).fill(`settings:PUT:${rehearsalId}`))
  })
})

test('设置 PUT 在提交后超时：只重读，采用服务器设置不会再次写入', async () => {
  await launch(async (page, app) => {
    const { button, manage } = controls(page)
    const { dialog, byType, action, save, close } = settingsPanel(page)
    const open = manage(stats, '应用设置')
    await button('添加应用').click()
    await open.click()
    await byType.check()
    await arrange(app, [], 'settings-timeout')
    await save.click()
    await expect(dialog.getByRole('alert')).toContainText('保存结果待确认')
    await expect(action('采用服务器设置')).toBeEnabled()
    await expect(page.locator('.offline-note')).toHaveCount(0)
    await expect(action('保留我的修改')).toHaveCount(0)
    await expect(byType).toBeChecked()
    await expect(byType).toBeDisabled()
    await expect(save).toHaveCount(0)
    await snapshot(page, 'settings-timeout')
    await action('采用服务器设置').click()
    await expect(save).toBeDisabled()
    await close()
    const log = await events(app)
    expect(log).toContain('timeout:settings')
    expect(log.slice(log.indexOf('timeout:settings'))).toContain(`settings:GET:${statsId}`)
    expect(log.filter((s) => /^(access|confirm|revoke|load|index|settings:PUT):/.test(s))).toEqual([
      `settings:PUT:${statsId}`,
    ])
    await expect(open).toBeEnabled()
    await open.click()
    await expect(byType).toBeChecked()
    await expect(save).toBeDisabled()
  })
})

test('模块设置同时列出处理器与可配置应用，读取偏好不会自动添加或授权', async () => {
  await launch(async (page, app) => {
    const { button } = controls(page)
    await button('设置').click()
    await button('模块设置').click()
    await expect(button('处理器设置')).toBeEnabled()
    const region = page.getByRole('region', { name: '应用偏好' })
    await expect(region).not.toContainText(daylist)
    await region.getByRole('button', { name: `设置 ${stats}` }).click()
    const { dialog, byType, close } = settingsPanel(page)
    await expect(dialog).toContainText(stats)
    await expect(byType).toBeEnabled()
    await close()
    await expect(button('处理器设置')).toBeVisible()
    expect(
      (await events(app)).filter((e) => /^(processor|access|settings:PUT|revoke):/.test(e)),
    ).toEqual([])
  })
})

test('dev0-3 模块设置：未添加的应用可保存偏好，切换账号后相互隔离', async () => {
  await launch(async (page, app) => {
    const { button, manage } = controls(page)
    const { dialog, field, commit, close } = settingsPanel(page)
    const quote = field('在依据中显示转写和随记摘录')
    const location = field('用定位点辅助判断移动和停留')
    const gap = field('合并同类活动的最大间隔（分钟）')
    const open = async (changed: boolean) => {
      await button('设置').click()
      await button('模块设置').click()
      await button('设置 活动时间线').click()
      await expect(dialog).toContainText('活动时间线')
      await expect(quote).toBeChecked({ checked: changed })
      await expect(location).toBeChecked({ checked: !changed })
      await expect(gap).toHaveValue(changed ? '8' : '3')
    }
    const leave = async () => {
      await close()
      await button('关闭设置').click()
      await expect(button('活动时间线')).toHaveCount(0)
    }
    const switchAccount = async (name: string) => {
      await button('账号菜单').click()
      await button('退出登录').click()
      await login(page, name)
      await expect(button('账号菜单')).toContainText(name)
    }

    await open(false)
    await quote.check()
    await location.uncheck()
    await gap.fill('8')
    await commit()
    await leave()
    await open(true)
    await leave()
    await switchAccount('other_user')
    await open(false)
    await leave()
    await switchAccount('test_user')
    await open(true)
    await leave()
    await button('添加应用').click()
    await expect(manage('活动时间线', '添加到侧栏')).toBeEnabled()

    const path = '/users/me/module-settings/soundlog.activities.timeline'
    const requests = await events(app)
    expect(requests.filter((e) => !e.endsWith(` GET ${path}`))).toEqual([`1 PUT ${path}`])
    expect(requests).toContain(`2 GET ${path}`)
    expect(requests.at(-1)).toBe(`1 GET ${path}`)
  }, 'web-settings')
})
