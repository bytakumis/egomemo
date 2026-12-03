import type { Code, Root } from 'mdast'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkFrontmatter from 'remark-frontmatter'

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath).use(remarkFrontmatter).freeze()
export const parseMarkdown = (source: string): Root => parser.parse(source)

export function mermaidFence(source: string, line?: number): Code | undefined {
  // Normal Markdown needs no second parse to choose its preview.
  if (line === undefined && !/^(?:`{3,}|~{3,})[ \t]*mermaid(?:\s|$)/i.test(source.trimStart())) return
  const { children } = parseMarkdown(source)
  return children.find((node): node is Code => node.type === 'code' && node.lang?.toLowerCase() === 'mermaid'
    && (line === undefined ? children.length === 1 : node.position?.start.line === line))
}

// CodeMirror supplies LF-normalized text. Insert outside existing Markdown blocks
// and never replace the user's selection or split a line of prose.
export function mermaidInsertion(source: string, position: number) {
  const block = parseMarkdown(source).children.find(node =>
    (node.position?.start.offset ?? Infinity) <= position && position <= (node.position?.end.offset ?? -1))
  const end = block?.position?.end.offset ?? position
  const nextLine = source.indexOf('\n', end)
  const at = nextLine < 0 ? source.length : nextLine
  const prefix = at === 0 || source[at - 1] === '\n' ? '' : '\n\n'
  const open = String.fromCharCode(96).repeat(3)
  const start = prefix + open + 'mermaid\n'
  return { at, insert: start + '\n' + open, anchor: at + start.length }
}

export function safeColors(style: string) {
  const colors: { color?: string; backgroundColor?: string } = {}
  for (const part of style.split(';').filter(part => part.trim())) {
    const match = /^(color|background-color)\s*:\s*(#[0-9a-f]{6})$/i.exec(part.trim())
    if (!match) return null
    colors[match[1].toLowerCase() === 'color' ? 'color' : 'backgroundColor'] = match[2]
  }
  return Object.keys(colors).length ? colors : null
}
export function colorStyle(colors: { color?: string; backgroundColor?: string }) {
  return [colors.color && 'color: ' + colors.color, colors.backgroundColor && 'background-color: ' + colors.backgroundColor]
    .filter(Boolean).join('; ') + ';'
}
