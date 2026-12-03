import { z } from 'zod'
import {
  identifier, pathString, settingsSchema, shellType, TEXT_BYTES, workspaceSchema,
  type Bootstrap, type DocumentState, type EditResult, type Entry, type ExportResult, type FileDescriptor,
  type FindHit, type Settings, type TerminalChunk, type TerminalSnapshot, type TrashItem, type WindowChoice,
} from './model'

const optionalNullPath = pathString.nullable()
const name = z.string().min(1).max(240)
const file = z.strictObject({ path: pathString, directory: z.boolean() })
const paths = z.array(pathString).max(500)
const documentText = z.string().max(TEXT_BYTES).refine(value => !value.includes('\0'))
const undo = z.enum(['reload', 'keep', 'save-as'])
const cols = z.number().int().min(2).max(800)
const rows = z.number().int().min(1).max(500)
const pathArg = z.strictObject({ path: pathString })
const idArg = z.strictObject({ id: identifier })

export const input = {
  bootstrap: z.null(),
  workspace: workspaceSchema,
  windowChoices: z.null(),
  newWindow: z.strictObject({ file: optionalNullPath }),
  moveTab: z.strictObject({ id: identifier, target: identifier.nullable() }),
  movePane: z.strictObject({ id: identifier }),
  closeWindow: z.null(),
  readyClose: idArg,
  importItems: z.strictObject({ directory: pathString, kind: z.enum(['files', 'folder']) }),
  list: pathArg,
  files: z.null(),
  search: z.strictObject({
    query: z.string().trim().min(1).max(256), exact: z.boolean(), regex: z.boolean(),
    sensitive: z.boolean(), directory: optionalNullPath, extension: z.string().max(20),
  }),
  createNote: z.strictObject({ directory: pathString, content: z.string().max(100_000).optional() }),
  createDir: z.strictObject({ directory: pathString, name }),
  rename: file.extend({ name }),
  duplicate: file.extend({ directoryTo: optionalNullPath }),
  move: file.extend({ directoryTo: pathString }),
  remove: file,
  moveToTrash: z.strictObject({ items: z.array(file).min(1).max(5000) }),
  trash: z.null(),
  changeTrash: z.strictObject({ action: z.enum(['restore', 'purge']), ids: z.array(identifier).min(1).max(5000).nullable() }),
  marker: z.strictObject({ path: pathString, kind: z.enum(['favorite', 'pinned']) }),
  openDoc: pathArg,
  edit: pathArg.extend({ base: z.number().int().nonnegative(), content: documentText }),
  save: z.strictObject({ paths: z.array(pathString).max(500) }),
  resolve: pathArg.extend({ choice: undo }),
  resolveDraft: z.strictObject({ id: identifier, choice: undo }),
  drafts: z.null(),
  media: pathArg,
  report: pathArg,
  closeReport: idArg,
  asset: pathArg.extend({ href: z.string().min(1).max(4096) }),
  localLink: pathArg.extend({ href: z.string().min(1).max(4096) }),
  addImage: pathArg,
  chooseExport: z.strictObject({ clear: z.boolean() }),
  exportNotes: z.strictObject({ paths, folder: optionalNullPath, saveAs: z.boolean() }).refine(args => args.folder || args.paths.length),
  exportCopy: pathArg,
  exportDiagram: z.strictObject({ name, format: z.enum(['svg', 'png']), data: z.instanceof(Uint8Array) }),
  settings: settingsSchema,
  copy: z.strictObject({ text: z.string().max(TEXT_BYTES) }),
  copyImage: pathArg,
  copyPng: z.strictObject({ data: z.instanceof(Uint8Array) }),
  showFile: pathArg,
  openDefault: pathArg,
  external: z.strictObject({ url: z.url({ protocol: /^https?$/ }).max(4096) }),
  chooseTerminal: z.null(),
  terminalStart: idArg.extend({ cwd: optionalNullPath, shell: shellType, cols, rows }),
  terminalResize: idArg.extend({ cols, rows }),
  terminalClose: idArg,
} as const

// Channels used only by native event listeners in the sandboxed preload.
export const nativeInput = {
  dropFiles: z.strictObject({ paths: z.array(pathString).min(1).max(100), paneId: identifier.nullable() }),
  dropImages: pathArg.extend({ paths: z.array(pathString).min(1).max(20) }),
  pasteImage: pathArg,
  terminalInput: idArg.extend({ data: z.string().min(1).max(65_536) }),
} as const

export type Media = { data: Uint8Array; mime: string }
export type Recovery = { id: string; path: string; updatedAt: number }
export type ImportResult = { files: FileDescriptor[]; errors: string[] }
export type DropResult = ImportResult & { paneId: string | null }
export type DraftResult = { path: string; document?: DocumentState; exported?: boolean }
export type BatchResult = { completed: string[]; failed: Array<{ key: string; message: string }>; canceled?: boolean }
export type EventMap = {
  document: DocumentState
  settings: Settings
  filesChanged: null
  routeChanged: { from: string; to: string | null }
  workspace: Bootstrap
  marker: Bootstrap['markers']
  recent: string[]
  terminalData: TerminalChunk
  terminalExit: string
  dropped: DropResult
  images: { path: string; hrefs: string[] }
  message: string
  prepareClose: string
  shortcut: string
}
export const events: Array<keyof EventMap> = [
  'document', 'settings', 'filesChanged', 'routeChanged', 'workspace', 'marker', 'recent',
  'terminalData', 'terminalExit', 'dropped', 'images', 'message', 'prepareClose', 'shortcut',
]
export interface Output {
  bootstrap: Bootstrap & { pendingImport: ImportResult }
  workspace: void
  windowChoices: WindowChoice[]
  newWindow: void
  moveTab: boolean
  movePane: boolean
  closeWindow: void
  readyClose: void
  importItems: ImportResult
  list: Entry[]
  files: Entry[]
  search: FindHit[]
  createNote: string
  createDir: string
  rename: string
  duplicate: string
  move: string
  remove: boolean
  moveToTrash: BatchResult
  trash: TrashItem[]
  changeTrash: BatchResult
  marker: Bootstrap['markers']
  openDoc: DocumentState
  edit: EditResult
  save: boolean
  resolve: DraftResult | null
  resolveDraft: DraftResult | null
  drafts: Recovery[]
  media: Media
  report: { id: string; url: string }
  closeReport: void
  asset: Media | null
  localLink: FileDescriptor | null
  addImage: string | null
  chooseExport: Settings | null
  exportNotes: ExportResult | null
  exportCopy: string | null
  exportDiagram: string | null
  settings: Settings
  copy: void
  copyImage: void
  copyPng: void
  showFile: void
  openDefault: void
  external: void
  chooseTerminal: string | null
  terminalStart: TerminalSnapshot
  terminalResize: void
  terminalClose: boolean
}
export type Method = keyof typeof input
export type Params<K extends Method> = z.infer<(typeof input)[K]>
export type NativeMethod = keyof typeof nativeInput
export type NativeParams<K extends NativeMethod> = z.infer<(typeof nativeInput)[K]>
export type Bridge = {
  request<K extends Method>(method: K, args: Params<K>): Promise<Output[K]>
  on<K extends keyof EventMap>(event: K, callback: (data: EventMap[K]) => void): () => void
  terminalInput(id: string, data: string): void
}
