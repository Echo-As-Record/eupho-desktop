import { useLayoutEffect, useRef } from 'react'
import type { AppSummary } from '../../contracts/apps'
import type { WebHandle } from '../../contracts/desktop'
import { Icon } from '../Icon'
import { AppMark } from './AppCatalog'

// Only the workspace owns these actions. A page title is not an app identity.
export function WebMenu({
  app,
  handle,
  refreshing,
  close,
  manage,
  refresh,
  reload,
  exit,
}: {
  app: AppSummary
  handle: WebHandle
  refreshing: boolean
  close: () => void
  manage: () => void
  refresh: () => void
  reload: () => void
  exit: () => void
}) {
  const modal = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = modal.current!
    node.showModal()
    return () => node.close()
  }, [])
  function choose(action: () => void) {
    close()
    action()
  }
  return (
    <dialog
      ref={modal}
      className="web-menu"
      aria-label="应用菜单"
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div>
        <header>
          <AppMark app={app} />
          <div>
            <b>{app.name}</b>
            {handle.dirty && <span>未保存</span>}
            <code>{app.id}</code>
            {handle.title && (
              <small>
                当前页：<bdi>{handle.title}</bdi>
              </small>
            )}
          </div>
          <button className="plain" aria-label="返回应用" title="返回应用 (Esc)" onClick={close}>
            <Icon name="close" />
          </button>
        </header>
        <button className="plain" onClick={() => choose(manage)}>
          <Icon name="check" />
          详情与权限
        </button>
        <button className="plain" disabled={refreshing} onClick={() => choose(refresh)}>
          <Icon name="refresh" />
          刷新应用信息与权限
        </button>
        <button className="plain" onClick={() => choose(reload)}>
          <Icon name="play" />
          重新加载应用
        </button>
        <button className="plain" onClick={() => choose(exit)}>
          <Icon name="back" />
          返回应用目录
        </button>
      </div>
    </dialog>
  )
}
