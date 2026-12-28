import { describe, expect, it } from 'vitest'
import { checkImport, violations } from '../../scripts/boundaries.mjs'

describe('Desktop 模块边界', () => {
  const imports: [string, string[], string[]][] = [
    // 来源、允许、拒绝。正反例一起检查，防止整层放开或一律禁止。
    [
      'ui/main.tsx',
      ['react-dom/client', '../contracts/ipc'],
      [
        'node:fs',
        '../shell/main',
        'electron/renderer',
        'music-metadata',
        '../../experiments/preview-02/ui/main.jsx',
        '../contracts/api.generated',
        'mdast-util-from-markdown',
      ],
    ],
    ['ui/apps/AppEditor.tsx', [], ['../../modules/apps']],
    ['ui/apps/Markdown.tsx', ['mdast-util-from-markdown'], []],
    [
      'shell/main/index.ts',
      ['electron', '../../infrastructure/storage'],
      ['../../../experiments/preview-02/host/client.mjs'],
    ],
    ['shell/main/desktop.ts', ['../../modules/apps'], ['../../infrastructure/storage/private']],
    ['infrastructure/http/index.ts', ['../../contracts/api.generated'], ['ear-desktop-preview-02']],
    ['contracts/desktop.ts', [], ['./api.generated']],
    [
      'modules/apps/index.ts',
      ['../identity'],
      ['../../infrastructure/http', 'electron', '../raw-data'],
    ],
    ['modules/capture/job.ts', [], ['../transfer/index.js']],
    ['modules/transfer/task.ts', ['../identity/index.js'], ['../identity/private.js']],
    ['modules/raw-data/save.ts', [], ['../../infrastructure/db']],
    ['modules/identity/session.ts', [], ['electron']],
    [
      'modules/processors/index.ts',
      ['../identity'],
      ['../apps', '../../infrastructure/http', 'electron'],
    ],
    ['collectors/mic/index.ts', ['./recorder'], ['../import/index', '../../modules/transfer']],
  ]
  it.each(imports)('%s 的依赖范围', (file, allow, deny) => {
    for (const ref of allow) expect.soft(checkImport(file, ref), ref).toBe(true)
    for (const ref of deny) expect.soft(checkImport(file, ref), ref).toBe(false)
  })

  it('检查静态导入、转出、类型引用和动态导入', () => {
    const code = `import 'fs'; export * from 'electron'; type T = import('node:fs').Stats; import(name);`
    expect(violations('ui/view.ts', code)).toHaveLength(4)
  })
  it.each([
    'fetch(url)',
    'globalThis.fetch(url)',
    "window['fetch'](url)",
    'new WebSocket(url)',
    'navigator.sendBeacon(url)',
    'const {fetch: request}=globalThis',
  ])('不能在业务模块直接使用网络：%s', (code) => {
    expect(violations('modules/capture/job.ts', code)).not.toHaveLength(0)
    expect(violations('infrastructure/http/transport.ts', code)).toEqual([])
  })
})
