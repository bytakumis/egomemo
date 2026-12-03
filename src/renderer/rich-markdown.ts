import type { JSONContent } from '@tiptap/core'
import type { PhrasingContent, RootContent } from 'mdast'
import { parseMarkdown, safeColors, colorStyle } from '../shared/markdown'

type Mark = NonNullable<JSONContent['marks']>[number]
type Block = { raw: string; before: string; signature: string }
const tick = String.fromCharCode(96)
const text = (value: string, marks: Mark[]): JSONContent => ({ type: 'text', text: value, marks: marks.length ? marks : undefined })
export const safeHref = (value: string) => !!value && !/[\p{Cc}\\]/u.test(value)
  && (/^https?:\/\//i.test(value) || (!/^[a-z][a-z0-9+.-]*:/i.test(value) && !value.startsWith('//')))

function inlines(children: PhrasingContent[], inherited: Mark[] = []): JSONContent[] | null {
  const content: JSONContent[] = []
  let styles: Mark[] = []
  for (const node of children) {
    const marks = [...inherited, ...styles]
    if (node.type === 'html') {
      const open = /^<span\s+style=(["'])([^"']+)\1\s*>$/i.exec(node.value)
      if (open) {
        const attrs = safeColors(open[2])
        if (!attrs || styles.length) return null
        styles = [{ type: 'textStyle', attrs }]
      } else if (/^<\/span\s*>$/i.test(node.value) && styles.length) styles = []
      else return null
      continue
    }
    if (node.type === 'text' && node.value) content.push(text(node.value, marks))
    else if (node.type === 'inlineCode') content.push(text(node.value, [...marks, { type: 'code' }]))
    else if (node.type === 'break') content.push({ type: 'hardBreak' })
    else if (node.type === 'image' && safeHref(node.url)) content.push({
      type: 'image', attrs: { src: node.url, alt: node.alt, title: node.title },
    })
    else if (node.type === 'strong' || node.type === 'emphasis' || node.type === 'delete' || node.type === 'link') {
      if (node.type === 'link' && !safeHref(node.url)) return null
      const mark = node.type === 'link' ? { type: 'link', attrs: { href: node.url, title: node.title } }
        : { type: ({ strong: 'bold', emphasis: 'italic', delete: 'strike' } as const)[node.type] }
      const value = inlines(node.children, [...marks, mark])
      if (!value) return null
      content.push(...value)
    } else if (node.type !== 'text') return null
  }
  return styles.length ? null : content
}
function block(node: RootContent): JSONContent | null {
  switch (node.type) {
    case 'paragraph':
    case 'heading': {
      const content = inlines(node.children)
      if (!content) return null
      return { type: node.type, attrs: node.type === 'heading' ? { level: node.depth } : undefined, content }
    }
    case 'thematicBreak': return { type: 'horizontalRule' }
    case 'code':
      if (node.lang?.toLowerCase() === 'mermaid' || node.meta) return null
      return { type: 'codeBlock', attrs: { language: node.lang }, content: node.value ? [text(node.value, [])] : [] }
    case 'blockquote': {
      const content = node.children.map(block)
      return content.length && content.every(Boolean) ? { type: 'blockquote', content: content as JSONContent[] } : null
    }
    case 'list': {
      const checked = node.children.filter(item => typeof item.checked === 'boolean').length
      if (checked && (checked !== node.children.length || node.ordered)) return null
      const content = node.children.map(item => {
        const nested = item.children.map(block)
        if (!nested.every(Boolean)) return null
        if (nested[0]?.type !== 'paragraph') nested.unshift({ type: 'paragraph' })
        return { type: checked ? 'taskItem' : 'listItem', attrs: checked ? { checked: item.checked } : undefined, content: nested as JSONContent[] }
      })
      return content.every(Boolean) ? { type: checked ? 'taskList' : node.ordered ? 'orderedList' : 'bulletList',
        attrs: node.ordered ? { start: node.start ?? 1 } : undefined, content: content as JSONContent[] } : null
    }
    case 'table': {
      const rows: JSONContent[] = []
      for (const [rowIndex, row] of node.children.entries()) {
        const cells: JSONContent[] = []
        for (const [column, cell] of row.children.entries()) {
          const content = inlines(cell.children)
          if (!content) return null
          cells.push({ type: rowIndex ? 'tableCell' : 'tableHeader', attrs: { align: node.align?.[column] },
            content: [{ type: 'paragraph', content }] })
        }
        rows.push({ type: 'tableRow', content: cells })
      }
      return { type: 'table', content: rows }
    }
    default: return null
  }
}
const escapeText = (value: string) => value.replace(/[\\[\]*_~&<>|]/g, '\\$&')
  .replace(/(^|\n)([ \t]*)(#{1,6}(?=\s)|>(?=\s)|[-+](?=\s)|\d+[.)](?=\s)|-{3,}(?=$|\n))/g,
    (_match, start: string, spaces: string, token: string) => start + spaces + token.replace(/([#>+.)-])/, '\\$1'))
const destination = (value: string) => value.replace(/[\s<>()\\]/g, char => encodeURIComponent(char) === char
  ? '%' + char.charCodeAt(0).toString(16).padStart(2, '0') : encodeURIComponent(char))
const title = (value?: string) => value ? ' "' + value.replace(/["\\]/g, '\\$&').replace(/\r?\n/g, ' ') + '"' : ''
function inline(node: JSONContent): string {
  if (node.type === 'image') {
    const attrs = node.attrs ?? {}
    return safeHref(attrs.src) ? '![' + escapeText(attrs.alt ?? '') + '](' + destination(attrs.src) + title(attrs.title) + ')' : ''
  }
  if (node.type === 'hardBreak') return '  \n'
  const raw = node.text ?? ''
  const code = node.marks?.some(mark => mark.type === 'code')
  const delimiters = new RegExp(tick + '+', 'g')
  const leading = /^\s*/.exec(raw)?.[0] ?? ''
  const trailing = /\s*$/.exec(raw)?.[0] ?? ''
  if (!raw.trim()) return raw
  let value = code
    ? (() => {
      const fence = tick.repeat(1 + Math.max(0, ...Array.from(raw.matchAll(delimiters), match => match[0].length)))
      const pad = raw.startsWith(tick) || raw.endsWith(tick) || (raw.startsWith(' ') && raw.endsWith(' ')) ? ' ' : ''
      return fence + pad + raw + pad + fence
    })()
    : escapeText(raw.slice(leading.length, raw.length - trailing.length))
  for (const mark of [...(node.marks ?? [])].reverse()) {
    if (mark.type === 'bold') value = '**' + value + '**'
    if (mark.type === 'italic') value = '*' + value + '*'
    if (mark.type === 'strike') value = '~~' + value + '~~'
    if (mark.type === 'link' && safeHref(mark.attrs?.href)) value = '[' + value + '](' + destination(mark.attrs!.href) + title(mark.attrs?.title) + ')'
    if (mark.type === 'textStyle' && mark.attrs) {
      const style = colorStyle(mark.attrs)
      if (safeColors(style)) value = '<span style="' + style + '">' + value + '</span>'
    }
  }
  return code ? value : leading + value + trailing
}
const lines = (node: JSONContent) => (node.content ?? []).map(inline).join('')
export function serializeBlock(node: JSONContent): string {
  const children = node.content ?? []
  switch (node.type) {
    case 'rawBlock': return node.attrs!.source
    case 'heading': return '#'.repeat(Number(node.attrs?.level) || 1) + ' ' + lines(node)
    case 'paragraph': return lines(node)
    case 'horizontalRule': return '---'
    case 'codeBlock': {
      const source = node.content?.map(item => item.text ?? '').join('') ?? ''
      const fence = tick.repeat(Math.max(3, 1 + Math.max(0, ...Array.from(source.matchAll(new RegExp(tick + '+', 'g')), match => match[0].length))))
      const lang = /^[\w+-]*$/.test(node.attrs?.language ?? '') ? node.attrs?.language ?? '' : ''
      return fence + lang + '\n' + source + '\n' + fence
    }
    case 'blockquote': return children.map(serializeBlock).join('\n\n').split('\n')
      .map(line => line ? '> ' + line : '>').join('\n')
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return children.map((item, index) => {
        const nested = item.content ?? []
        const marker = node.type === 'orderedList' ? (Number(node.attrs?.start ?? 1) + index) + '. ' : '- '
        const check = node.type === 'taskList' ? (item.attrs?.checked ? '[x] ' : '[ ] ') : ''
        return marker + check + nested.map(serializeBlock).join('\n').split('\n')
          .map((line, index) => index && line ? ' '.repeat(marker.length) + line : line).join('\n')
      }).join('\n')
    case 'table': {
      const width = Math.max(1, ...children.map(row => row.content?.length ?? 0))
      const row = (values: string[]) => '| ' + values.join(' | ') + ' |'
      const textRow = (value: JSONContent) => row(Array.from({ length: width }, (_, i) =>
        (value.content?.[i]?.content ?? []).map(serializeBlock).join(' ').replace(/\n/g, ' ')))
      const divider = row(Array.from({ length: width }, (_, index) => {
        const align = children[0]?.content?.[index]?.attrs?.align
        return (align === 'left' || align === 'center' ? ':' : '') + '---' + (align === 'right' || align === 'center' ? ':' : '')
      }))
      return children.length ? [textRow(children[0]), divider, ...children.slice(1).map(textRow)].join('\n') : ''
    }
    default: return children.map(serializeBlock).join('\n\n')
  }
}
function signature(node: JSONContent) {
  return JSON.stringify(node, (name, value: unknown) => name === 'origin' ? undefined : value)
}

export class RichMarkdown {
  readonly doc: JSONContent
  private readonly blocks = new Map<number, Block>()
  private readonly trail: string
  private readonly eol: string

  constructor(source: string) {
    const nodes: JSONContent[] = []
    let end = 0
    this.eol = source.match(/\r\n|\r|\n/)?.[0] ?? '\n'
    for (const child of parseMarkdown(source).children) {
      const start = child.position?.start.offset
      const next = child.position?.end.offset
      if (start === undefined || next === undefined) continue
      const raw = source.slice(start, next)
      const origin = nodes.length + 1
      const node = block(child) ?? { type: 'rawBlock', attrs: { source: raw } }
      node.attrs = { ...node.attrs, origin }
      this.blocks.set(origin, { raw, before: source.slice(end, start), signature: signature(node) })
      nodes.push(node)
      end = next
    }
    this.trail = source.slice(end)
    this.doc = { type: 'doc', content: nodes.length ? nodes : [{ type: 'paragraph' }] }
  }
  bind(doc: JSONContent) {
    for (const node of doc.content ?? []) {
      const original = this.blocks.get(node.attrs?.origin)
      if (original) original.signature = signature(node)
    }
  }
  serialize(doc: JSONContent) {
    const used = new Set<number>()
    const formatted: string[] = []
    for (const node of doc.content ?? []) {
      const origin = node.attrs?.origin as number | undefined
      const previous = origin && !used.has(origin) ? this.blocks.get(origin) : undefined
      if (origin) used.add(origin)
      const exact = previous?.signature === signature(node)
      const serialized = exact ? previous.raw : serializeBlock(node)
      const content = exact || node.type === 'rawBlock' ? serialized : serialized.replace(/\r\n|\r|\n/g, this.eol)
      if (!content && !previous) continue
      const before = previous?.before
      if (!formatted.length) formatted.push((before?.replace(/^[\r\n]+(?=\S)/, '') ?? '') + content)
      else {
        const separator = before && /[\r\n]/.test(before) ? before : this.eol.repeat(2)
        formatted.push(separator + content)
      }
    }
    return formatted.join('') + this.trail
  }
}
