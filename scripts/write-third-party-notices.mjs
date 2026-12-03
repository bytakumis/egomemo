import { readFile, readdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve, sep } from 'node:path'

const require = createRequire(import.meta.url)

function packageRoot(input) {
  const absolute = resolve(input)
  const marker = sep + 'node_modules' + sep
  const index = absolute.lastIndexOf(marker)
  if (index < 0) return null

  const start = index + marker.length
  const parts = absolute.slice(start).split(sep)
  return absolute.slice(0, start) + parts.slice(0, parts[0].startsWith('@') ? 2 : 1).join(sep)
}

export async function writeThirdPartyNotices(metafile) {
  const ptyRequire = createRequire(require.resolve('node-pty/package.json'))
  const roots = new Set([
    ...Object.keys(metafile.inputs).map(packageRoot).filter(Boolean),
    dirname(require.resolve('node-pty/package.json')),
    dirname(ptyRequire.resolve('node-addon-api/package.json')),
    dirname(require.resolve('node-api-headers/package.json')),
  ])

  // These releases omit standalone license text in the npm tarball.
  const separatelyDocumented = new Set(['format@0.2.2', 'remark-math@6.0.0'])
  const notices = new Map()
  for (const root of roots) {
    const { name, version, license } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
    const key = name + '@' + version
    if (notices.has(key)) continue
    const files = (await readdir(root, { withFileTypes: true }))
      .filter(entry => entry.isFile() && /^(licen[cs]e|notice|copying|copyright)(?:[._-]|$)/i.test(entry.name))
      .map(entry => entry.name)
      .sort()
    if (!files.length) {
      if (!separatelyDocumented.has(key)) throw new Error('Missing license notice for ' + key)
      notices.set(key, '## ' + key + '\n\nSee THIRD-PARTY.md in the application resources.')
      continue
    }
    const texts = await Promise.all(files.map(async file =>
      '### ' + file + '\n\n' + (await readFile(join(root, file), 'utf8')).trim()
    ))
    notices.set(key, '## ' + key + (license ? ' (' + license + ')' : '') + '\n\n' + texts.join('\n\n'))
  }

  const body = [...notices.entries()].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([, text]) => text)
  await writeFile('dist/main/THIRD-PARTY-MAIN.md', '# Main process and native dependencies\n\n' + body.join('\n\n') + '\n')
}
