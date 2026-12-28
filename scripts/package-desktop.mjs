import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { arch, env, platform } from 'node:process'
import builder from 'electron-builder'
import manifest from '../package.json' with { type: 'json' }

const { Arch, Platform, build } = builder
const mac = platform === 'darwin' && arch === 'arm64'
if (!mac && !(platform === 'win32' && arch === 'x64')) {
  throw new Error(`Unsupported packaging host: ${platform}-${arch}`)
}

function macOutput() {
  if (env.GITHUB_ACTIONS) throw new Error('Build macOS installers locally, not in Actions.')
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const sha = git('rev-parse', 'HEAD')
  if (sha !== git('rev-parse', 'refs/remotes/origin/main') || git('status', '--porcelain')) {
    throw new Error('Use a clean checkout of origin/main. See docs/packaging.md.')
  }
  const dir = `release/${sha}`
  if (existsSync(dir)) throw new Error(`Check existing output before rebuilding: ${dir}`)
  return dir
}

const output = mac ? macOutput() : 'release'
const version = manifest.version
const bundleVersion = version.split('-')[0]
const name = `Eupho-Desktop-${version}-${mac ? 'macos-arm64' : 'windows-x64'}`
const files = await build({
  targets: mac
    ? Platform.MAC.createTarget(['zip', 'dmg'], Arch.arm64)
    : Platform.WINDOWS.createTarget('nsis', Arch.x64),
  publish: 'never',
  config: {
    publish: null,
    appId: 'org.echoasrecord.ear-desktop',
    productName: manifest.productName,
    directories: { output },
    artifactName: name + '.${ext}',
    asar: true,
    files: ['dist/**/*', 'package.json'],
    mac: {
      icon: 'src/ui/public/eupho-dock.png',
      bundleShortVersion: bundleVersion,
      bundleVersion,
      identity: '-',
      hardenedRuntime: false,
      notarize: false,
      extendInfo: {
        NSMicrophoneUsageDescription: 'Eupho Desktop 仅在您主动开始录音时访问麦克风。',
      },
    },
    win: { icon: 'src/ui/public/eupho.ico' },
    nsis: { oneClick: false, perMachine: false },
  },
})

// Check this build's outputs, not files left by an earlier invocation.
const sums = []
for (const ext of mac ? ['zip', 'dmg'] : ['exe']) {
  const file = `${name}.${ext}`
  const path = resolve(output, file)
  if (!files.includes(path)) throw new Error(`Missing artifact: ${file}`)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  sums.push(`${hash.digest('hex')}  ${file}\n`)
}
await writeFile(resolve(output, 'SHA256SUMS'), sums.join(''))
