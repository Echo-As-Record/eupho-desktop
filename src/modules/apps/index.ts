import type { Account } from '../../contracts/desktop'
import {
  settingsChange,
  type PersonalSettings,
  type SettingsChange,
} from '../../contracts/module-settings'
import type { ErrorCode } from '../../contracts/errors'
import { permissionRisks } from '../../contracts/apps'
import type {
  AppCall,
  AppGrant,
  AppListing,
  AppMissing,
  AppModule,
  AppPermission,
  AppPolicy,
  AppRequest,
  AppResult,
  AppSlot,
  AppSnapshot,
  AppSummary,
  AppView,
} from '../../contracts/apps'
import type { Identity } from '../identity'
import { coversGrant, sameAccess, webGrant, webManifest } from './web'
export { coversGrant, mayInvoke, reviewMissing, sameAccess, webManifest } from './web'
import { bindPage, checkReply, makeCall, variant, type Binding } from './binding'

export class AppError extends Error {
  constructor(
    message: string,
    readonly code: ErrorCode = 'app-changed',
  ) {
    super(message)
  }
}
type Api = {
  apps(token: string): Promise<AppListing[]>
  appGrants(token: string): Promise<AppGrant[]>
  appSettings(token: string, id: string): Promise<PersonalSettings>
  saveAppSettings(
    token: string,
    current: PersonalSettings,
    change: SettingsChange,
  ): Promise<PersonalSettings>
  appRevoke(token: string, id: string, grantRevision: string): Promise<void>
  appInfo(token: string, id: string): Promise<AppListing>
  appPage(token: string, app: AppModule, variant: 'desktop' | 'default'): Promise<unknown>
  appAccess(token: string, app: AppListing, policy: AppPolicy): Promise<AppListing>
  appCall(token: string, call: AppCall, slot: AppSlot): Promise<unknown>
}
type Scope = Account & { moduleId: string; revision: string; pageId: string; date: string }
export type AppPorts = {
  api: Api
  webSource: boolean
  ticket: () => string
  classify: (error: unknown) => { status?: number; problem?: string; permission?: AppMissing }
  confirm: (title: string, message: string, button: string) => Promise<boolean>
  invalidateAccess: (id: string) => void
  available: () => boolean
  draft: (scope: Scope, value: unknown) => AppSnapshot | null
}
type Active = {
  ticket: string
  owner: Account
  app: AppModule
  binding: Binding
  loaded?: { date: string; readOnly: boolean; running: boolean; raw: unknown }
}
const permissions: Record<AppPermission, string> = {
  'records.read': '读取本账号的全部记录（包括未来新增类型）',
  'raw_data.read_metadata': '查看原始数据列表和采集信息',
  'raw_data.read_content': '读取原始文件的实际内容，包括录音、图片或位置文件',
  'model.invoke': '调用模型服务',
  'data.egress': '向以下目标外发数据',
  'background.run': '在你离开后主动发起后台任务',
}
function summary(m: AppListing, webSource: boolean): AppSummary {
  const manifest = 'frontend' in m && webManifest(m)
  const {
    id,
    role,
    app_revision,
    policy_revision,
    name,
    version,
    enabled,
    description,
    granted_permissions,
    granted_scopes,
    egress_scopes,
  } = m
  return {
    id,
    role,
    ...(m.has_settings === true && { has_settings: true }),
    ...('frontend' in m && {
      webStatus: !webSource ? 'unverified' : manifest && m.entry ? m.entry : 'incompatible',
      ...(webSource && m.enabled && manifest && { webManifest: manifest }),
    }),
    app_revision,
    policy_revision,
    name,
    version,
    enabled,
    description,
    granted_permissions,
    granted_scopes,
    egress_scopes,
  }
}
const equal = (left: string[], right: string[]) =>
  left.length === right.length &&
  left.every((v) => right.includes(v)) &&
  new Set(left).size === left.length

// Trust the current directory, not labels supplied by the page or by an error.
function grantFor(app: AppModule, call: AppCall, missing: AppMissing) {
  const route = app.exports.find(
    (e) =>
      e.service === call.service && e.version === call.version && e.methods.includes(call.method),
  )
  const needs = route?.needs[call.method]
  if (
    !needs ||
    app.id !== missing.app_id ||
    app.app_revision !== missing.app_revision ||
    app.policy_revision !== missing.policy_revision ||
    call.service !== missing.service ||
    call.method !== missing.method
  )
    throw new AppError('应用权限已变化，请刷新后重试。')
  const required = needs.permissions.filter((p) => !app.granted_permissions.includes(p))
  const approved = app.granted_scopes.map((scope) => scope.id)
  const scopeIds = needs.scope_ids.filter((id) => !approved.includes(id))
  if (
    !equal(required, missing.missing_permissions) ||
    !equal(scopeIds, missing.missing_scope_ids) ||
    (!required.length && !scopeIds.length) ||
    required.some((p) => !Object.hasOwn(permissions, p) || !app.requested_permissions.includes(p))
  )
    throw new AppError('权限请求与当前应用声明不一致，未修改授权。')
  const scopes = scopeIds.map((id) => {
    const scope = app.egress_scopes.find((s) => s.id === id)
    if (!scope) throw new AppError('外发范围已失效，未修改授权。')
    return `${scope.target} · ${scope.purpose} · ${scope.categories.join('、')}`
  })
  const policy: AppPolicy = {
    enabled: true,
    base_policy_revision: app.policy_revision,
    granted_permissions: [...app.granted_permissions, ...required],
    granted_scope_ids: [...approved, ...scopeIds],
  }
  if (policy.granted_permissions.includes('data.egress') !== !!policy.granted_scope_ids.length)
    throw new AppError('外发授权范围不完整。')
  return { policy, detail: [...required.map((p) => permissions[p]), ...scopes].join('\n') }
}

function sameDelivery(a: AppModule, b: AppModule) {
  return a.id === b.id && a.app_revision === b.app_revision
}
function available(m: AppModule) {
  if (!m.enabled) throw new AppError('应用已被移除或停用，请重新查看应用列表。')
}

export class AppHost {
  private active: Active | null = null
  private epoch = 0
  private serial: Promise<void> = Promise.resolve()
  constructor(
    private readonly identity: Identity,
    private readonly ports: AppPorts,
  ) {}

  reset() {
    this.epoch++
    this.active = null
  }
  close(ticket: unknown) {
    if (this.active?.ticket === ticket) this.reset()
  }
  private view(ticket: unknown) {
    const owner = this.identity.account(),
      view = this.active
    if (
      !view ||
      view.ticket !== ticket ||
      owner.instanceId !== view.owner.instanceId ||
      owner.userId !== view.owner.userId
    )
      throw new AppError('应用或登录状态已变化，请重新打开。')
    return view
  }
  private online() {
    const owner = this.identity.account()
    if (this.identity.status.offline) throw new AppError('当前离线，请重新连接。', 'network')
    return owner
  }
  private async current(token: string, view: Active) {
    const app = await this.ports.api.appInfo(token, view.app.id)
    this.view(view.ticket)
    if (!('ui' in app) || !sameDelivery(view.app, app))
      throw new AppError('应用已更新，请重新打开。')
    available(app)
    return app
  }
  async list() {
    const owner = this.online()
    return this.identity.authorized(owner, async (token) =>
      (await this.ports.api.apps(token)).map((app) => summary(app, this.ports.webSource)),
    )
  }
  async grants() {
    return this.identity.authorized(this.online(), (token) => this.ports.api.appGrants(token))
  }

  // A settings form is not an app invocation: the user may configure an
  // disabled app. Recheck the live app (never a processor) and its delivery,
  // without acquiring a page ticket or granting access to protected data.
  private async withSettings(id: unknown, revision: unknown, write: boolean, update?: unknown) {
    const owner = write ? this.online() : this.identity.account()
    if (
      typeof id !== 'string' ||
      id.length > 194 ||
      id.split('.').length !== 3 ||
      !id
        .split('.')
        .every((part) => part.length <= 64 && /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(part)) ||
      typeof revision !== 'string' ||
      !/^[0-9a-f]{64}$/.test(revision)
    )
      throw new AppError('应用信息无效。', 'invalid-input')
    // authorized rechecks /info and /users/me even when a previous request
    // timed out. Only the read path may attempt to recover an offline session.
    return this.identity.authorized(owner, async (token, guard) => {
      const app = await this.ports.api.appInfo(token, id)
      guard()
      if (
        app.role !== 'app' ||
        app.id !== id ||
        app.app_revision !== revision ||
        app.has_settings !== true
      )
        throw new AppError('应用设置已变化，请刷新应用列表。')
      const current = await this.ports.api.appSettings(token, id)
      guard()
      if (current.id !== id) throw new AppError('应用身份已变化，请重新打开。')
      if (!write) return current
      // Re-read before replacing the settings. Never synthesize a fresh base
      // revision for a stale form or rely on a schema supplied over IPC.
      if (!update || typeof update !== 'object' || !Object.hasOwn(update, 'base_settings_revision'))
        throw new AppError('设置不完整，请重新打开。', 'invalid-input')
      if ((update as SettingsChange).base_settings_revision !== current.settings_revision)
        throw new AppError('其他设备已更新设置，请核对后再保存。', 'conflict')
      let change: SettingsChange
      try {
        change = settingsChange(current, update)
      } catch {
        throw new AppError('请检查设置项的格式和范围。', 'invalid-input')
      }
      return this.ports.api.saveAppSettings(token, current, change)
    })
  }
  settings(id: unknown, revision: unknown) {
    return this.withSettings(id, revision, false)
  }
  saveSettings(id: unknown, revision: unknown, change: unknown) {
    return this.withSettings(id, revision, true, change)
  }
  // Removal is independent of online availability. Only the personal grant's
  // revision is valid here; never silently replace it with the catalog revision.
  async remove(id: unknown, grantRevision: unknown) {
    const owner = this.online()
    if (typeof id !== 'string' || typeof grantRevision !== 'string')
      throw new AppError('授权信息无效。', 'invalid-input')
    this.reset()
    return this.identity.authorized(owner, async (token, guard) => {
      const grants = await this.ports.api.appGrants(token)
      guard()
      const grant = grants.find((item) => item.role === 'app' && item.id === id)
      if (!grant || grant.policy_revision !== grantRevision) {
        this.ports.invalidateAccess(id)
        throw new AppError('授权已变化，请刷新后确认。')
      }
      if (
        !(await this.ports.confirm(
          '移除应用并撤销授权？',
          `${id}\n将停用这款应用并撤销其全部授权，不删除已有文档或本机草稿。`,
          '移除',
        ))
      )
        throw new AppError('已取消。', 'paused')
      guard()
      this.ports.invalidateAccess(id)
      await this.ports.api.appRevoke(token, id, grantRevision)
    })
  }
  async open(id: unknown): Promise<AppView> {
    const owner = this.online()
    if (typeof id !== 'string') throw new AppError('无效的应用标识。', 'invalid-input')
    this.reset()
    const epoch = this.epoch
    const next = await this.identity.authorized(owner, async (token, guard) => {
      const app = await this.ports.api.appInfo(token, id)
      guard()
      if (app.id !== id || !('ui' in app)) throw new AppError('应用身份不一致，请重新打开。')
      available(app)
      let resource: 'desktop' | 'default'
      try {
        resource = variant(app)
      } catch {
        throw new AppError('这台电脑不支持该应用的页面版本或必要能力。', 'app-incompatible')
      }
      const page = await this.ports.api.appPage(token, app, resource)
      let binding: Binding
      try {
        binding = bindPage(app, page)
      } catch {
        throw new AppError('无法安全打开这个应用，请检查页面声明和服务版本。', 'app-incompatible')
      }
      if (!binding.page.readonly && !this.ports.available())
        throw new AppError('系统安全存储不可用，无法保护应用草稿。', 'secure-storage')
      return { owner, app, binding, ticket: this.ports.ticket() }
    })
    if (this.epoch !== epoch) throw new AppError('页面已关闭。')
    this.active = next
    return {
      ticket: next.ticket,
      app: summary(next.app, this.ports.webSource),
      page: next.binding.page,
    }
  }
  async change(id: unknown, delivery: unknown, policy: unknown, action: unknown) {
    const owner = this.online()
    if (
      typeof id !== 'string' ||
      (action !== 'add' && action !== 'revoke' && (!action || typeof action !== 'object'))
    )
      throw new AppError('未知应用操作。', 'invalid-input')
    this.reset()
    return this.identity.authorized(owner, async (token, guard) => {
      const app = await this.ports.api.appInfo(token, id)
      guard()
      if (
        app.id !== id ||
        app.app_revision !== delivery ||
        app.policy_revision !== policy ||
        app.enabled === (action === 'add')
      ) {
        this.ports.invalidateAccess(id)
        throw new AppError('应用或权限已变化，请刷新后确认。')
      }
      if (action !== 'revoke' && 'frontend' in app && (!this.ports.webSource || !webManifest(app)))
        throw new AppError('服务器未获准分发应用或页面版本不兼容。', 'app-incompatible')
      let next: AppPolicy = {
        enabled: true,
        base_policy_revision: app.policy_revision,
        granted_permissions: [],
        granted_scope_ids: [],
      }
      let retained = app.granted_permissions.length > 0
      if (action === 'add' && 'frontend' in app && !retained) {
        const personal = (await this.ports.api.appGrants(token)).find((g) => g.id === id)
        guard()
        if (personal?.enabled) throw new AppError('应用已启用，请刷新后确认。')
        retained = !!personal?.granted_permissions.length
      }
      if (
        action === 'add' &&
        retained &&
        !(await this.ports.confirm(
          `重新添加 · ${app.name}`,
          `这款应用仍有保留授权。重新添加将清空已有授权，仅启用应用。已有文档不会删除。`,
          '清空授权并添加',
        ))
      )
        throw new AppError('已取消。', 'paused')
      if (typeof action === 'object') {
        if (!('frontend' in app)) throw new AppError('未知应用操作。', 'invalid-input')
        const grant = webGrant(app, action)
        if (!grant) throw new AppError('应用未声明该权限或已授权，请刷新后确认。', 'invalid-input')
        const { scope, permission, definition } = grant
        const detail = [
          `${app.id} · ${app.version}`,
          ...(definition
            ? [
                `${definition.name}（${permission}）`,
                `${definition.category} · ${permissionRisks[definition.risk]}`,
                definition.description,
              ]
            : [permissions[permission]]),
          ...(scope
            ? [
                `目标：${scope.target}`,
                `用途：${scope.purpose}`,
                `数据类别：${scope.categories.join('、')}`,
              ]
            : []),
          '此授权对整个应用生效，已有授权保留。可在详情中撤回。',
        ].join('\n')
        if (detail.length > 1800) throw new AppError('授权说明过长，无法完整确认，未修改授权。')
        if (!(await this.ports.confirm(`授权给「${app.name}」？`, detail, '确认授权')))
          throw new AppError('已取消。', 'paused')
        guard()
        // A personal grant may include retained rights not effective online.
        // Never silently drop them or restore a target that is no longer declared.
        const personal = (await this.ports.api.appGrants(token)).find((g) => g.id === id)
        guard()
        const latest = await this.ports.api.appInfo(token, id)
        guard()
        if (
          !personal?.enabled ||
          !coversGrant(app, personal) ||
          !coversGrant(personal, app) ||
          !('frontend' in latest) ||
          !sameAccess(latest, app)
        ) {
          this.ports.invalidateAccess(id)
          throw new AppError('应用声明或已有授权不一致，未修改授权。请刷新后重新确认。')
        }
        next = grant.policy
      }
      if (action === 'revoke') {
        if (
          !(await this.ports.confirm(
            `撤回授权 · ${app.name}`,
            '将收回这款应用的全部权限，保留应用及已有文档。',
            '撤回授权',
          ))
        )
          throw new AppError('已取消。', 'paused')
      }
      guard()
      // Keep the page on cancellation, but invalidate before sending a mutation:
      // losing the response does not mean the old permissions still apply.
      this.ports.invalidateAccess(id)
      return summary(await this.ports.api.appAccess(token, app, next), this.ports.webSource)
    })
  }
  draft(ticket: unknown, date: unknown, value: unknown) {
    const view = this.view(ticket)
    if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date))
      throw new AppError('日期无效。', 'invalid-input')
    const { owner, app, binding } = view
    if (binding.page.readonly) throw new AppError('只读页面没有草稿。', 'invalid-input')
    if (view.loaded?.date !== date) throw new AppError('请先核实当前文档。')
    if (value !== undefined && view.loaded.readOnly)
      throw new AppError('当前只读，草稿保持不变。', 'invalid-input')
    const validate = (candidate: unknown) => {
      if (candidate === undefined || candidate === null) return
      try {
        const { draft, pending } = candidate as AppSnapshot
        if (pending) {
          if (
            pending.request.date !== date ||
            !['save', 'delete', 'generate'].includes(pending.request.slot)
          )
            throw Error()
          makeCall(binding, pending.request)
        }
        if (draft) {
          const { key, fields } = binding.page
          for (const rows of [draft.list, draft.original]) {
            const ids = new Set<string>()
            for (const row of rows) {
              const id = row[key]
              if (
                !id ||
                !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) ||
                ids.has(id) ||
                Object.keys(row).length !== fields.length + 1 ||
                fields.some((f) => typeof row[f.name] !== 'string')
              )
                throw Error()
              ids.add(id)
            }
          }
        }
      } catch {
        throw new AppError('草稿与当前页面不匹配，已停止操作。', 'invalid-input')
      }
    }
    validate(value)
    const stored = this.ports.draft(
      {
        ...owner,
        moduleId: app.id,
        revision: app.app_revision,
        pageId: binding.page.id,
        date,
      },
      value,
    )
    validate(stored)
    return stored
  }

  private async ask(
    token: string,
    guard: () => void,
    view: Active,
    call: AppCall,
    missing: AppMissing,
  ): Promise<never> {
    const fresh = await this.current(token, view)
    guard()
    const { policy, detail } = grantFor(fresh, call, missing)
    if (
      !(await this.ports.confirm(
        `允许「${fresh.name}」使用以下权限？`,
        `${detail}\n\n仅授权本次操作所需的能力。授权会保留，随时可撤回。确认后不会自动重试。`,
        '允许',
      ))
    )
      throw new AppError('未授权，其他功能仍可使用。', 'app-permission')
    guard()
    this.view(view.ticket)
    const updated = await this.ports.api.appAccess(token, fresh, policy)
    guard()
    this.view(view.ticket)
    if (!('ui' in updated)) throw new AppError('应用已更新，请重新打开。')
    view.app = updated
    throw new AppError('已授权。请再次点击以继续。', 'app-granted')
  }

  async call(ticket: unknown, input: unknown): Promise<AppResult> {
    this.view(ticket)
    const next = this.serial.then(() => this.dispatch(ticket, input))
    this.serial = next.then(
      () => {},
      () => {},
    )
    return next
  }

  private async dispatch(ticket: unknown, input: unknown): Promise<AppResult> {
    const view = this.view(ticket)
    this.online()
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new AppError('应用请求无效。', 'invalid-input')
    const { userInitiated, ...request } = input as AppRequest
    if (
      userInitiated !== undefined &&
      (userInitiated !== true || request.slot !== 'load' || !view.binding.page.readonly)
    )
      throw new AppError('操作来源无效。', 'invalid-input')
    let call: AppCall
    try {
      call = makeCall(view.binding, request)
    } catch {
      throw new AppError('请检查应用输入、日期和内容长度。', 'invalid-input')
    }
    const { slot, date } = request
    const write = slot !== 'load' && slot !== 'index'
    const loaded = view.loaded
    if (write && (view.binding.page.readonly || !loaded || loaded.date !== date || loaded.readOnly))
      throw new AppError('请先刷新并确认文档可编辑。', 'invalid-input')
    if (slot === 'generate' && loaded?.running)
      throw new AppError('已有生成任务，正在读取进度。', 'app-running')
    try {
      return await this.identity.authorized(view.owner, async (token, guard) => {
        const app = await this.current(token, view)
        guard()
        view.app = app
        if (
          slot === 'generate' ||
          slot === 'delete' ||
          (slot === 'save' &&
            view.binding.page.actions.some((a) => a.intent === 'save' && a.destructive))
        ) {
          const deleting = slot === 'delete'
          const title = deleting
            ? '删除当天的整份文档？'
            : slot === 'save'
              ? '替换当天的文档？'
              : '生成当天的内容？'
          if (
            !(await this.ports.confirm(
              title,
              `${app.name} · ${date}\n${deleting ? '删除后无法恢复。' : '成功后将覆盖当天已有内容，包括手动修改。'}`,
              deleting ? '删除' : slot === 'save' ? '保存' : '继续生成',
            ))
          )
            throw new AppError('已取消。', 'paused')
          guard()
          this.view(ticket)
        }
        let response: unknown
        try {
          response = await this.ports.api.appCall(token, call, slot)
        } catch (error) {
          guard()
          this.view(ticket)
          const { status, problem, permission } = this.ports.classify(error)
          if (status === 403 && problem === 'permission-denied' && permission) {
            // Only the read-only profile has an explicit read-grant flow.
            // Close an editable sheet rather than leaving old protected data visible.
            if (slot === 'load' && !view.binding.page.readonly)
              throw new AppError('当前文档已不可访问。')
            if (write || userInitiated) return this.ask(token, guard, view, call, permission)
            grantFor(app, call, permission)
            if (slot === 'load') delete view.loaded
            throw new AppError('读取需要额外权限，请主动确认。', 'app-permission')
          }
          if (status === 409 && problem === 'policy-conflict')
            throw new AppError('权限已变化，写入结果尚未确认，请核对当前内容。', 'app-policy')
          if (status === 409 && problem === 'revision-conflict')
            throw new AppError('服务器内容已更新，保留本机草稿。', 'conflict')
          if (status === 409 && problem === 'generation-running')
            throw new AppError('已有生成任务。', 'app-running')
          if (status === 403 && problem === 'permission-denied' && write)
            throw new AppError('此操作未获授权。', 'app-permission')
          throw error
        }
        guard()
        this.view(ticket)
        let result: AppResult
        try {
          result = checkReply(view.binding, request, response)
        } catch {
          throw new AppError('应用返回了无法核实的内容。', write ? 'app-unknown' : 'integrity')
        }
        if (result.slot === 'load')
          view.loaded = {
            date,
            readOnly: result.readOnly,
            running: result.generation.status === 'running',
            raw: response,
          }
        return result
      })
    } catch (error) {
      const { status, problem } = this.ports.classify(error)
      if (
        status === 401 ||
        status === 403 ||
        status === 404 ||
        problem === 'app-revision-mismatch' ||
        (error instanceof AppError && error.code === 'app-changed')
      ) {
        this.close(ticket)
        if (status !== 401) throw new AppError('应用状态已变化，请重新打开。')
      }
      if (error instanceof AppError || !this.identity.user || this.identity.status.offline)
        throw error
      if (write && status !== 422 && status !== 413 && status !== 415)
        throw new AppError('写入结果未确认，请核对服务器内容。', 'app-unknown')
      throw error
    }
  }
}
