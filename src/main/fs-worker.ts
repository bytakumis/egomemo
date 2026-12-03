import { parentPort } from 'node:worker_threads'
import { basename, dirname, extname, join } from 'node:path'
import { fileType, isText, MEDIA_BYTES, type Entry, type FindHit } from '../shared/model'
import { canonical, copyItem, ensureDir, errorCode, errorText, listing, mkdir, move, numbered, read, removeTree, stamp, store, textRead } from './local-fs'
import { exportNotes } from './export'
import { staticReport } from './report-html'

const ordering = new Intl.Collator('ja', { numeric: true })
function list(path: string) {
  return listing(path).filter(entry => !entry.name.startsWith('.'))
    .sort((a, b) => Number(b.directory) - Number(a.directory) || ordering.compare(a.name, b.name))
}
function scan(root: string) {
  const items: Entry[] = []
  const stack = [root]
  while (stack.length) {
    const directory = stack.pop()!
    let entries: Entry[]
    try { entries = list(directory) } catch (error) { if (directory === root) throw error; continue }
    for (const entry of entries) {
      items.push(entry)
      if (entry.directory) stack.push(entry.path)
      if (items.length >= 50_000) return items
    }
  }
  return items
}
type Search = { root: string; query: string; exact: boolean; regex: boolean; sensitive: boolean; extension: string }
function search({ root, query, exact, regex, sensitive, extension }: Search) {
  const term = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = exact ? '(?<![\\p{L}\\p{N}_])(?:' + term + ')(?![\\p{L}\\p{N}_])' : term
  const expression = new RegExp(pattern, sensitive ? 'u' : 'iu')
  const hits: FindHit[] = []
  for (const entry of scan(root)) {
    if (entry.directory || (extension && extname(entry.path).toLowerCase().slice(1) !== extension.toLowerCase().replace(/^\./, ''))) continue
    const match = expression.exec(entry.name)
    if (match) hits.push({ path: entry.path, line: 0, text: entry.name, from: match.index, to: match.index + match[0].length })
    if (!isText(entry.path)) continue
    let content: string
    try { content = textRead(entry.path).content } catch { continue }
    const lines = content.split(/\r\n|\r|\n/)
    for (const [index, line] of lines.entries()) {
      const match = expression.exec(line)
      if (!match) continue
      const start = Math.max(0, match.index - 100)
      hits.push({ path: entry.path, line: index + 1, text: line.slice(start, start + 420),
        from: match.index - start, to: Math.min(420, match.index + match[0].length - start) })
      if (hits.length >= 300) return hits
    }
    if (hits.length >= 300) return hits.slice(0, 300)
  }
  return hits
}
function media(path: string) {
  const type = fileType(path)
  const extension = extname(path).slice(1).toLowerCase()
  const mime = type === 'pdf' ? 'application/pdf' : type === 'svg' ? 'image/svg+xml' :
    'image/' + (extension === 'jpg' ? 'jpeg' : extension)
  if (!['pdf', 'image', 'svg'].includes(type)) throw new Error('表示できないファイル形式です')
  return { data: Uint8Array.from(read(path, MEDIA_BYTES).data), mime }
}
function writeText(path: string, content: string, previous: string | null) {
  return store(path, Buffer.from(content), previous === null ? null : Buffer.from(previous))
}
function writeBinary(path: string, data: Uint8Array) {
  if (data.byteLength > MEDIA_BYTES) throw new Error('ファイルサイズの上限を超えています')
  return numbered(path, candidate => store(candidate, Buffer.from(data)))!.path
}
function createNote(path: string, content = '') {
  return numbered(path, candidate => store(candidate, Buffer.from(content)))!.path
}
function duplicate(from: string, to: string, directory: boolean) {
  return numbered(to, candidate => copyItem(from, candidate, directory))!.path
}
function asset(document: string, path: string, data: Uint8Array | null, source: string | null) {
  if (source && !['image', 'svg'].includes(fileType(source))) throw new Error('対応する画像ファイルを選択してください')
  const assets = join(path, '.assets')
  const images = join(assets, 'images')
  ensureDir(assets)
  ensureDir(images)
  const name = source ? basename(source) : '貼り付け.png'
  const stored = source ? duplicate(source, join(images, name), false)
    : writeBinary(join(images, name), data!)
  return requireRelative(dirname(document), stored)
}
function requireRelative(from: string, to: string) {
  const fromParts = from.split('/')
  const toParts = to.split('/')
  while (fromParts.length && fromParts[0] === toParts[0]) { fromParts.shift(); toParts.shift() }
  return [...fromParts.map(() => '..'), ...toParts.map(encodeURIComponent)].join('/')
}

export const operations = {
  report: (path: string) => staticReport(textRead(path).content),
  canonical, stamp, textRead, list, scan, search, media, mkdir, ensureDir, move, removeTree, writeText, writeBinary,
  createNote, duplicate, asset, exportNotes,
}
parentPort?.on('message', ({ id, operation, args }: { id: number; operation: keyof typeof operations; args: never[] }) => {
  try {
    const apply = operations[operation] as (...values: never[]) => unknown
    parentPort!.postMessage({ id, value: apply(...args) })
  } catch (error) {
    parentPort!.postMessage({ id, message: errorText(error), code: errorCode(error) })
  }
})
