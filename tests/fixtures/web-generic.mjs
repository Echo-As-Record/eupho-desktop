import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'

const { Response } = globalThis
// Same-sized ZIPs. index.html shows Panel 1 or Panel 2; boot.js calls eupho.ready().
// Neither archive nor application needs to be known to the installed desktop.
const panels = [
  'UEsDBBQAAAAAAAAAIQD8doBuVgAAAFYAAAAKAAAAaW5kZXguaHRtbDwhZG9jdHlwZSBodG1sPjxtZXRhIGNoYXJzZXQ9InV0Zi04Ij48aDE+UGFuZWwgMTwvaDE+PHNjcmlwdCBzcmM9Ii4vYm9vdC5qcyI+PC9zY3JpcHQ+UEsDBBQAAAAAAAAAIQBOycKyFgAAABYAAAAHAAAAYm9vdC5qc3dpbmRvdy5ldXBoby5yZWFkeSgpOwpQSwECFAMUAAAAAAAAACEA/HaAblYAAABWAAAACgAAAAAAAAAAAAAApIEAAAAAaW5kZXguaHRtbFBLAQIUAxQAAAAAAAAAIQBOycKyFgAAABYAAAAHAAAAAAAAAAAAAACkgX4AAABib290LmpzUEsFBgAAAAACAAIAbQAAALkAAAAAAA==',
  'UEsDBBQAAAAAAAAAIQAHahu9VgAAAFYAAAAKAAAAaW5kZXguaHRtbDwhZG9jdHlwZSBodG1sPjxtZXRhIGNoYXJzZXQ9InV0Zi04Ij48aDE+UGFuZWwgMjwvaDE+PHNjcmlwdCBzcmM9Ii4vYm9vdC5qcyI+PC9zY3JpcHQ+UEsDBBQAAAAAAAAAIQBOycKyFgAAABYAAAAHAAAAYm9vdC5qc3dpbmRvdy5ldXBoby5yZWFkeSgpOwpQSwECFAMUAAAAAAAAACEAB2obvVYAAABWAAAACgAAAAAAAAAAAAAApIEAAAAAaW5kZXguaHRtbFBLAQIUAxQAAAAAAAAAIQBOycKyFgAAABYAAAAHAAAAAAAAAAAAAACkgX4AAABib290LmpzUEsFBgAAAAACAAIAbQAAALkAAAAAAA==',
].map((encoded) => Buffer.from(encoded, 'base64'))

export function genericFixture() {
  const item = {
    id: 'synthetic.inventory.main',
    role: 'app',
    name: '合成盘点',
    version: '1.0.0',
    icon: false,
    enabled: false,
    requested_permissions: ['raw_data.read_metadata', 'raw_data.read_content'],
    granted_permissions: [],
    egress_scopes: [],
    granted_scopes: [],
    policy_revision: '1'.repeat(64),
    exports: {
      welcome: {},
      count_files: { permissions: ['raw_data.read_metadata'] },
      read_file: { permissions: ['raw_data.read_content'] },
    },
  }
  let zip
  function publish(index) {
    zip = panels[index]
    if (index) {
      item.requested_permissions.push('data.egress')
      item.egress_scopes = [
        { id: 'report', target: 'report.invalid', purpose: '合成统计', categories: ['count'] },
      ]
      item.exports.send_count = { permissions: ['data.egress'], scope_ids: ['report'] }
    }
    item.app_revision = (index ? 'b' : 'a').repeat(64)
    item.frontend = {
      desktop: {
        runtime: '1.0',
        size: zip.length,
        sha256: createHash('sha256').update(zip).digest('hex'),
      },
    }
  }
  publish(0)
  let definitions
  let revokeOnCall = false
  const probe = (globalThis.inventory = {
    calls: [],
    grants: [],
    scopes: [],
    prompts: [],
    details: [],
    cancelNext: false,
    upgrade: () => publish(1),
    enableDictionary(mode) {
      publish(1)
      // Another client has already approved an unknown ID and one external target.
      item.policy_revision = 'd'.repeat(64)
      item.granted_permissions = ['demo.retained', 'data.egress']
      revokeOnCall = mode === 'revoke-on-call'
      if (revokeOnCall) item.granted_permissions.push('demo.revise')
      item.granted_scopes = [...item.egress_scopes]
      item.requested_permissions.push('demo.retained', 'demo.revise', 'demo.broken')
      item.exports.revise = { permissions: ['demo.revise'] }
      const revise = {
        id: 'demo.revise',
        name: '修订条目',
        description: '仅修订合成<b>条目</b>。',
        category: 'stock',
        risk: 'write',
        requires_scopes: false,
      }
      definitions = {
        'demo.revise': revise,
        'demo.broken': { ...revise, id: 'demo.other', name: '错误定义' },
        'demo.audit': { ...revise, id: 'demo.audit', name: '未申请的审计权限' },
        'data.egress': {
          id: 'data.egress',
          name: '发送统计',
          description: '只发送合成统计。',
          category: 'data',
          risk: 'egress',
          requires_scopes: true,
        },
      }
    },
    changedTarget: false,
  })
  return {
    confirm(options) {
      const action = options.buttons[1]
      probe.prompts.push(action)
      probe.details.push(options.detail)
      if (probe.cancelNext) {
        probe.cancelNext = false
        return 0
      }
      return ['确认授权', '撤回授权'].includes(action) ? 1 : 0
    },
    respond(path, init) {
      if (path === '/modules')
        return probe.changedTarget
          ? new Response(null, { status: 503 })
          : Response.json({ modules: [item], permission_definitions: definitions })
      if (path === '/users/me/module-grants') {
        if (probe.changedTarget) {
          const granted_scopes = item.granted_scopes.map((s) => ({ ...s, target: 'other.invalid' }))
          return Response.json({ grants: [{ ...item, granted_scopes }] })
        }
        return Response.json({ grants: item.enabled ? [item] : [] })
      }
      if (path === `/users/me/module-grants/${item.id}` && init.method === 'PUT') {
        const policy = JSON.parse(init.body)
        if (
          policy.base_policy_revision !== item.policy_revision ||
          !policy.enabled ||
          !Array.isArray(policy.granted_scope_ids)
        )
          throw Error('Unexpected grant')
        item.enabled = true
        item.granted_permissions = policy.granted_permissions
        item.granted_scopes = item.egress_scopes.filter((s) =>
          policy.granted_scope_ids.includes(s.id),
        )
        probe.grants.push(policy.granted_permissions)
        probe.scopes.push(policy.granted_scope_ids)
        item.policy_revision = String(probe.grants.length + 1).repeat(64)
        return Response.json(item)
      }
      if (
        path === `/modules/${item.id}/frontends/${item.app_revision}/desktop` &&
        init.method === 'GET'
      )
        return new Response(zip, {
          headers: {
            'content-length': String(zip.length),
            'content-type': 'application/zip',
            'cache-control': 'private, no-store',
            'x-content-type-options': 'nosniff',
          },
        })
      if (path === '/app-calls' && init.method === 'POST') {
        const call = JSON.parse(init.body)
        probe.calls.push(call.method)
        if (call.app_id === item.id && call.app_revision === item.app_revision) {
          if (call.method === 'welcome') return Response.json({ greeting: '你好' })
          if (call.method === 'revise' && item.granted_permissions.includes('demo.revise')) {
            if (revokeOnCall) {
              // Revoked after the desktop preflight, before Core dispatches the write.
              revokeOnCall = false
              item.policy_revision = 'e'.repeat(64)
              item.granted_permissions = item.granted_permissions.filter(
                (id) => id !== 'demo.revise',
              )
              return Response.json(
                {
                  type: 'https://example.com/problems/permission-denied',
                  title: '当前账号未授予所需权限',
                  status: 403,
                  permission_request: {
                    app_id: item.id,
                    app_revision: item.app_revision,
                    policy_revision: item.policy_revision,
                    method: call.method,
                    missing_permissions: ['demo.revise'],
                    missing_scope_ids: [],
                  },
                },
                { status: 403, headers: { 'content-type': 'application/problem+json' } },
              )
            }
            return Response.json({ revised: true })
          }
          if (call.method === 'send_count' && item.granted_scopes.some((s) => s.id === 'report'))
            return Response.json({ accepted: true })
          if (
            call.method === 'count_files' &&
            item.granted_permissions.includes('raw_data.read_metadata')
          )
            return Response.json({ count: 3 })
        }
      }
      throw Error('Unexpected inventory request')
    },
  }
}
