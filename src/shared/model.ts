import { languages } from './localization'
import { z } from 'zod'

export const MAX_PANES = 5
export const TEXT_BYTES = 8 * 1024 * 1024
export const MEDIA_BYTES = 80 * 1024 * 1024
export const pathString = z.string().min(1).max(4096).refine(value => !value.includes('\0'))
export const identifier = z.uuid()
export const modes = z.enum(['source', 'rich', 'preview', 'structure'])
export const shellType = z.enum(['default', 'zsh', 'bash'])
export const color = z.string().regex(/^#[\da-fA-F]{6}$/)
export const themeNames = ['dark', 'light', 'system', 'paper', 'pine', 'midnight'] as const
const short = z.string().max(192)
const position = z.number().int().min(0).max(100_000_000)
export const paneContent = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('empty') }),
  z.strictObject({ kind: z.literal('file'), path: pathString, mode: modes, editMode: z.enum(['source', 'rich']).optional(), block: position.optional() }),
  z.strictObject({ kind: z.literal('terminal'), cwd: pathString.nullable(), shell: shellType, title: short }),
])
export const paneView = z.strictObject({
  scroll: z.number().min(0).max(100_000_000).optional(),
  anchor: position.optional(),
  head: position.optional(),
  page: z.number().int().min(1).max(100_000).optional(),
  zoom: z.number().min(0.1).max(12).optional(),
  panX: z.number().min(-100_000).max(100_000).optional(),
  panY: z.number().min(-100_000).max(100_000).optional(),
  fit: z.enum(['width', 'page', 'actual']).optional(),
  rotation: z.number().int().min(0).max(270).multipleOf(90).optional(),
  background: z.enum(['checker', 'dark', 'light']).optional(),
  thumbnails: z.boolean().optional(),
  collapsed: z.array(z.string().max(4096)).max(3000).optional(),
  collapseDefault: z.boolean().optional(),
})
export const paneSchema = z.strictObject({ id: identifier, content: paneContent, view: paneView })
export type Pane = z.infer<typeof paneSchema>
export type PaneContent = z.infer<typeof paneContent>
export type PaneView = z.infer<typeof paneView>
export type Mode = z.infer<typeof modes>

export type Layout =
  | { type: 'pane'; paneId: string }
  | { type: 'split'; direction: 'horizontal' | 'vertical'; ratio: number; first: Layout; second: Layout }

// Bound tree depth before parsing untrusted IPC and reject duplicate/missing leaves.
function layoutAt(depth: number): z.ZodType<Layout> {
  const leaf = z.strictObject({ type: z.literal('pane'), paneId: identifier })
  if (depth === MAX_PANES) return leaf
  const child = layoutAt(depth + 1)
  return z.union([leaf, z.strictObject({
    type: z.literal('split'), direction: z.enum(['horizontal', 'vertical']),
    ratio: z.number().min(0.08).max(0.92), first: child, second: child,
  })])
}
export function leaves(layout: Layout): string[] {
  return layout.type === 'pane' ? [layout.paneId] : [...leaves(layout.first), ...leaves(layout.second)]
}
export const tabSchema = z.strictObject({
  id: identifier, title: short, pinned: z.boolean(), panes: z.array(paneSchema).min(1).max(MAX_PANES),
  layout: layoutAt(1), active: identifier, maximized: identifier.nullable(),
}).refine(tab => {
  const ids = leaves(tab.layout)
  return ids.length === tab.panes.length && new Set(ids).size === ids.length
    && new Set(tab.panes.map(pane => pane.id)).size === ids.length
    && tab.panes.every(pane => ids.includes(pane.id)) && ids.includes(tab.active)
    && (tab.maximized === null || ids.includes(tab.maximized))
}, 'ペイン構成が一致しません')
export type WorkspaceTab = z.infer<typeof tabSchema>

export const explorerSchema = z.strictObject({
  visible: z.boolean(), width: z.number().min(160).max(560),
  expanded: z.array(pathString).max(4000), selected: pathString.nullable(),
})
export type ExplorerState = z.infer<typeof explorerSchema>
export const workspaceSchema = z.strictObject({
  explorer: explorerSchema, tabs: z.array(tabSchema).min(1).max(100),
  active: identifier, closed: z.array(tabSchema).max(20),
}).refine(state => {
  const ids = state.tabs.flatMap(tab => [tab.id, ...tab.panes.map(pane => pane.id)])
  return new Set(ids).size === ids.length && state.tabs.some(tab => tab.id === state.active)
})
export type Workspace = z.infer<typeof workspaceSchema>

export const noteTemplateSchema = z.strictObject({
  id: identifier, name: z.string().trim().min(1).max(100), content: z.string().max(100_000),
})
export type NoteTemplate = z.infer<typeof noteTemplateSchema>
export const settingsSchema = z.strictObject({
  language: z.enum(languages).default('ja'),
  noteName: z.string().min(1).max(140).refine(name => !/[/\\\0\r\n]/.test(name) && !name.startsWith('.')),
  noteTemplates: z.array(noteTemplateSchema).max(30).optional(),
  restoreSession: z.boolean(),
  confirmDelete: z.boolean(),
  useTrash: z.boolean(),
  mode: z.enum(['source', 'rich', 'preview']),
  editorFont: short,
  editorSize: z.number().int().min(10).max(40),
  lineHeight: z.number().min(1).max(2.5),
  tabSize: z.number().int().min(1).max(8),
  lineNumbers: z.boolean(),
  wrap: z.boolean(),
  autoIndent: z.boolean(),
  autosave: z.boolean(),
  autosaveMs: z.number().int().min(200).max(5000),
  theme: z.enum(themeNames),
  accent: color,
  themeColors: z.strictObject({ background: color.optional(), text: color.optional(), accent: color.optional() }).optional(),
  density: z.enum(['compact', 'comfortable']),
  explorerVisible: z.boolean(),
  statusVisible: z.boolean(),
  uiFont: short,
  shell: shellType,
  terminalDir: z.enum(['home', 'root', 'selected', 'choose']),
  terminalFont: short,
  terminalSize: z.number().int().min(9).max(36),
  terminalCursor: z.enum(['block', 'underline', 'bar']),
  terminalScrollback: z.number().int().min(100).max(20_000),
  terminalTheme: z.enum(['dark', 'light']),
  exportDirectory: pathString.nullable(),
  exportName: z.enum(['original', 'date']),
  exportCollision: z.enum(['number', 'skip']),
  exportImages: z.boolean(),
  revealExport: z.boolean(),
})
export type Settings = z.infer<typeof settingsSchema>
export const defaultSettings: Settings = {
  language: 'ja', noteName: 'Untitled', restoreSession: true, confirmDelete: true, useTrash: true,
  mode: 'rich', editorFont: 'JetBrains Mono', editorSize: 14, lineHeight: 1.65, tabSize: 2,
  lineNumbers: true, wrap: true, autoIndent: true, autosave: true, autosaveMs: 500,
  theme: 'dark', accent: '#82AAFF', density: 'compact', explorerVisible: true, statusVisible: true,
  uiFont: '', shell: 'default', terminalDir: 'root', terminalFont: 'JetBrains Mono', terminalSize: 13,
  terminalCursor: 'bar', terminalScrollback: 5000, terminalTheme: 'dark',
  exportDirectory: null, exportName: 'original', exportCollision: 'number', exportImages: true,
  revealExport: false,
}

export type Entry = { path: string; name: string; directory: boolean }
export type Marker = { path: string; favorite: boolean; pinned: boolean }
export type TrashItem = { id: string; original: string; directory: boolean; time: number }
export type SaveStatus = 'saved' | 'editing' | 'saving' | 'error' | 'conflict' | 'external'
export type DocumentState = {
  path: string
  content: string
  revision: number
  savedRevision: number
  status: SaveStatus
  dirty: boolean
  updatedAt: number
  message?: string
  external?: 'changed' | 'missing'
  recovery?: boolean
}
export type EditResult = { document: DocumentState; accepted: boolean; recoveryId?: string }
export type FindHit = { path: string; line: number; text: string; from: number; to: number }
export type Bootstrap = {
  id: string
  root: string
  workspace: Workspace
  settings: Settings
  markers: Marker[]
  recent: string[]
}
export type WindowChoice = { id: string; label: string }
export type FileDescriptor = { path: string; directory: boolean }
export type TerminalChunk = { id: string; offset: number; data: string }
export type TerminalSnapshot = { offset: number; buffer: string; exited: boolean }
export type ExportResult = { written: number; skipped: number; directory: string; path?: string }

const types: Record<string, 'markdown' | 'text' | 'json' | 'yaml' | 'csv' | 'pdf' | 'image' | 'svg' | 'mermaid' | 'html'> = {
  md: 'markdown', markdown: 'markdown', txt: 'text', json: 'json', yaml: 'yaml', yml: 'yaml', csv: 'csv',
  pdf: 'pdf', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', svg: 'svg',
  mmd: 'mermaid', mermaid: 'mermaid', html: 'html', htm: 'html',
}
export type FileType = typeof types[string] | 'unsupported'
export function fileType(path: string): FileType {
  const extension = basename(path).split('.').at(-1)?.toLowerCase() ?? ''
  return Object.hasOwn(types, extension) ? types[extension] : 'unsupported'
}
export function isText(path: string): boolean {
  return ['markdown', 'text', 'json', 'yaml', 'csv', 'svg', 'mermaid'].includes(fileType(path))
}
export function basename(path: string) { return path.split('/').at(-1) || '/' }
export function parent(path: string) { return path.slice(0, path.lastIndexOf('/')) || '/' }
export function under(base: string, path: string) { return path === base || path.startsWith(base === '/' ? '/' : base + '/') }
export function replacePrefix(path: string, from: string, to: string) { return under(from, path) ? to + path.slice(from.length) : path }
export function markdownEditMode(settings: Settings) { return settings.mode === 'source' ? 'source' : 'rich' }
export function suggestMode(path: string, settings: Settings): Mode {
  const type = fileType(path)
  if (type === 'markdown') return settings.mode
  if (['json', 'yaml', 'csv'].includes(type)) return 'structure'
  if (['pdf', 'image', 'svg', 'mermaid', 'html'].includes(type)) return 'preview'
  return 'source'
}
