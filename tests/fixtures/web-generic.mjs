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
  const probe = (globalThis.inventory = {
    calls: [],
    grants: [],
    prompts: [],
    upgrade: () => publish(1),
    changedTarget: false,
  })
  return {
    confirm(options) {
      const action = options.buttons[1]
      probe.prompts.push(action)
      return ['确认授权', '撤回授权'].includes(action) ? 1 : 0
    },
    respond(path, init) {
      if (path === '/modules')
        return probe.changedTarget
          ? new Response(null, { status: 503 })
          : Response.json({ modules: [item] })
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
