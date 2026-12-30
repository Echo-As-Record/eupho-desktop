import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  permissionRisks,
  type AppSummary,
  type AppGrant,
  type AppChange,
  type PermissionDefinition,
} from '../../contracts/apps'
import type { Reply } from '../../contracts/desktop'
import type { Session } from '../useSession'
import { Empty, Icon } from '../Icon'

const labels: Record<string, string> = {
  'records.read': '读取全部记录（含未来新增类型）',
  'raw_data.read_metadata': '查看文件列表和信息',
  'raw_data.read_content': '读取原文件内容',
  'model.invoke': '调用模型',
  'data.egress': '向指定目标发送数据',
  'background.run': '后台运行',
}

export function webIssue(app: AppSummary) {
  if (app.webStatus === 'incompatible') return '此版本没有兼容的桌面页面。'
  if (app.webStatus === 'unverified') return '此服务器未获准分发桌面应用。'
}

export function AppMark({ app }: { app: AppSummary }) {
  const color = Array.from(app.id).reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 4, 0)
  return (
    <span className="app-mark" aria-hidden="true" data-color={color}>
      {Array.from(app.name)[0]}
    </span>
  )
}

export function useCatalog(session: Session) {
  const { user, origin, offline, info } = session.snapshot
  const supported = !!info?.api_versions.some((v) => v === 'dev0-2' || v === 'dev0-3')
  const [items, setItems] = useState<AppSummary[]>([])
  const [grants, setGrants] = useState<AppGrant[]>([])
  const [pending, setPending] = useState(false)
  const [issue, setIssue] = useState('')
  const seq = useRef(0)
  const lifetime = useRef(0)
  useLayoutEffect(() => {
    // Never render the previous owner's permissions while waiting for a new directory.
    setItems([])
    setGrants([])
    setIssue('')
    return () => {
      lifetime.current++
      seq.current++
    }
  }, [origin, info?.instance_id, user?.id])
  const current = useRef(session)
  current.current = session
  const invoke = useCallback(async <T,>(operation: () => Promise<Reply<T>>): Promise<T> => {
    const epoch = lifetime.current
    const account = current.current.snapshot.user?.id
    const reply = await operation()
    if (lifetime.current !== epoch || current.current.snapshot.user?.id !== account)
      throw { code: 'session', error: '账号已切换。' }
    if (reply.ok) return reply.value
    if (reply.code === 'session' || reply.code === 'instance-mismatch')
      current.current.lock(reply.error)
    else if (reply.code === 'network' || reply.code === 'timeout') {
      const state = await window.ear.state()
      if (
        state.ok &&
        lifetime.current === epoch &&
        current.current.snapshot.user?.id === account &&
        state.value.user?.id === account
      )
        current.current.sync(state.value)
    }
    throw reply
  }, [])
  const refresh = useCallback(
    async (review = false) => {
      const generation = ++seq.current
      if (!current.current.snapshot.user || current.current.snapshot.offline || !supported) {
        setItems([])
        setGrants([])
        setPending(false)
        return
      }
      setPending(true)
      setIssue('')
      try {
        const [list, personal] = await Promise.allSettled([
          invoke(() => window.ear.appsList(review)),
          invoke(() => window.ear.appGrants()),
        ])
        if (generation !== seq.current) return
        setItems(list.status === 'fulfilled' ? list.value : [])
        setGrants(personal.status === 'fulfilled' ? personal.value : [])
        if (list.status === 'rejected') setIssue('应用加载失败，请检查网络或服务器后刷新。')
        else if (personal.status === 'rejected') setIssue('权限加载失败，刷新后再试移除应用。')
      } catch (error) {
        if (generation === seq.current) {
          setIssue((error as { error?: string }).error ?? '暂时无法获取应用，请重试。')
          setItems([])
          setGrants([])
        }
      } finally {
        if (generation === seq.current) setPending(false)
      }
    },
    [invoke, supported],
  )
  useEffect(() => {
    let mounted = true
    void Promise.resolve().then(() => {
      if (mounted) void refresh()
    })
    return () => {
      mounted = false
      seq.current++
    }
  }, [user?.id, origin, info?.instance_id, offline, refresh])
  async function remove(grant: AppGrant) {
    if (pending || current.current.busy) return
    const epoch = lifetime.current
    await current.current.run(
      'appRemove',
      () => window.ear.appRemove(grant.id, grant.policy_revision),
      () => {
        if (epoch !== lifetime.current) return
        setItems((list) => list.filter((m) => m.id !== grant.id))
        setGrants((list) => list.filter((m) => m.id !== grant.id))
        current.current.feedback('', '已撤销授权，已有文档仍保留。')
      },
    )
    if (epoch === lifetime.current) await refresh()
  }
  async function change(app: AppSummary, action: AppChange) {
    if (pending || current.current.busy) return
    const epoch = lifetime.current
    setIssue('')
    await current.current.run(
      'appChange',
      () => window.ear.appChange(app.id, app.app_revision, app.policy_revision, action),
      (next) => {
        if (epoch !== lifetime.current) return
        setItems((list) => list.map((item) => (item.id === next.id ? next : item)))
        current.current.feedback(
          '',
          action === 'add'
            ? `已添加「${app.name}」`
            : action === 'revoke'
              ? '已撤回授权'
              : '已更新授权，请重新打开应用。',
        )
      },
    )
    if (epoch === lifetime.current) await refresh()
  }
  return {
    items,
    grants,
    supported,
    pending,
    issue,
    refresh,
    invoke,
    change,
    remove,
  }
}

function Permissions({
  grant,
  definitions,
}: {
  grant: AppGrant
  definitions?: PermissionDefinition[] | undefined
}) {
  function label(id: string) {
    if (definitions) return definitions.find((d) => d.id === id)?.name ?? id
    return Object.hasOwn(labels, id) ? labels[id] : id
  }
  return (
    <div className="app-grants">
      {grant.granted_permissions.length ? (
        <>
          <b>已允许：</b>
          {grant.granted_permissions.map(label).join('、')}
          {grant.granted_scopes.map((s) => (
            <small key={s.id}>
              {s.target} · {s.purpose} · {s.categories.join('、')}
            </small>
          ))}
        </>
      ) : (
        <span>
          <Icon name="check" size={16} />
          未授予额外权限
        </span>
      )}
    </div>
  )
}

function OriginalAccessNotice({ grant }: { grant: AppGrant }) {
  if (!grant.granted_permissions.includes('raw_data.read_content')) return null
  return <small className="raw-access">已允许读取原件内容，包括录音等真实文件，请复核授权。</small>
}

const grantLabels: Record<string, string> = {
  'records.read': '允许读取记录',
  'raw_data.read_metadata': '允许查看文件信息',
  'raw_data.read_content': '允许读取原文件',
  'model.invoke': '允许调用模型',
  'background.run': '允许后台运行',
}

const categoryNames = new Map([
  ['records', '记录'],
  ['raw_data', '原始数据'],
  ['processing', '处理任务'],
  ['model', '模型'],
  ['data', '数据'],
  ['background', '后台任务'],
])

function PermissionRequest({ app }: { app: AppSummary }) {
  const request = app.permissionRequest
  if (!request) return null
  return (
    <div role="status" className="permission-request">
      <b>上次操作缺少：</b>
      {request.permissions.length > 0 && <div>权限：{request.permissions.join('、')}</div>}
      {request.scope_ids.length > 0 && <div>外发范围：{request.scope_ids.join('、')}</div>}
      请逐项核对。授权后不会自动重试，请先确认上次操作的结果。
    </div>
  )
}

function GrantChoices({
  app,
  disabled,
  change,
}: {
  app: AppSummary
  disabled: boolean
  change: ReturnType<typeof useCatalog>['change']
}) {
  const manifest = app.webManifest
  if (!manifest) return null
  const definitions = manifest.permissionDefinitions
  const groups = new Map<string, string[]>()
  // Only render requested IDs. A present but invalid dictionary never enables legacy fallback.
  const byId = new Map(definitions?.map((d) => [d.id, d]))
  for (const id of manifest.requested_permissions) {
    const category = byId.get(id)?.category ?? ''
    const group = groups.get(category) ?? []
    group.push(id)
    groups.set(category, group)
  }
  function choice(allow: string, definition: PermissionDefinition | undefined) {
    if (!definition && (definitions || !Object.hasOwn(labels, allow)))
      return (
        <small>
          <code>{allow}</code> · 无法核验权限说明，不能新增授权。
        </small>
      )
    if (allow === 'data.egress')
      return app.egress_scopes
        .filter((scope) => !app.granted_scopes.some((s) => s.id === scope.id))
        .map((scope) => (
          <div className="app-scope" key={scope.id}>
            <small>
              {app.permissionRequest?.scope_ids.includes(scope.id) && (
                <b>上次操作需要 · {scope.id} · </b>
              )}
              {scope.target} · {scope.purpose} · {scope.categories.join('、')}
            </small>
            <button
              className="link"
              disabled={disabled}
              onClick={() => void change(app, { allow, scopeId: scope.id })}
            >
              允许向此目标外发
            </button>
          </div>
        ))
    if (app.granted_permissions.includes(allow)) return null
    return (
      <button className="link" disabled={disabled} onClick={() => void change(app, { allow })}>
        {definition ? `允许${definition.name}` : grantLabels[allow]}
      </button>
    )
  }
  return Array.from(groups, ([category, ids]) => (
    <div className="permission-group" key={category}>
      {category && <h4>{categoryNames.get(category) ?? category}</h4>}
      {ids.map((id) => {
        const definition = byId.get(id)
        return (
          <div className="permission-choice" key={id}>
            {app.permissionRequest?.permissions.includes(id) && <b>上次操作需要 · </b>}
            {definition && (
              <>
                <b>{definition.name}</b>{' '}
                <span data-risk={definition.risk}>{permissionRisks[definition.risk]}</span>{' '}
                <code>{id}</code>
                <small>{definition.description}</small>
              </>
            )}
            {choice(id, definition)}
          </div>
        )
      })}
    </div>
  ))
}

export function AppCatalog({
  catalog,
  open,
  busy,
  inspect,
  configure,
  managing = false,
}: {
  catalog: ReturnType<typeof useCatalog>
  open: (app: AppSummary) => void
  busy: boolean
  inspect: string | null
  configure: (app: AppSummary) => void
  managing?: boolean
}) {
  const { items, grants, issue, pending, change, remove } = catalog
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(inspect)
  const term = query.trim().toLowerCase()
  const visible = managing
    ? items.filter((m) => m.id === inspect)
    : items.filter((m) =>
        [m.name, m.description, m.id].some((text) => text?.toLowerCase().includes(term)),
      )
  const retained = grants.filter(
    (g) =>
      (!managing || g.id === inspect) &&
      !items.some((app) => app.id === g.id && app.enabled) &&
      g.id.includes(term),
  )
  function group(enabled: boolean) {
    const list = visible.filter((app) => app.enabled === enabled)
    if (!list.length) return null
    return (
      <section className="catalog-group">
        {!managing && (
          <h3>
            {enabled ? '已添加' : '可添加'}
            <span>{list.length}</span>
          </h3>
        )}
        {list.map((app) => {
          const grant = grants.find((g) => g.id === app.id)
          const disabled = busy || pending
          const reason = webIssue(app)
          const details = expanded === app.id
          return (
            <article key={app.id}>
              <div className="catalog-line">
                <AppMark app={app} />
                <div className="catalog-title">
                  <h2>{app.name}</h2>
                  {app.description && <small>{app.description}</small>}
                  {reason && <small>{reason}</small>}
                  <OriginalAccessNotice grant={app} />
                </div>
                {app.has_settings && (
                  <button
                    className="plain app-preferences"
                    aria-haspopup="dialog"
                    aria-label="应用设置"
                    title="应用设置"
                    disabled={disabled}
                    onClick={() => configure(app)}
                  >
                    <Icon name="gear" size={16} />
                    <span>设置</span>
                  </button>
                )}
                {!managing &&
                  (enabled ? (
                    <button
                      className="quiet"
                      disabled={disabled || !!reason}
                      onClick={() => open(app)}
                    >
                      打开
                    </button>
                  ) : (
                    <button
                      className="add-choice"
                      disabled={disabled || !!reason}
                      onClick={() => void change(app, 'add')}
                    >
                      <Icon name="plus" size={15} />
                      添加到侧栏
                    </button>
                  ))}
                {!managing && (
                  <button
                    className="plain inspect"
                    title={details ? '收起详情' : '查看详情与权限'}
                    aria-expanded={details}
                    onClick={() => setExpanded(details ? null : app.id)}
                  >
                    {details ? '收起' : '详情与权限'} <Icon name="down" size={13} />
                  </button>
                )}
              </div>
              {details && (
                <div className="catalog-details">
                  <Permissions grant={app} definitions={app.webManifest?.permissionDefinitions} />
                  <small>
                    版本 {app.version} · <code>{app.id}</code>
                  </small>
                  {enabled && <PermissionRequest app={app} />}
                  {enabled && <GrantChoices app={app} disabled={disabled} change={change} />}
                  {enabled && (
                    <div className="actions">
                      {!!app.granted_permissions.length && (
                        <button
                          className="link"
                          disabled={disabled}
                          onClick={() => void change(app, 'revoke')}
                        >
                          撤回授权
                        </button>
                      )}
                      <button
                        className="danger link"
                        disabled={disabled || !grant}
                        onClick={() => grant && void remove(grant)}
                      >
                        移除应用
                      </button>
                    </div>
                  )}
                </div>
              )}
            </article>
          )
        })}
      </section>
    )
  }
  return (
    <div className="app-catalog">
      {!managing && (
        <div className="search">
          <Icon name="search" />
          <input
            type="search"
            aria-label="搜索应用"
            placeholder="搜索应用"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      )}
      {issue ? (
        <div role="alert">{issue}</div>
      ) : visible.length === 0 && retained.length === 0 ? (
        <Empty
          icon="apps"
          title={pending ? '正在查找应用…' : term ? '没有匹配的应用' : '这台服务器还没有可用应用'}
          hint={term && !pending ? '换个关键词试试' : ''}
        />
      ) : null}
      {group(true)}
      {group(false)}
      {!!retained.length && (
        <section className="catalog-group">
          <h3>
            其他应用授权<span>{retained.length}</span>
          </h3>
          <p>应用离线时也能撤销授权，文档和草稿会保留。</p>
          {retained.map((grant) => (
            <article key={grant.id} className="catalog-line">
              <div className="catalog-title">
                <b>{grant.id}</b>
                <Permissions grant={grant} />
                <OriginalAccessNotice grant={grant} />
              </div>
              <button
                className="link danger"
                disabled={pending || busy}
                onClick={() => void remove(grant)}
              >
                撤销授权
              </button>
            </article>
          ))}
        </section>
      )}
    </div>
  )
}
