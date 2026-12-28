import { contextBridge, ipcRenderer, webFrame } from 'electron'

// The business page never receives the desktop preload, a channel name, or an IPC event.
if (location.href === 'eupho-app://bundle/index.html' && window.top === window) {
  // The first application script can already read concrete colors, including
  // consumers that paint to a canvas rather than substituting CSS variables.
  webFrame.insertCSS(`:root {
    color-scheme: light;
    --eupho-color-background: #fff;
    --eupho-color-surface: #fff;
    --eupho-color-text: #23262c;
    --eupho-color-text-secondary: #6b707b;
    --eupho-color-border: #e6e8ec;
    --eupho-color-primary: #0b795e;
    --eupho-color-on-primary: #fff;
    --eupho-color-focus: #08765d;
    --eupho-color-danger: #c33732;
    --eupho-font-family: system-ui, sans-serif;
    --eupho-font-size-body: 14px; --eupho-font-size-heading: 19px; --eupho-line-height: 1.55;
    --eupho-spacing-sm: 8px; --eupho-spacing-md: 16px; --eupho-page-padding: 20px;
    --eupho-radius-md: 8px; --eupho-control-height: 36px;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      color-scheme: dark;
      --eupho-color-background: #1b1c20;
      --eupho-color-surface: #24262c;
      --eupho-color-text: #f0f1f3;
      --eupho-color-text-secondary: #a5aab3;
      --eupho-color-border: #34363c;
      --eupho-color-primary: #78d7b7;
      --eupho-color-on-primary: #15161a;
      --eupho-color-focus: #78d7b7;
      --eupho-color-danger: #ff9791;
    }
  }`)
  const host = {
    ready: () => ipcRenderer.send('web:ready'),
    setDirty: (value: boolean) => ipcRenderer.send('web:dirty', value),
    setTitle: (value: string) => ipcRenderer.send('web:title', value),
    invoke: (method: string, args: unknown, binary: boolean) =>
      ipcRenderer.invoke('web:call', method, args, binary),
  }
  contextBridge.exposeInMainWorld('euphoHost', host)
  contextBridge.executeInMainWorld({
    func: () => {
      // Defense in depth for reviewed frontends. CSP connect-src does not
      // govern peer connections; this is not an OS-level network sandbox.
      for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) {
        Object.defineProperty(window, name, {
          value: undefined,
          writable: false,
          configurable: false,
        })
      }
      const host = (window as Window & typeof globalThis & { euphoHost: HostPort }).euphoHost
      type HostPort = {
        ready(): void
        setDirty(value: boolean): void
        setTitle(value: string): void
        invoke(
          method: string,
          args: unknown,
          binary: boolean,
        ): Promise<{
          code?: string
          appError?: { code: string; message: string; details?: unknown }
          value?: unknown
          execution?: string
          attachment?: { type: string; size: number; buffer: ArrayBuffer }
        }>
      }
      const api = Object.assign(new EventTarget(), {
        runtime: Object.freeze({ version: '1.0', platform: 'desktop', storage: 'temporary' }),
        ready: () => host.ready(),
        setDirty(value: boolean) {
          if (typeof value !== 'boolean') throw new TypeError('未保存状态必须是布尔值。')
          host.setDirty(value)
        },
        setTitle(value: string) {
          if (typeof value !== 'string') throw new TypeError('应用标题必须是字符串。')
          host.setTitle(value)
        },
        async call(method: string, args: unknown = {}, options: { responseType?: string } = {}) {
          const responseType = options?.responseType
          if (
            !options ||
            typeof options !== 'object' ||
            Array.isArray(options) ||
            'body' in options ||
            (responseType !== undefined && responseType !== 'json' && responseType !== 'blob')
          )
            throw Object.assign(new Error('不支持该请求类型或发送附件。'), {
              source: 'platform',
              code: 'unsupported-operation',
              execution: 'not_started',
            })
          let reply
          try {
            reply = await host.invoke(method, args, responseType === 'blob')
          } catch {
            throw Object.assign(new Error('应用调用结果无法确认。'), {
              source: 'platform',
              code: 'request-failed',
              execution: 'unknown',
            })
          }
          if (reply.appError) {
            const { code, message, details } = reply.appError
            throw Object.assign(new Error(message), {
              source: 'app',
              code,
              ...(details !== undefined && { details }),
            })
          }
          if (reply.code)
            throw Object.assign(new Error('应用请求未完成。'), {
              source: 'platform',
              code: reply.code,
              execution: reply.execution,
            })
          if (responseType !== 'blob') return reply.value
          // Construct in the page realm. A zero-byte result still needs an explicit attachment.
          const file = reply.attachment
          if (file && file.buffer instanceof ArrayBuffer && file.buffer.byteLength === file.size) {
            const blob = new Blob([file.buffer], { type: file.type })
            if (blob.size === file.size) return blob
          }
          throw Object.assign(new Error('应用附件交付不完整。'), {
            source: 'platform',
            code: 'invalid-response',
            execution: 'unknown',
          })
        },
      })
      Object.defineProperty(window, 'eupho', { value: Object.freeze(api) })
      matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () =>
        api.dispatchEvent(new Event('themechange')),
      )
    },
  })
  ipcRenderer.on('web:leave', (_event, serial: number, kind: string) => {
    if (kind !== 'backrequest' && kind !== 'beforeclose') return
    const handled = contextBridge.executeInMainWorld({
      func: (name: string) => {
        const api = (window as Window & typeof globalThis & { eupho: EventTarget }).eupho
        return !api.dispatchEvent(new Event(name, { cancelable: name === 'backrequest' }))
      },
      args: [kind],
    })
    ipcRenderer.send('web:ack', serial, handled === true)
  })
}
