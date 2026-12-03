import { basename, parent } from './model'

export function noteLink(from: string, to: string) {
  const origin = parent(from).split('/').filter(Boolean)
  const target = to.split('/').filter(Boolean)
  let common = 0
  while (origin[common] && origin[common] === target[common]) common++
  const encoded = target.slice(common).map(encodePart)
  const href = '../'.repeat(origin.length - common) + encoded.join('/')
  return { href: href.startsWith('../') ? href : './' + href, label: basename(to).replace(/\.(?:md|markdown)$/i, '') }
}
export function markdownNoteLink(label: string, href: string) {
  return '[' + label.replace(/[\\[\]*_`]/g, '\\$&') + '](' + href + ')'
}


const fragment = '#egomemo-text='
export const clipboardPrefix = 'egomemo-note:'
export const passageCopyEvent = 'egomemo:copy-passage-link'
export type Passage = { quote: string; occurrence: number }

export const passageText = (text: string) => text.replace(/\s+/g, ' ').trim()

export function makePassage(selected: string, before: string): Passage | null {
  const quote = Array.from(passageText(selected)).slice(0, 160).join('').trimEnd()
  if (!quote) return null
  // Include the start of the selected text to count even overlapping occurrences.
  const leading = selected.match(/^\s*/)?.[0] ?? ''
  const prefix = (before + leading).replace(/\s+/g, ' ').trimStart()
  const full = passageText(before + selected)
  const start = prefix.length
  let occurrence = 0
  for (let at = full.indexOf(quote); at >= 0 && at < start; at = full.indexOf(quote, at + 1)) occurrence++
  return { quote, occurrence }
}

const encodePart = (part: string) => encodeURIComponent(part)
  .replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase())

function suffix({ quote, occurrence }: Passage) { return fragment + occurrence + ',' + encodePart(quote) }

export function parsePassageHref(href: string) {
  const at = href.indexOf(fragment)
  if (at < 0 || href.length > 4096) return null
  const match = /^(\d{1,7}),(.+)$/.exec(href.slice(at + fragment.length))
  if (!match) return null
  try {
    const quote = decodeURIComponent(match[2])
    if (!quote || Array.from(quote).length > 160 || passageText(quote) !== quote) return null
    return { file: href.slice(0, at), passage: { quote, occurrence: Number(match[1]) } }
  } catch { return null }
}

export function passageClipboard(relativePath: string, passage: Passage) {
  return clipboardPrefix + relativePath.split('/').map(encodePart).join('/') + suffix(passage)
}

export function pastePassage(text: string, root: string, from: string) {
  if (!text.startsWith(clipboardPrefix)) return null
  const parsed = parsePassageHref(text.slice(clipboardPrefix.length))
  if (!parsed) return null
  try {
    const parts = parsed.file.split('/').map(decodeURIComponent)
    if (parts.some(part => !part || part === '.' || part === '..' || /[/\\\p{Cc}]/u.test(part))) return null
    const target = root.replace(/\/$/, '') + '/' + parts.join('/')
    if (!/\.(?:md|markdown)$/i.test(target)) return null
    const href = noteLink(from, target).href + suffix(parsed.passage)
    return href.length <= 4096 ? href : null
  } catch { return null }
}

export function locatePassage(text: string, { quote, occurrence }: Passage) {
  let at = -1
  for (let i = 0; i <= occurrence; i++) {
    at = text.indexOf(quote, at + 1)
    if (at === -1) return -1
  }
  return at
}
