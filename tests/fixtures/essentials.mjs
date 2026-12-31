import { readFileSync } from 'node:fs'

const { Response } = globalThis
// eupho-essentials 312351792286cecbcff954c0f87cfad8defdb976, shared/runtime.py:archive.
const records = '18b8ff70028ade2c04259ce77114813b6d8bd0403236a6f03133eccb541fc87a'
const processing = '0b40b107e431d16e17763a5e665fb7dd91a23c53f05ff8b721a31147197c82a3'
const zip = (sha) => `.cache/${sha}.zip`
export const essentialsZips = [zip(records), zip(processing)]

function definition(id, name) {
  return {
    id,
    name,
    description: `仅${name}。`,
    category: id.split('.')[0],
    risk: 'sensitive',
    requires_scopes: false,
  }
}

export function essentialsFixture() {
  const common = {
    role: 'app',
    version: '0.1.0',
    enabled: true,
    icon: false,
    granted_permissions: [],
    granted_scopes: [],
    egress_scopes: [],
    policy_revision: '1'.repeat(64),
  }
  const read = { permissions: ['records.read'] }
  const tasks = { permissions: ['processing.read'] }
  const modules = [
    {
      ...common,
      id: 'eupho.essentials.records',
      name: '记录',
      app_revision: 'a'.repeat(64),
      requested_permissions: read.permissions,
      exports: { browse: read, histogram: read, record_types: read },
      frontend: { default: { runtime: '1.0', size: 830042, sha256: records } },
    },
    {
      ...common,
      id: 'eupho.essentials.processing',
      name: '处理任务',
      app_revision: 'b'.repeat(64),
      requested_permissions: ['processing.read', 'raw_data.read_metadata'],
      exports: {
        tasks,
        processors: tasks,
        detail: tasks,
        source: { permissions: ['raw_data.read_metadata'] },
      },
      frontend: { default: { runtime: '1.0', size: 30272, sha256: processing } },
    },
  ]
  // Old apps have gone offline, but their personal grants still exist.
  const previous = modules.map((app, i) => ({
    ...app,
    id: i ? 'eupho.processing.main' : 'eupho.records.main',
    granted_permissions: app.requested_permissions,
  }))
  const permission_definitions = {
    'records.read': definition('records.read', '读取记录'),
    'processing.read': definition('processing.read', '读取处理任务'),
    'raw_data.read_metadata': definition('raw_data.read_metadata', '读取原件信息'),
  }
  const calls = []
  globalThis.essentials = { calls, modules }
  return {
    confirm: (options) => (['确认授权', '撤回授权'].includes(options.buttons[1]) ? 1 : 0),
    respond(path, init) {
      if (path === '/modules') return Response.json({ modules, permission_definitions })
      if (path === '/users/me/module-grants')
        return Response.json({ grants: [...previous, ...modules] })
      for (const app of modules) {
        if (path === `/users/me/module-grants/${app.id}` && init.method === 'PUT') {
          const policy = JSON.parse(init.body)
          if (policy.base_policy_revision !== app.policy_revision || !policy.enabled)
            throw Error('Unexpected policy')
          app.granted_permissions = policy.granted_permissions
          app.policy_revision = (app.granted_permissions.length ? '2' : '3').repeat(64)
          return Response.json(app)
        }
        if (path === `/modules/${app.id}/frontends/${app.app_revision}/default`) {
          const data = readFileSync(zip(app.frontend.default.sha256))
          return new Response(data, {
            headers: {
              'content-length': String(data.length),
              'content-type': 'application/zip',
              'cache-control': 'private, no-store',
              'x-content-type-options': 'nosniff',
            },
          })
        }
      }
      if (path === '/app-calls' && init.method === 'POST') {
        const call = JSON.parse(init.body)
        calls.push(call.method)
        const app = modules.find((item) => item.id === call.app_id)
        if (
          !app ||
          app.app_revision !== call.app_revision ||
          !app.granted_permissions.includes(app.exports[call.method].permissions[0])
        )
          throw Error('Unexpected call')
        return Response.json(reply(call))
      }
      throw Error('Unexpected Essentials request')
    },
  }
}

const instant = '2026-01-01T04:00:00Z'
function reply(call) {
  const prefix = '助手（1/1）：'
  const processor = 'synthetic.notes.main'
  switch (call.method) {
    case 'browse':
      return {
        items: [
          {
            id: '1',
            type: 'ai_message',
            started_at: instant,
            ended_at: null,
            content: prefix + '**合成推导**：$x^2 + 1$。',
            message: { role: 'assistant', prefix },
          },
        ],
        next_cursor: null,
      }
    case 'histogram': {
      const { start, end } = call.arguments
      const counts = Array(Math.ceil((Date.parse(end) - Date.parse(start)) / 60000)).fill(0)
      const minute = Math.floor((Date.parse(instant) - Date.parse(start)) / 60000)
      if (minute >= 0 && minute < counts.length) counts[minute] = 1
      return { counts, total: counts.includes(1) ? 1 : 0 }
    }
    case 'tasks':
      return {
        items: [
          {
            id: '1',
            raw_data_id: '2',
            processor,
            status: 'cancelled',
            created_at: instant,
            updated_at: instant,
          },
        ],
        next_cursor: null,
      }
    case 'processors':
      return { items: [{ id: processor, name: '合成笔记' }], next_cursor: null }
    default:
      throw Error('Unexpected method')
  }
}
