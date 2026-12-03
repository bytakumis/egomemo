import { createHash } from 'node:crypto'
import { basename, dirname, extname, join, relative } from 'node:path'
import { visit } from 'unist-util-visit'
import { parseMarkdown } from '../shared/markdown'
import { fileType, MEDIA_BYTES, under, type ExportResult } from '../shared/model'
import { localReference, protectedUnder, Scope } from './guard'
import { ensureDir, numbered, read, stamp, store } from './local-fs'

type Replacement = { start: number; end: number; href: string }

function destination(raw: string, definition: boolean) {
  const label = raw.indexOf('[')
  if (label < 0) return null
  let depth = 1
  let index = label + 1
  for (; index < raw.length && depth; index++) {
    if (raw[index] === '\\') index++
    else if (raw[index] === '[') depth++
    else if (raw[index] === ']') depth--
  }
  if (raw[index] !== (definition ? ':' : '(')) return null
  index++
  while (/\s/.test(raw[index] ?? '')) index++
  const angle = raw[index] === '<'
  const start = index + Number(angle)
  depth = 0
  for (index = start; index < raw.length; index++) {
    const char = raw[index]
    if (char === '\\') index++
    else if (angle ? char === '>' : /\s/.test(char) || (char === ')' && !depth)) break
    else if (!angle && char === '(') depth++
    else if (!angle && char === ')') depth--
  }
  return start < index ? { start, end: index } : null
}
export function imageReferences(source: string): Replacement[] {
  const tree = parseMarkdown(source)
  const references = new Set<string>()
  const result: Replacement[] = []
  visit(tree, 'imageReference', node => { references.add(node.identifier) })
  visit(tree, node => {
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start === undefined || end === undefined) return
    if (node.type === 'image' || (node.type === 'definition' && references.has(node.identifier))) {
      const span = destination(source.slice(start, end), node.type === 'definition')
      if (span) result.push({ start: start + span.start, end: start + span.end, href: node.url })
    } else if (node.type === 'html') {
      for (const match of node.value.matchAll(/<img\s[^>]*?\ssrc\s*=\s*(["'])([^"']+)\1[^>]*>/gi)) {
        const offset = match[0].indexOf(match[1] + match[2]) + 1
        const at = start + match.index + offset
        result.push({ start: at, end: at + match[2].length, href: match[2] })
      }
    }
  })
  return result.sort((a, b) => b.start - a.start)
}

export type ExportRequest = {
  notes: Array<{ path: string; content: string }>
  root: string
  profileDirectory: string
  directory: string
  preserveFrom: string | null
  explicitName: string | null
  nameRule: 'original' | 'date'
  collision: 'number' | 'skip'
  images: boolean
}
export function exportNotes(request: ExportRequest): ExportResult {
  const { directory, root } = request
  const scope = new Scope(root)
  stamp(directory, true)
  const results: ExportResult = { written: 0, skipped: 0, directory }
  const assetCache = new Map<string, string>()
  for (const note of request.notes) {
    const subpath = request.preserveFrom ? relative(request.preserveFrom, dirname(note.path)) : ''
    const targetDir = join(directory, subpath)
    if (!under(directory, targetDir) || protectedUnder(request.profileDirectory, targetDir)) throw new Error('書き出し先が無効です')
    let next = directory
    for (const segment of subpath.split('/').filter(Boolean)) { next = join(next, segment); ensureDir(next) }
    const extension = extname(note.path)
    const date = new Date().toLocaleDateString('sv-SE')
    const name = request.explicitName ?? (request.nameRule === 'date' ? date + ' ' : '')
      + basename(note.path, extension) + '.md'
    let content = note.content
    if (request.images) {
      for (const span of imageReferences(content)) {
        const from = localReference(note.path, span.href)
        if (!from || !scope.isAllowed(from, 'file', true) || !['image', 'svg'].includes(fileType(from))) continue
        const key = targetDir + '\0' + from
        let href = assetCache.get(key)
        if (!href) {
          let bytes: Buffer
          try { bytes = read(from, MEDIA_BYTES).data } catch { continue }
          const assets = join(targetDir, '.assets')
          const images = join(assets, 'images')
          ensureDir(assets)
          ensureDir(images)
          const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 12)
          const name = digest + '-' + basename(from).slice(-100)
          const to = join(images, name)
          if (to === from) href = '.assets/images/' + encodeURIComponent(name)
          else {
            const output = numbered(to, path => store(path, bytes))!
            href = '.assets/images/' + encodeURIComponent(basename(output.path))
          }
          assetCache.set(key, href)
        }
        content = content.slice(0, span.start) + href + content.slice(span.end)
      }
    }
    const output = numbered(join(targetDir, name), path => store(path, Buffer.from(content)),
      request.collision === 'skip' && !request.explicitName)
    if (output) { results.written++; results.path = output.path } else results.skipped++
  }
  return results
}
