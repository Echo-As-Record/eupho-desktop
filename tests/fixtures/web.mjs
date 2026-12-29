import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { URL } from 'node:url'
import { ipcMain } from 'electron'

// Template #14: a deterministic ZIP with index.html and a single ready() call.
const blank = Buffer.from(
  'UEsDBBQAAAAAAAAAIQBOycKyFgAAABYAAAAHAAAAYm9vdC5qc3dpbmRvdy5ldXBoby5yZWFkeSgpOwpQSwMEFAAAAAAAAAAhACRlpKFGAAAARgAAAAoAAABpbmRleC5odG1sPCFkb2N0eXBlIGh0bWw+PG1ldGEgY2hhcnNldD0idXRmLTgiPjxzY3JpcHQgc3JjPSIuL2Jvb3QuanMiPjwvc2NyaXB0PlBLAQIUAxQAAAAAAAAAIQBOycKyFgAAABYAAAAHAAAAAAAAAAAAAACkgQAAAABib290LmpzUEsBAhQDFAAAAAAAAAAhACRlpKFGAAAARgAAAAoAAAAAAAAAAAAAAKSBOwAAAGluZGV4Lmh0bWxQSwUGAAAAAAIAAgBtAAAAqQAAAAAA',
  'base64',
)
const { Response } = globalThis
const digest = 'e7a53d78e33235a4c8807f04e36e8ce150126bdbf7938b17cd363e193a4b8550'
const compactDigest = 'fed3142bb9914881f61681f99ca554dfa24e58cb7a384eb2f8931cee126af9ea'

export function webFixture() {
  const common = {
    role: 'app',
    version: '0.1.0',
    enabled: true,
    icon: false,
    policy_revision: '1'.repeat(64),
    granted_permissions: [],
    granted_scopes: [],
    egress_scopes: [],
  }
  const template = {
    ...common,
    id: 'example.blank.main',
    name: '空白应用',
    app_revision: 'a'.repeat(64),
    requested_permissions: [],
    exports: {},
    frontend: {
      default: {
        runtime: '1.0',
        size: 300,
        sha256: 'f023263ce643a3669c8f9fb2c3c85a433715618ca2690be1cf566617d03701d0',
      },
    },
  }
  const records = {
    ...common,
    id: 'eupho.records.main',
    name: 'Eupho 记录',
    app_revision: 'b'.repeat(64),
    requested_permissions: ['records.read'],
    exports: { browse: { permissions: ['records.read'] } },
    frontend: { default: { runtime: '1.0', size: 22568, sha256: digest } },
  }
  const modules = [template, records]
  const probe = (globalThis.webProbe = {
    calls: [],
    fault: '',
    downloads: 0,
    revokeRecords() {
      records.granted_permissions = []
    },
    upgradeRecords() {
      records.name = '记录'
      records.app_revision = 'f'.repeat(64)
      records.frontend.default = { runtime: '1.0', size: 16979, sha256: compactDigest }
    },
    useActivities() {
      records.id = 'soundlog.activities.timeline'
      records.name = '活动时间线'
      records.version = '0.2.0'
      records.app_revision = 'e'.repeat(64)
      records.frontend.default = {
        runtime: '1.0',
        size: 10753,
        sha256: 'fe12158602d3f365deeb3e057b2030a33155ad67705eb9ad303b88c288315506',
      }
    },
    allow: false,
    ready: 0,
    discard: false,
    prompts: [],
  })
  ipcMain.on('web:ready', () => probe.ready++)
  return {
    confirm(options) {
      if (['放弃更改并关闭', '强制关闭'].includes(options.buttons[1])) {
        probe.prompts.push([options.buttons[1], options.defaultId, options.cancelId])
        return probe.discard ? 1 : 0
      }
      return probe.allow && ['确认授权', '撤回授权'].includes(options.buttons[1]) ? 1 : 0
    },
    respond(path, init) {
      if (path === '/modules') {
        const spec = template.frontend.default
        if (['catalog', 'catalog-revoked'].includes(probe.fault))
          return new Response(null, { status: 503 })
        if (probe.fault === 'removed') return Response.json({ modules: [records] })
        if (probe.fault === 'changed-hash')
          return Response.json({
            modules: [
              {
                ...template,
                webStatus: 'default',
                frontend: { default: { ...spec, sha256: 'e'.repeat(64) } },
              },
              records,
            ],
          })
        if (probe.fault === 'runtime')
          return Response.json({
            modules: [
              {
                ...template,
                enabled: false,
                frontend: { default: spec, desktop: { ...spec, runtime: '2.0' } },
              },
              records,
            ],
          })
        if (probe.fault === 'reinstalled') template.app_revision = 'c'.repeat(64)
        return Response.json({ modules })
      }
      if (path === '/users/me/module-grants') {
        if (probe.fault === 'catalog-revoked') return Response.json({ grants: [records] })
        // The personal DELETE revision is distinct from the online policy revision.
        return Response.json({
          grants: [{ ...template, policy_revision: '9'.repeat(64) }, records],
        })
      }
      if (path === `/users/me/module-grants/${records.id}` && init.method === 'PUT') {
        const policy = JSON.parse(init.body)
        if (policy.base_policy_revision !== records.policy_revision || !probe.allow)
          throw Error('Unexpected grant')
        records.granted_permissions = policy.granted_permissions
        records.policy_revision = (policy.granted_permissions.length ? '2' : '3').repeat(64)
        return Response.json(records)
      }
      for (const app of modules) {
        if (path !== `/modules/${app.id}/frontends/${app.app_revision}/default`) continue
        probe.downloads++
        if (probe.fault === 'unavailable') return new Response(null, { status: 503 })
        if (probe.fault === 'update') template.app_revision = 'd'.repeat(64)
        if (probe.fault === 'policy') template.policy_revision = '4'.repeat(64)
        const data =
          app === template
            ? Buffer.from(blank)
            : readFileSync(
                new URL(`../../.cache/${records.frontend.default.sha256}.zip`, import.meta.url),
              )
        if (probe.fault === 'hash') data[0] ^= 1
        return new Response(data, {
          headers: {
            'content-length': String(data.length),
            'content-type': 'application/zip',
            'cache-control': 'private, no-store',
            'x-content-type-options': 'nosniff',
          },
        })
      }
      if (path === '/app-calls' && init.method === 'POST') {
        const call = JSON.parse(init.body)
        probe.calls.push(call)
        if (
          !records.granted_permissions.includes('records.read') ||
          call.app_id !== records.id ||
          call.app_revision !== records.app_revision ||
          call.method !== 'browse'
        )
          throw Error('Unexpected business call')
        if (call.app_id === 'soundlog.activities.timeline')
          return Response.json({
            scanned: 2,
            items: [
              {
                name: '编程',
                start: call.arguments.start,
                end: new Date(Date.parse(call.arguments.start) + 600000).toISOString(),
                evidence: [
                  { source: '转写', details: ['我正在写代码'] },
                  { source: '环境音', details: ['Typing'] },
                ],
              },
            ],
          })
        if (probe.fault === 'only-base') {
          const base = {
            id: '5',
            type: 'base',
            content: '合成基础记录',
            started_at: '2026-12-27T10:01:00Z',
            ended_at: '2026-12-27T10:01:05Z',
          }
          if (records.frontend.default.sha256 === digest)
            return Response.json({ items: [base], next_cursor: null })
          const show = call.arguments.base === true
          return Response.json({
            items: show ? [base] : [],
            skipped: show ? 0 : 1,
            next_cursor: null,
          })
        }
        const next = !!call.arguments.cursor
        return Response.json({
          items: [
            {
              id: next ? '2' : '1',
              type: 'note',
              content: next ? '更早的合成记录' : '第一条合成记录',
              started_at: `2026-12-2${next ? '6' : '7'}T10:00:00Z`,
              ended_at: null,
            },
            ...(next
              ? []
              : [
                  {
                    id: '3',
                    type: 'ambient',
                    content: '合成环境声音'.repeat(60),
                    started_at: '2026-12-27T09:59:00Z',
                    ended_at: null,
                  },
                  {
                    id: '4',
                    type: 'location',
                    content: '合成地点',
                    started_at: '2026-12-27T09:58:00Z',
                    ended_at: null,
                  },
                ]),
          ],
          next_cursor: next ? null : 'page2',
        })
      }
      throw Error('Unexpected web fixture request')
    },
  }
}
