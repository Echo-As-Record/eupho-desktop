import { dialog, type BrowserWindow, type WebContentsView } from 'electron'

// Host-initiated, per-window hints only. A renderer can consume a back request,
// but it never gets the authority to approve, postpone or veto destruction.
export function bindWebLifecycle(
  win: BrowserWindow,
  view: WebContentsView,
  id: string,
  controller: AbortController,
  valid: (event: Electron.IpcMainEvent) => boolean,
  status: (title: string, dirty: boolean) => void,
  shortcut: (kind: 'search' | 'menu') => void,
) {
  const wc = view.webContents
  const { signal } = controller
  let dirty = false
  let title = ''
  let sequence = 0
  let reply: ((handled: boolean | null) => void) | undefined
  let closing: Promise<boolean> | undefined

  wc.ipc.on('web:dirty', (event, value: unknown) => {
    if (!valid(event) || typeof value !== 'boolean' || dirty === value) return
    dirty = value
    status(title, dirty)
  })
  wc.ipc.on('web:title', (event, value: unknown) => {
    if (
      !valid(event) ||
      typeof value !== 'string' ||
      value.length > 256 ||
      /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)
    )
      return
    title = Array.from(value.trim()).slice(0, 80).join('')
    status(title, dirty)
  })
  wc.ipc.on('web:ack', (event, serial: unknown, handled: unknown) => {
    if (valid(event) && serial === sequence && typeof handled === 'boolean') reply?.(handled)
  })
  signal.addEventListener('abort', () => reply?.(null), { once: true })

  function notify(kind: 'backrequest' | 'beforeclose') {
    return new Promise<boolean | null>((resolve) => {
      const timer = setTimeout(() => reply?.(null), 750)
      reply = (handled) => {
        clearTimeout(timer)
        reply = undefined
        resolve(handled)
      }
      try {
        wc.send('web:leave', ++sequence, kind)
      } catch {
        reply(null)
      }
    })
  }

  async function leave() {
    const wasDirty = dirty
    const stalled = (await notify('beforeclose')) === null
    if (signal.aborted) return false
    if (stalled || wasDirty || dirty) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning',
        defaultId: 0,
        cancelId: 0,
        noLink: true,
        signal,
        buttons: stalled ? ['继续等待', '强制关闭'] : ['继续编辑', '放弃更改并关闭'],
        message: stalled ? '应用未响应，是否强制关闭？' : '应用有未保存的更改，仍要关闭吗？',
        detail: `${id}\n关闭后，未保存的内容可能丢失。`,
      })
      if (response !== 1 || signal.aborted) return false
    }
    controller.abort('closed')
    return true
  }

  function requestClose() {
    if (closing) return closing
    // A real close takes priority over a pending back event.
    reply?.(null)
    closing = leave()
      .catch(() => false)
      .finally(() => {
        closing = undefined
      })
    return closing
  }
  function back() {
    if (signal.aborted || closing || reply || !view.getVisible()) return
    void notify('backrequest').then((handled) => {
      if (!handled && !closing && !signal.aborted) void requestClose()
    })
  }
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.isComposing || !view.getVisible()) return
    const mac = process.platform === 'darwin'
    const primary = mac ? input.meta && !input.control : input.control && !input.meta
    if (primary && !input.alt && !input.shift && input.key.toLowerCase() === 'k') {
      event.preventDefault()
      if (!input.isAutoRepeat) shortcut('search')
      return
    }
    if (input.key === 'F6' && !input.alt && !input.shift && !input.control && !input.meta) {
      event.preventDefault()
      if (!input.isAutoRepeat) shortcut('menu')
      return
    }
    if (primary && !input.alt && ['+', '=', '-', '0'].includes(input.key)) {
      event.preventDefault()
      const step = input.key === '-' ? -1 : 1
      const percent = input.key === '0' ? 100 : Math.round(wc.getZoomFactor() * 100) + step * 10
      wc.setZoomFactor(Math.min(200, Math.max(80, percent)) / 100)
      return
    }
    // Option+Left is a text-editing shortcut on macOS, not a back request.
    if (input.shift || input.control) return
    if (
      mac
        ? input.meta && !input.alt && input.code === 'BracketLeft'
        : input.alt && !input.meta && input.key === 'ArrowLeft'
    ) {
      event.preventDefault()
      if (!input.isAutoRepeat) back()
    }
  })
  const commandBack = (event: Electron.Event, command: string) => {
    if (command === 'browser-backward' && view.getVisible()) {
      event.preventDefault()
      back()
    }
  }
  const swipe = (_event: Electron.Event, direction: string) => {
    if (direction === 'left') back()
  }
  win.on('app-command', commandBack)
  win.on('swipe', swipe)
  signal.addEventListener(
    'abort',
    () => {
      win.off('app-command', commandBack)
      win.off('swipe', swipe)
    },
    { once: true },
  )
  return requestClose
}
