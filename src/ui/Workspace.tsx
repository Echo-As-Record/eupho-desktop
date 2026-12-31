import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AppSummary, AppView } from '../contracts/apps'
import type { OnlineProcessor } from '../contracts/processors'
import type { CollectorId, Library, Selection, WebHandle } from '../contracts/desktop'
import { Brand, Warning } from './Brand'
import { Icon } from './Icon'
import { Target, Message, environmentLabel } from './Connection'
import { QuickFind } from './QuickFind'
import type { Session } from './useSession'
import { CheckFiles, LibraryList } from './LibraryList'
import { CaptureCenter } from './CaptureCenter'
import { TransferCenter } from './TransferCenter'
import { useRemoteFiles, RefreshFiles } from './RemoteLibrary'
import { useTransfers, type TransferView } from './useTransfers'
import { SettingsDialog, type SettingsGroup } from './SettingsDialog'
import { AppCatalog, AppMark, useCatalog, webIssue } from './apps/AppCatalog'
import { AppEditor } from './apps/AppEditor'
import { WebSurface } from './apps/WebSurface'
import { WebMenu } from './apps/WebMenu'
import { ModuleSettings } from './ModuleSettings'
import './workspace.css'

type Page = 'library' | 'capture' | 'sync' | 'catalog' | 'app'
const titles = {
  library: '资料库',
  capture: '录音与导入',
  sync: '上传管理',
  catalog: '应用',
  app: '应用',
}

function syncLabel(view: TransferView, offline: boolean) {
  if (offline) return '等待联网'
  if (!view.status) return view.problem ? '暂不可用' : '正在检查'
  const { policy, jobs, downloading } = view.status
  if (downloading) return '下载中'
  if (policy.paused) return '已暂停'
  if (jobs.some((j) => j.state === 'blocked')) return '需要处理'
  if (jobs.some((j) => j.state === 'sending')) return `上传中 · ${jobs.length}`
  if (jobs.length && jobs.every((j) => j.state === 'paused')) return '任务已暂停'
  return jobs.length ? `${jobs.length} 项待上传` : ''
}

export function Workspace({
  session,
  back,
  openServer,
}: {
  session: Session
  back: () => void
  openServer: () => void
}) {
  const { snapshot, run, sync, busy, pending, feedback } = session
  const { user, offline } = snapshot
  const [page, setPage] = useState<Page>('library')
  const [reviewLocal, setReviewLocal] = useState(false)
  const [method, setMethod] = useState<CollectorId>('microphone')
  const [file, setFile] = useState<Selection | null>(null)
  const [settings, setSettings] = useState<SettingsGroup | null>(null)
  const [preferences, setPreferences] = useState<AppSummary | OnlineProcessor | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [search, setSearch] = useState(false)
  const [focusItem, setFocusItem] = useState<{ id: string } | null>(null)
  const [inspectApp, setInspectApp] = useState<string | null>(null)
  const accountPanel = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<AppView | null>(null)
  const [opening, setOpening] = useState<AppSummary | null>(null)
  const [web, setWeb] = useState<{ app: AppSummary; handle?: WebHandle } | null>(null)
  const [managing, setManaging] = useState(false)
  const [menuTicket, setMenuTicket] = useState<string | null>(null)
  const [accountOpen, setAccountOpen] = useState(false)
  const leaving = useRef(false)
  const canLeave = useRef(() => true)
  const catalog = useCatalog(session)
  const view = useTransfers(session)
  // Browsing guest files must never redirect a new recording or import.
  const destination: Library = user ? 'account' : 'local'
  const unlinked = user ? snapshot.localItems.length : 0
  const reviewing = page === 'library' && reviewLocal && unlinked > 0
  const library = reviewing ? 'local' : destination
  const remote = useRemoteFiles(session, page === 'library' && library === 'account')
  const transferring = /^[a-f0-9-]{36}$/.test(pending)
  const selected = page === 'library' ? library : page
  const enabled = catalog.items.filter((m) => m.enabled)
  // A failed directory refresh may empty the list without invalidating the view.
  const railApps =
    web?.handle && !enabled.some((item) => item.id === web.app.id) ? [web.app, ...enabled] : enabled
  const handle = web?.handle
  const showingWeb = !!handle && !managing
  const menuOpen = showingWeb && handle.webTicket === menuTicket
  const displayed = active?.app ?? web?.app ?? opening
  const activeName =
    displayed &&
    `${displayed.name}${web?.handle?.dirty ? ' · 未保存' : ''}${web?.handle?.title ? ` — ${web.handle.title}` : ''}`
  const canSearch = !busy && !settings && !preferences && !view.editing && !menuOpen
  const canMenu = showingWeb && canSearch && !search && !accountOpen && !offline
  useLayoutEffect(() => {
    if (!web?.handle) return
    return window.ear.onWebEvent((event) => {
      if (event.webTicket !== web.handle?.webTicket) return
      if (event.kind === 'status') setWeb({ app: web.app, handle: event })
      else if (event.kind === 'search') {
        if (canSearch) setSearch(true)
      } else if (event.kind === 'menu') {
        if (canMenu) setMenuTicket(event.webTicket)
      } else if (event.kind === 'crash') {
        setManaging(false)
        setWeb({ app: web.app })
        feedback('应用页面意外关闭，请重新加载。')
      } else if (
        event.kind === 'invalidated' ||
        event.kind === 'permission-review' ||
        !leaving.current
      ) {
        setWeb(null)
        setManaging(false)
        setInspectApp(web.app.id)
        setPage('catalog')
        if (event.kind === 'permission-review')
          feedback('应用权限已变化。请点「刷新」核对上次操作所需的权限。')
        if (event.kind === 'closed') void catalog.refresh()
      }
    })
  }, [web, canSearch, canMenu, feedback, catalog.refresh])
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (!canSearch || e.isComposing || e.repeat || e.altKey || e.shiftKey) return
      if (document.querySelector('dialog[open]') && !search) return
      if (canMenu && e.key === 'F6' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault()
        setMenuTicket(handle.webTicket)
        return
      }
      if ((!e.metaKey && !e.ctrlKey) || e.key.toLowerCase() !== 'k') return
      e.preventDefault()
      accountPanel.current?.hidePopover()
      setSearch(!search)
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [canSearch, search, canMenu, handle])
  function leave() {
    if (!canLeave.current()) return false
    if (file && !window.confirm('放弃本次导入？已填写的信息不会保留，源文件不会被修改。'))
      return false
    setFile(null)
    setFocusItem(null)
    setReviewLocal(false)
    setInspectApp(null)
    setWeb(null)
    setManaging(false)
    if (active) {
      void window.ear.appClose(active.ticket)
      setActive(null)
    }
    feedback('')
    return true
  }
  async function navigate(next: () => void) {
    if (leaving.current) return
    if (web?.handle) {
      leaving.current = true
      try {
        const reply = await window.ear.webLeave(web.handle.webTicket)
        if (!reply.ok) {
          feedback(reply.error)
          return
        }
        if (!reply.value) return
      } finally {
        leaving.current = false
      }
    }
    if (leave()) next()
  }
  function go(next: Page, inspect: string | null = null) {
    if (next === page && next !== 'catalog' && !reviewing) return
    void navigate(() => {
      setPage(next)
      if (next === 'catalog') {
        setInspectApp(inspect)
        void catalog.refresh()
      }
    })
  }
  function openApp(app: AppSummary) {
    if (webIssue(app)) return go('catalog', app.id)
    if (busy || app.id === active?.app.id) return
    if (web?.handle && web.app.id === app.id) {
      setManaging(false)
      return
    }
    void navigate(() => startApp(app))
  }
  function startApp(app: AppSummary) {
    setOpening(app)
    if (app.webStatus) setWeb({ app })
    setPage(app.webStatus ? 'app' : 'catalog')
    void run(
      'appOpen',
      () => window.ear.appOpen(app.id, app.app_revision),
      (view) => {
        if ('webTicket' in view) setWeb({ app, handle: view })
        else {
          setWeb(null)
          setActive(view)
        }
        setPage('app')
      },
    ).finally(() => setOpening(null))
  }
  function closeApp() {
    setPreferences(null)
    if (active) void window.ear.appClose(active.ticket)
    setActive(null)
    setPage('catalog')
    void catalog.refresh()
    feedback('应用或权限有变，请重新打开。')
  }
  function refreshApps() {
    feedback('')
    void catalog.refresh(true)
  }
  function openSettings(group: SettingsGroup) {
    if (!canLeave.current()) return
    feedback('')
    setSettings(group)
  }
  function chooseFile() {
    void run(
      'select',
      () => window.ear.select(destination),
      (selected) => {
        if (!selected) return
        setFile(selected)
        setMethod('file-import')
        setReviewLocal(false)
        setPage('capture')
      },
    )
  }
  function saved() {
    setFile(null)
    setFocusItem(null)
    setReviewLocal(false)
    setPage('library')
  }
  const logout = (localOnly: boolean) => {
    if (!leave()) return
    setPage('library')
    void run(localOnly ? 'local' : 'logout', () => window.ear.logout(localOnly), sync)
  }
  const syncStatus = syncLabel(view, offline)
  const emptyLibrary =
    library === 'local'
      ? !snapshot.localItems.length
      : !snapshot.items.length && !remote.rows.length && !remote.cursor
  const captureActions = (
    <div className="new-audio">
      <button
        className="quiet"
        disabled={busy}
        title="选择 M4A 文件"
        onClick={() => {
          if (snapshot.collectors.settings['file-import'].enabled) chooseFile()
          else {
            setMethod('file-import')
            go('capture')
          }
        }}
      >
        <Icon name="import" />
        导入音频
      </button>
      <button
        disabled={busy}
        onClick={() => {
          setMethod('microphone')
          go('capture')
        }}
      >
        <Icon name="mic" />
        新建录音
      </button>
    </div>
  )
  const toggleLabel = collapsed ? '展开侧栏' : '收起侧栏'
  const accountAction = (fn: () => void) => {
    accountPanel.current?.hidePopover()
    fn()
  }
  return (
    <div className="workspace" data-collapsed={collapsed}>
      <div className="sidebar">
        <div className="rail-head">
          <button
            type="button"
            className="plain rail-switch"
            aria-label={toggleLabel}
            aria-expanded={!collapsed}
            title={toggleLabel}
            onClick={() => setCollapsed(!collapsed)}
          >
            <Icon name="sidebar" size={17} />
          </button>
          <Brand />
        </div>
        <nav aria-label="主导航">
          <button
            className="find-trigger"
            aria-label="快速查找"
            aria-haspopup="dialog"
            aria-keyshortcuts="Meta+K Control+K"
            title="快速查找 (⌘ / Ctrl + K)"
            disabled={!canSearch}
            onClick={() => setSearch(true)}
          >
            <Icon name="search" size={18} />
            <span className="rail-text">快速查找</span>
            <kbd>{navigator.platform.startsWith('Mac') ? '⌘ K' : 'Ctrl K'}</kbd>
          </button>
          <button
            aria-label={titles.library}
            title={titles.library}
            aria-current={page === 'library' ? 'page' : undefined}
            disabled={busy}
            onClick={() => go('library')}
          >
            <Icon name="library" size={19} />
            <span className="rail-text">{titles.library}</span>
          </button>
          <button
            aria-label={titles.capture}
            title={titles.capture}
            aria-current={page === 'capture' ? 'page' : undefined}
            disabled={busy}
            onClick={() => {
              if (page !== 'capture') setMethod('microphone')
              go('capture')
            }}
          >
            <Icon name="capture" size={19} />
            <span className="rail-text">{titles.capture}</span>
          </button>
          {user && (catalog.supported || showingWeb) && (
            <>
              <div className="group-label">我的应用</div>
              {railApps.map((app) => {
                const current = showingWeb && web?.app.id === app.id
                return (
                  <div key={app.id} className={current ? 'web-link' : undefined}>
                    <button
                      aria-label={app.name}
                      aria-description={current && handle.dirty ? '未保存' : undefined}
                      title={current ? (activeName ?? app.name) : (webIssue(app) ?? app.name)}
                      className="app-link"
                      aria-current={displayed?.id === app.id ? 'page' : undefined}
                      disabled={busy || offline}
                      onClick={() => openApp(app)}
                    >
                      <AppMark app={app} />
                      <span className="rail-text">{app.name}</span>
                      {current && handle.dirty && (
                        <span className="dirty-mark" aria-hidden="true" />
                      )}
                    </button>
                    {current && (
                      <button
                        className="web-menu-trigger"
                        aria-label="应用菜单"
                        title="应用菜单 (F6)"
                        aria-haspopup="dialog"
                        aria-expanded={menuOpen}
                        aria-keyshortcuts="F6"
                        disabled={busy || offline}
                        onClick={() => setMenuTicket(handle.webTicket)}
                      >
                        <Icon name="more" />
                      </button>
                    )}
                  </div>
                )
              })}
              <button
                className="add-app"
                aria-label="添加应用"
                title="添加应用"
                aria-current={page === 'catalog' && !opening ? 'page' : undefined}
                disabled={busy}
                onClick={() => go('catalog')}
              >
                <Icon name="plus" size={19} />
                <span className="rail-text">添加应用</span>
              </button>
            </>
          )}
        </nav>
        {user && (
          <button
            className="sync-link"
            aria-label={titles.sync}
            title={syncStatus ? `${titles.sync} · ${syncStatus}` : titles.sync}
            aria-current={page === 'sync' ? 'page' : undefined}
            disabled={busy && !transferring}
            onClick={() => go('sync')}
          >
            <Icon name="upload" size={19} />
            <span className="rail-text">{titles.sync}</span>
            {syncStatus && <small>{syncStatus}</small>}
          </button>
        )}
        <button
          className="settings-trigger"
          title="设置"
          aria-label="设置"
          disabled={busy || view.editing || !!file}
          aria-haspopup="dialog"
          onClick={() => openSettings('account')}
        >
          <Icon name="gear" size={18} />
          <span className="rail-text">设置</span>
        </button>
        <footer>
          {user ? (
            <>
              <button
                className="profile"
                aria-label="账号菜单"
                aria-haspopup="dialog"
                title={`${user.username} · ${snapshot.origin}`}
                popoverTarget="current-account"
                disabled={busy || view.editing}
              >
                <span className="avatar" aria-hidden="true">
                  {user.username[0]?.toUpperCase()}
                </span>
                <span className="rail-text">
                  <b>{user.username}</b>
                  <small data-online={!!snapshot.info && !offline}>
                    {offline ? '离线' : environmentLabel(snapshot)}
                  </small>
                </span>
                <Icon name="expand" size={15} />
              </button>
              <div
                ref={accountPanel}
                popover="auto"
                id="current-account"
                onToggle={(event) => setAccountOpen(event.currentTarget.matches(':popover-open'))}
                className="account-pop"
                role="dialog"
                aria-label="当前账号"
              >
                <div>
                  <b>{user.username}</b>
                  <small>{snapshot.remembered ? '已记住登录' : '仅本次登录'}</small>
                </div>
                <Target snapshot={snapshot} />
                <button
                  disabled={busy || !!file}
                  onClick={() => accountAction(() => openSettings('account'))}
                >
                  <Icon name="person" />
                  账号设置
                </button>
                {offline && (
                  <button disabled={busy} onClick={() => accountAction(() => session.refresh())}>
                    <Icon name="refresh" />
                    重新连接
                  </button>
                )}
                <button disabled={busy} onClick={() => accountAction(() => logout(false))}>
                  <Icon name="logout" />
                  退出登录
                </button>
              </div>
            </>
          ) : (
            <button
              className="quiet wide"
              title="返回登录"
              aria-label="返回登录"
              disabled={busy && pending !== 'init'}
              onClick={() => {
                if (leave()) back()
              }}
            >
              <Icon name="back" />
              <span className="rail-text">返回登录</span>
            </button>
          )}
        </footer>
      </div>
      <div className="page" data-page={page} data-web={showingWeb}>
        {!showingWeb && (
          <header>
            <div className="page-title">
              {web && (
                <button
                  className="plain"
                  aria-label="返回应用目录"
                  title="返回应用目录"
                  disabled={busy}
                  onClick={() => go('catalog')}
                >
                  <Icon name="back" size={19} />
                </button>
              )}
              {reviewing && (
                <button
                  className="plain"
                  aria-label="返回资料库"
                  title="返回资料库"
                  disabled={busy}
                  onClick={() => go('library')}
                >
                  <Icon name="back" size={19} />
                </button>
              )}
              {displayed && <AppMark app={displayed} />}
              <h1 title={activeName ?? undefined}>
                {reviewing ? '未关联文件' : (activeName ?? titles[page])}
              </h1>
              {!user && <span className="guest">未登录</span>}
            </div>
            <div id="page-actions">
              {web?.handle && (
                <button
                  className="plain"
                  disabled={busy}
                  onClick={() => {
                    feedback('')
                    setManaging(false)
                  }}
                >
                  返回应用
                </button>
              )}
              {page === 'library' &&
                (reviewing ? null : emptyLibrary ? (
                  <>
                    <CheckFiles session={session} library={library} />
                    {library === 'account' && <RefreshFiles remote={remote} />}
                  </>
                ) : (
                  captureActions
                ))}
              {(page === 'catalog' || web?.handle) && user && !offline && !opening && (
                <button
                  className="plain"
                  title={web ? '刷新应用信息与权限' : '刷新'}
                  disabled={busy || catalog.pending}
                  onClick={refreshApps}
                >
                  <Icon name="refresh" size={16} />
                  刷新
                </button>
              )}
              {page === 'sync' && user && (
                <button
                  className="plain"
                  disabled={busy || view.editing}
                  onClick={() => openSettings('receiver')}
                  aria-haspopup="dialog"
                >
                  <Icon name="settings" size={16} />
                  自动上传设置
                </button>
              )}
            </div>
          </header>
        )}
        <div className="content" key={active?.ticket ?? selected}>
          {offline && (
            <aside className="offline-note">
              <Icon name="offline" /> 离线模式
              <button className="link" disabled={busy} onClick={() => session.refresh()}>
                <Icon name="refresh" size={15} />
                重新连接
              </button>
            </aside>
          )}
          {!user && pending === 'init' ? (
            <div role="status">正在读取本机资料…</div>
          ) : (
            !settings && !preferences && <Message session={session} />
          )}
          {session.localExit && (
            <div className="fallback">
              服务器未确认退出。仅退出本机后，服务器上的登录可能仍有效。
              <button className="quiet" disabled={busy} onClick={() => logout(true)}>
                仅退出本机
              </button>
            </div>
          )}
          {page === 'library' && (
            <>
              {unlinked > 0 && !reviewing && (
                <button
                  className="unlinked-files"
                  disabled={busy}
                  onClick={() => {
                    feedback('')
                    setFocusItem(null)
                    setReviewLocal(true)
                  }}
                >
                  <Icon name="local" /> 本机有 {unlinked} 个未关联文件
                  <span>查看</span>
                  <Icon name="forward" size={15} />
                </button>
              )}
              {library === 'local' && (
                <div className="local-privacy">
                  <Icon name="local" />
                  <span>仅存本机，共用此电脑账户的人可见。</span>
                </div>
              )}
              <div className="panels server-panel library">
                <LibraryList
                  remote={remote}
                  transfers={view.status}
                  manageUploads={() => go('sync')}
                  emptyActions={captureActions}
                  session={session}
                  library={library}
                  focusItem={focusItem}
                  onClaim={(id: string) => {
                    setFocusItem({ id })
                    setReviewLocal(false)
                  }}
                />
              </div>
            </>
          )}
          {page === 'capture' && (
            <CaptureCenter
              session={session}
              library={destination}
              method={method}
              changeMethod={setMethod}
              policy={view.status?.policy}
              openSettings={() => openSettings('capture')}
              chooseFile={chooseFile}
              file={file}
              cancel={() => setFile(null)}
              saved={saved}
            />
          )}
          {page === 'sync' && user && (
            <TransferCenter
              session={session}
              view={view}
              openSettings={openSettings}
              browse={() => go('library')}
            />
          )}
          {page === 'catalog' &&
            user &&
            !offline &&
            (opening ? (
              <div className="empty" aria-live="polite">
                正在打开应用…
              </div>
            ) : (
              <AppCatalog
                catalog={catalog}
                open={openApp}
                busy={busy}
                inspect={inspectApp}
                configure={setPreferences}
              />
            ))}
          {web &&
            user &&
            (opening ? (
              <div className="empty" aria-live="polite">
                正在打开应用…
              </div>
            ) : !web.handle ? (
              <div className="empty">
                <button disabled={busy || offline} onClick={() => openApp(web.app)}>
                  重新加载
                </button>
              </div>
            ) : managing ? (
              <AppCatalog
                managing
                inspect={web.app.id}
                catalog={catalog}
                open={openApp}
                busy={busy}
                configure={setPreferences}
              />
            ) : (
              <>
                {catalog.issue && <div role="alert">{catalog.issue}</div>}
                <WebSurface
                  ticket={web.handle.webTicket}
                  hidden={
                    !!settings || !!preferences || search || accountOpen || menuOpen || offline
                  }
                />
              </>
            ))}
          {page === 'app' && active && user && (
            <AppEditor
              key={active.ticket}
              offline={offline}
              view={active}
              invoke={catalog.invoke}
              canLeave={canLeave}
              close={closeApp}
              manage={() => go('catalog', active.app.id)}
              configuring={!!preferences}
              {...(active.app.has_settings &&
                !offline && { configure: () => setPreferences(active.app) })}
            />
          )}
        </div>
        <Warning />
      </div>
      {menuOpen && web && (
        <WebMenu
          app={web.app}
          handle={handle}
          refreshing={catalog.pending}
          close={() => setMenuTicket(null)}
          manage={() => {
            feedback('')
            setManaging(true)
            void catalog.refresh()
          }}
          refresh={refreshApps}
          reload={() => void navigate(() => startApp(web.app))}
          exit={() => go('catalog')}
        />
      )}
      {search && canSearch && (
        <QuickFind
          snapshot={snapshot}
          close={() => setSearch(false)}
          apps={offline ? [] : enabled}
          openApp={openApp}
          openItem={(library, id) => {
            void navigate(() => {
              setReviewLocal(library === 'local' && !!user)
              setFocusItem({ id })
              setPage('library')
            })
          }}
          pages={[
            { label: titles.library, icon: 'library', select: () => go('library') },
            { label: titles.capture, icon: 'capture', select: () => go('capture') },
            ...(user && catalog.supported && !offline
              ? [{ label: '添加应用', icon: 'apps' as const, select: () => go('catalog') }]
              : []),
            ...(user
              ? [{ label: titles.sync, icon: 'transfers' as const, select: () => go('sync') }]
              : []),
            ...(!file
              ? [{ label: '设置', icon: 'gear' as const, select: () => openSettings('account') }]
              : []),
          ]}
        />
      )}
      {preferences && user && (
        <ModuleSettings
          key={JSON.stringify([
            snapshot.origin,
            user.id,
            preferences.id,
            'app_revision' in preferences ? preferences.app_revision : preferences.version,
          ])}
          target={preferences}
          session={session}
          close={() => setPreferences(null)}
        />
      )}
      {settings && (
        <SettingsDialog
          initial={settings}
          session={session}
          view={view}
          close={() => setSettings(null)}
          catalog={catalog}
          configureModule={setPreferences}
          login={back}
          openServer={openServer}
        />
      )}
    </div>
  )
}
