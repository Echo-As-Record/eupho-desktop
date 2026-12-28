import type { ErrorCode } from '../../contracts/errors'
import {
  settingsChange,
  type PersonalSettings,
  type SettingsChange,
} from '../../contracts/module-settings'
import type {
  OnlineProcessor,
  ProcessorEntry,
  ProcessorAccess,
  ProcessorGrant,
} from '../../contracts/processors'
import type { Identity } from '../identity'

interface ProcessorApi {
  processors(token: string): Promise<ProcessorEntry[]>
  processorGrants(token: string): Promise<ProcessorGrant[]>
  approveProcessor(token: string, item: OnlineProcessor): Promise<void>
  revokeModule(token: string, id: string, revision: string): Promise<void>
  moduleSettings(token: string, id: string): Promise<PersonalSettings>
  saveModuleSettings(
    token: string,
    current: PersonalSettings,
    change: SettingsChange,
  ): Promise<PersonalSettings>
}

export class ProcessorError extends Error {
  constructor(
    message: string,
    readonly code: ErrorCode = 'app-policy',
  ) {
    super(message)
  }
}

function changed(): never {
  throw new ProcessorError('处理器或授权已变化，请核对最新范围。')
}

export class ProcessorHost {
  constructor(
    private readonly identity: Identity,
    private readonly api: ProcessorApi,
    private readonly confirm: (title: string, detail: string, button: string) => Promise<boolean>,
  ) {}

  list(): Promise<ProcessorAccess[]> {
    return this.identity.authorized(this.identity.account(), async (token, guard) => {
      const online = await this.api.processors(token)
      guard()
      const grants = await this.api.processorGrants(token)
      const rows = new Map<string, ProcessorAccess>()
      for (const item of online) {
        rows.set(
          item.id,
          'invalid' in item
            ? { ...item, online: null, grant: null }
            : { id: item.id, online: item, grant: null },
        )
      }
      for (const grant of grants) {
        const { id } = grant
        const row = rows.get(id)
        if (row) row.grant = grant
        else rows.set(id, { id, online: null, grant })
      }
      return [...rows.values()]
    })
  }

  settings(id: unknown, version: unknown) {
    return this.withSettings(id, version)
  }

  saveSettings(id: unknown, version: unknown, change: unknown) {
    return this.withSettings(id, version, { change })
  }

  // Settings are independent of input consent. A read can recover after an
  // uncertain PUT, but a disconnected session must never queue a write.
  private async withSettings(id: unknown, version: unknown, write?: { change: unknown }) {
    const owner = this.identity.account()
    if (write && this.identity.status.offline)
      throw new ProcessorError('请先重新连接服务器。', 'network')
    if (
      typeof id !== 'string' ||
      id.length > 194 ||
      id.split('.').length !== 3 ||
      !id
        .split('.')
        .every((part) => part.length <= 64 && /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(part)) ||
      typeof version !== 'string' ||
      !version ||
      version.length > 256
    )
      throw new ProcessorError('处理器信息无效。', 'invalid-input')

    return this.identity.authorized(owner, async (token, guard) => {
      const entry = (await this.api.processors(token)).find((item) => item.id === id)
      guard()
      if (!entry || 'invalid' in entry || entry.version !== version || !entry.hasSettings)
        throw new ProcessorError('处理器设置已变化，请刷新列表。', 'app-changed')
      const current = await this.api.moduleSettings(token, entry.id)
      guard()
      if (current.id !== id)
        throw new ProcessorError('处理器身份已变化，请重新打开。', 'app-changed')
      if (!write) return current
      const input = write.change
      if (!input || typeof input !== 'object' || !Object.hasOwn(input, 'base_settings_revision'))
        throw new ProcessorError('设置不完整，请重新打开。', 'invalid-input')
      if ((input as SettingsChange).base_settings_revision !== current.settings_revision)
        throw new ProcessorError('其他设备已更新设置，请核对后再保存。', 'conflict')
      let change: SettingsChange
      try {
        change = settingsChange(current, input)
      } catch {
        throw new ProcessorError('请检查设置项的格式和范围。', 'invalid-input')
      }
      return this.api.saveModuleSettings(token, current, change)
    })
  }

  async change(id: unknown, revision: unknown, action: unknown) {
    if (
      typeof id !== 'string' ||
      typeof revision !== 'string' ||
      (action !== 'approve' && action !== 'revoke')
    )
      throw new ProcessorError('处理器操作无效。')
    if (this.identity.status.offline) throw new ProcessorError('请先重新连接服务器。')
    return this.identity.authorized(this.identity.account(), async (token, guard) => {
      // Use fresh server data, never renderer-provided scope or confirmation text.
      if (action === 'revoke') {
        const grant = (await this.api.processorGrants(token)).find((item) => item.id === id)
        guard()
        if (!grant || grant.revision !== revision) changed()
        if (
          !(await this.confirm(
            '撤销处理器授权？',
            `${id}\n\n此账号在所有设备上将停止向该处理器派发新任务，未领取的任务会取消。已领取的任务仍可能完成。已有文件和记录不会删除。`,
            '撤销授权',
          ))
        )
          return false
        guard()
        await this.api.revokeModule(token, grant.id, grant.revision)
      } else {
        const item = (await this.api.processors(token)).find((entry) => entry.id === id)
        guard()
        if (!item || 'invalid' in item || item.revision !== revision || !item.needsConfirmation)
          changed()
        const detail = [
          `${item.name} · ${id} · ${item.version}`,
          ...(item.active.length ? ['当前可处理：', ...item.active] : []),
          '允许读取以下任一范围的原件：',
          ...item.inputs,
          '可生成：',
          ...item.outputs,
          '适用于此账号所有设备。只自动处理服务器之后首次收到的匹配资料，不开启上传或补处理历史文件。',
        ].join('\n')
        if (detail.length > 1800 || detail.split('\n').length > 22)
          throw new ProcessorError('无法在确认窗口中完整显示输入范围，未授权。')
        if (
          !(await this.confirm(
            item.active.length ? '扩大处理器授权范围？' : '允许自动处理？',
            detail,
            '允许处理',
          ))
        )
          return false
        guard()
        await this.api.approveProcessor(token, item)
      }
      return true
    })
  }
}
