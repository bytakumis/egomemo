import { build } from 'esbuild'
import { chmod, copyFile, mkdir, rename, rm, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { writeThirdPartyNotices } from './write-third-party-notices.mjs'

const require = createRequire(import.meta.url)
// node-pty 1.1.0's macOS prebuild can be installed without execute bits
// (microsoft/node-pty#850). Fix the project copy before ASAR and signing.
if (process.platform === 'darwin') {
  const pty = dirname(require.resolve('node-pty/package.json'))
  for (const relative of ['build/Release', 'build/Debug', 'prebuilds/darwin-' + process.arch]) {
    const helper = join(pty, relative, 'spawn-helper')
    let mode
    try { mode = (await stat(helper)).mode } catch (error) { if (error.code !== 'ENOENT') throw error; continue }
    if ((mode & 0o111) === 0o111) continue
    const temporary = helper + '.' + randomUUID()
    try {
      // pnpm can hard-link files to its shared store. Replace the inode so
      // that chmod affects only the dependency in this checkout.
      await copyFile(helper, temporary, constants.COPYFILE_EXCL)
      await chmod(temporary, 0o755)
      await rename(temporary, helper)
    } finally { await rm(temporary, { force: true }) }
  }
}

const headers = join(dirname(require.resolve('node-api-headers/package.json')), 'include')
await mkdir('dist/main', { recursive: true })
const linkFlags = process.platform === 'darwin'
  ? ['-bundle', '-undefined', 'dynamic_lookup']
  : ['-shared', '-fPIC']
const cc = spawnSync('cc', [
  '-std=c11', '-O2', '-Wall', '-Wextra', '-Werror', ...linkFlags,
  '-I', headers, 'native/local-fs.c', '-o', 'dist/main/local-fs.node',
], { stdio: 'inherit' })
if (cc.error) throw cc.error
if (cc.status !== 0) process.exit(cc.status ?? 1)

const bundle = await build({
  metafile: true,
  entryPoints: {
    index: 'src/main/index.ts',
    preload: 'src/preload/index.ts',
    'fs-worker': 'src/main/fs-worker.ts',
  },
  outdir: 'dist/main',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  external: ['electron', 'node-pty', './local-fs.node'],
})

await writeThirdPartyNotices(bundle.metafile)
