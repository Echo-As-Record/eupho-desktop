import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import manifest from './package.json' with { type: 'json' }

const { GITHUB_RUN_NUMBER: run, GITHUB_SHA: sha } = process.env
const buildLabel =
  run && /^\d+$/.test(run) && sha && /^[a-f0-9]{40}$/.test(sha)
    ? `构建 ${run} · ${sha.slice(0, 8)}`
    : '本地构建'

export default defineConfig({
  root: 'src/ui',
  base: './',
  define: { __DESKTOP_VERSION__: JSON.stringify(`${manifest.version} · ${buildLabel}`) },
  // Resolve character references with a table, not a detached HTML element.
  resolve: {
    alias: [
      {
        find: /^decode-named-character-reference$/,
        replacement: fileURLToPath(import.meta.resolve('decode-named-character-reference')),
      },
    ],
  },
  build: { outDir: '../../dist/ui', emptyOutDir: true },
})
