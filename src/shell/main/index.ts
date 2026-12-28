import { app, BrowserWindow, dialog, nativeTheme, protocol } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { registerDesktop } from './desktop'
import { build, desktopName, profileFor, profileRoot, storageName } from './environment'

const ui = join(__dirname, '../../ui')
protocol.registerSchemesAsPrivileged([
  { scheme: 'eupho-app', privileges: { standard: true, secure: true } },
])
const page = join(ui, 'index.html')
let current: BrowserWindow | null = null
let host: Awaited<ReturnType<typeof registerDesktop>>
let closing = false
let quitting = false

async function drainRecording(window: BrowserWindow | null) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    if (window && !window.isDestroyed() && !window.webContents.isCrashed()) {
      window.webContents.send('ear:micShutdown')
      await Promise.race([
        host.awaitMicStop(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('录音收尾超时')), 5000)
        }),
      ])
      return
    }
  } catch {
    // The renderer may have failed to drain, or the final archive may have failed.
  } finally {
    clearTimeout(timer)
  }
  if (host.recording()) await host.shutdown()
  dialog.showErrorBox(
    '未确认录音完整保存',
    '录音末尾可能不完整。请保留录音暂存并检查已保存的分段。',
  )
}

// A quit may race a native close. Only one renderer drain is necessary.
function requestClose(window: BrowserWindow | null, quit: boolean) {
  quitting ||= quit
  if (closing) return
  closing = true
  void host
    .closeWeb()
    .then(async (allowed) => {
      if (!allowed) {
        closing = false
        quitting = false
        return
      }
      if (host.recording()) await drainRecording(window)
      closing = false
      if (quitting) {
        quitting = false
        app.quit()
      } else if (window && !window.isDestroyed()) window.close()
    })
    .catch(() => {
      closing = false
      quitting = false
      dialog.showErrorBox('未能安全关闭', '请检查应用和录音状态后重试。')
    })
}

function windowBackground() {
  return nativeTheme.shouldUseDarkColors ? '#1b1c20' : '#ffffff'
}

function windowsControls() {
  return {
    color: '#00000000',
    symbolColor: nativeTheme.shouldUseDarkColors ? '#f0f1f3' : '#23262c',
    height: 44,
  }
}

async function createWindow() {
  const window = new BrowserWindow({
    title: desktopName,
    width: 1120,
    height: 760,
    minWidth: 800,
    minHeight: 640,
    show: false,
    ...(process.platform === 'darwin' && {
      titleBarStyle: 'hidden' as const,
      trafficLightPosition: { x: 14, y: 20 },
    }),
    ...(process.platform === 'win32' && {
      icon: join(ui, 'eupho.ico'),
      titleBarStyle: 'hidden' as const,
      titleBarOverlay: windowsControls(),
      autoHideMenuBar: true,
    }),
    backgroundColor: windowBackground(),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  })

  current = window
  const updateTheme = () => {
    if (window.isDestroyed()) return
    window.setBackgroundColor(windowBackground())
    if (process.platform === 'win32') window.setTitleBarOverlay(windowsControls())
  }
  nativeTheme.on('updated', updateTheme)
  window.once('closed', () => nativeTheme.off('updated', updateTheme))
  window.on('close', (event) => {
    if (!host.recording() && !host.hasWeb() && !closing) return
    event.preventDefault()
    requestClose(window, false)
  })
  window.webContents.on('render-process-gone', () => {
    host.reset()
    if (host.recording()) {
      void host.shutdown()
      dialog.showErrorBox(
        '录音窗口异常关闭',
        '正在封存已收到的音频，末尾可能不完整。请保留暂存并核对分段。',
      )
    }
  })
  window.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) {
      host.discardWeb()
      if (host.recording()) void host.shutdown()
    }
  })
  window.on('closed', () => {
    current = null
    host.reset()
  })
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  await window.loadFile(page)
  if (!window.isDestroyed()) window.show()
}

function openWindow() {
  void createWindow().catch(() => {
    console.error(`${desktopName} 窗口加载失败，请检查构建产物。`)
    app.exit(1)
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

async function initialize() {
  app.setName(desktopName)
  if (process.platform === 'darwin') app.dock?.setIcon(join(ui, 'eupho-dock.png'))
  host = await registerDesktop(
    join(app.getPath('userData'), profileFor(build).directory),
    pathToFileURL(page).href,
    () => current,
  )
  app.on('before-quit', (event) => {
    if (host.recording() || host.hasWeb() || closing) {
      event.preventDefault()
      requestClose(current, true)
    }
  })
  openWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow()
  })
}

function startupFailed() {
  dialog.showErrorBox(
    `${desktopName} 启动失败`,
    '本地存储无法打开或升级，请保留数据目录并检查版本、磁盘空间和备份。',
  )
  app.exit(1)
}

try {
  // Electron 45 chooses the macOS keychain service from app.name during startup,
  // before ready. Keep the existing service as well as Chromium's Local State and
  // the single-instance lock; changing only the SQLite subdirectory is not enough.
  if (app.getName() === desktopName) app.setName(storageName)
  const root = profileRoot(app)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  app.setPath('userData', root)
  app.setPath('sessionData', root)
  if (!app.requestSingleInstanceLock()) app.quit()
  else void app.whenReady().then(initialize).catch(startupFailed)
} catch {
  // Do not fall back to a new identity or expose the user's path in a stack trace.
  startupFailed()
}
