import { translate } from '../shared/localization'
import { readdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { pathString, TEXT_BYTES, under, replacePrefix, type DocumentState, type EditResult, type Settings } from '../shared/model'
import type { Recovery } from '../shared/ipc'
import type { FsWorker } from './fs-client'
import type { StateFiles } from './state'

type Disk = { content: string; stamp: string }
type Document = {
  state: DocumentState
  disk: Disk | null
  busy: Promise<unknown>
  saveTimer?: ReturnType<typeof setTimeout>
  draftTimer?: ReturnType<typeof setTimeout>
  draftId?: string
}
const draftSchema = z.strictObject({
  id: z.uuid(), path: pathString, content: z.string().max(TEXT_BYTES),
  base: z.string().max(TEXT_BYTES).nullable(), updatedAt: z.number(),
})
type Draft = z.infer<typeof draftSchema>

export class Documents {
  private readonly items = new Map<string, Document>()
  private readonly opening = new Map<string, Promise<DocumentState>>()
  private readonly drafts = new Map<string, Draft>()
  private readonly frozen = new Set<string>()
  private polling = false

  constructor(private readonly fs: FsWorker, private readonly state: StateFiles,
    private readonly settings: () => Settings, private readonly emit: (doc: DocumentState) => void,
    private readonly report: (message: string) => void) {}

  async load() {
    await this.state.ensure('recovery')
    for (const file of await readdir(join(this.state.directory, 'recovery'))) {
      if (!/^[a-f0-9-]{36}\.json$/i.test(file)) continue
      const value = draftSchema.safeParse(await this.state.load('recovery/' + file, null))
      if (value.success && value.data.id + '.json' === file) this.drafts.set(value.data.id, value.data)
    }
  }
  find(path: string) { return this.items.get(path)?.state }
  all() { return [...this.items.keys()] }
  recovery() { return [...this.drafts.values()].map(({ id, path, updatedAt }): Recovery => ({ id, path, updatedAt })) }
  draft(id: string) { return this.drafts.get(id) }

  open(path: string): Promise<DocumentState> {
    const known = this.items.get(path)
    if (known) return Promise.resolve(known.state)
    const pending = this.opening.get(path)
    if (pending) return pending
    const work = this.fs.call('textRead', path).then(disk => {
      const state: DocumentState = { path, content: disk.content, revision: 0, savedRevision: 0,
        dirty: false, status: 'saved', updatedAt: Date.now() }
      this.items.set(path, { disk, state, busy: Promise.resolve() })
      return state
    }).finally(() => this.opening.delete(path))
    this.opening.set(path, work)
    return work
  }

  private change(doc: Document, patch: Partial<DocumentState>) {
    doc.state = { ...doc.state, ...patch, updatedAt: Date.now() }
    this.emit(doc.state)
    return doc.state
  }
  private queue<T>(doc: Document, job: () => Promise<T>) {
    const result = doc.busy.catch(() => undefined).then(job)
    doc.busy = result
    return result
  }
  private writeDraft(draft: Draft) {
    this.drafts.set(draft.id, draft)
    return this.state.write('recovery/' + draft.id + '.json', draft)
  }
  private async eraseDraft(id: string) {
    await this.state.erase('recovery/' + id + '.json')
    this.drafts.delete(id)
  }
  private async refreshDraft(doc: Document) {
    clearTimeout(doc.draftTimer)
    const id = doc.draftId
    if (!doc.state.dirty) {
      if (id) { doc.draftId = undefined; await this.eraseDraft(id) }
      return
    }
    doc.draftId = id ?? randomUUID()
    return this.writeDraft({ id: doc.draftId, path: doc.state.path, content: doc.state.content,
      base: doc.disk?.content ?? null, updatedAt: doc.state.updatedAt })
  }
  private debounce(doc: Document) {
    clearTimeout(doc.saveTimer)
    if (!doc.draftTimer || !doc.draftId) {
      clearTimeout(doc.draftTimer)
      doc.draftTimer = setTimeout(() => {
        doc.draftTimer = undefined
        void this.refreshDraft(doc).catch(() => this.report('復旧データの保存に失敗しました'))
      }, doc.draftId ? 120 : 0)
    }
    const settings = this.settings()
    if (settings.autosave && !doc.state.external) {
      doc.saveTimer = setTimeout(() => { void this.save(doc.state.path) }, settings.autosaveMs)
    }
  }

  async edit(path: string, base: number, content: string): Promise<EditResult> {
    if (Buffer.byteLength(content) > TEXT_BYTES) throw new Error('編集可能なファイルサイズの上限を超えています')
    const doc = this.items.get(path)
    if (!doc) throw new Error('ファイルを先に開いてください')
    if (base !== doc.state.revision || this.frozen.values().some(prefix => under(prefix, path))) {
      if (content === doc.state.content) return { document: doc.state, accepted: true }
      const recoveryId = randomUUID()
      await this.writeDraft({ id: recoveryId, path, content, base: null, updatedAt: Date.now() })
      return { document: doc.state, accepted: false, recoveryId }
    }
    if (content !== doc.state.content) {
      const dirty = content !== doc.disk?.content || !!doc.state.external
      const revision = doc.state.revision + 1
      this.change(doc, { content, revision, dirty, status: doc.state.external ? 'conflict' : dirty ? 'editing' : 'saved',
        savedRevision: dirty ? doc.state.savedRevision : revision, message: undefined })
      this.debounce(doc)
    }
    return { document: doc.state, accepted: true }
  }

  private async diskChanged(doc: Document, force = false) {
    let next: Disk | null = null
    let unavailable = false
    try {
      const stamp = await this.fs.call('stamp', doc.state.path)
      if (!force && stamp === doc.disk?.stamp) return
      next = await this.fs.call('textRead', doc.state.path)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      unavailable = code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP' || code === 'EPERM'
      if (!unavailable) {
        if (doc.state.dirty) this.change(doc, { status: 'error', message: (error as Error).message })
        return
      }
    }
    if (next && next.content === doc.disk?.content) {
      doc.disk = next
      if (doc.state.external) {
        this.change(doc, { status: doc.state.dirty ? 'editing' : 'saved', external: undefined, message: undefined })
        if (doc.state.dirty) this.debounce(doc)
      }
      return
    }
    if (doc.state.dirty || !next) {
      const external = unavailable ? 'missing' : 'changed'
      if (doc.state.external !== external) {
        this.change(doc, { status: doc.state.dirty ? 'conflict' : 'external', external })
      }
      return
    }
    doc.disk = next
    const revision = doc.state.revision + 1
    this.change(doc, { content: next.content, status: 'external', revision, savedRevision: revision,
      external: undefined, message: undefined })
  }

  async poll() {
    if (this.polling) return
    this.polling = true
    try {
      await Promise.allSettled([...this.items.values()].filter(doc =>
        !this.frozen.values().some(prefix => under(prefix, doc.state.path)))
        .map(doc => this.queue(doc, () => this.diskChanged(doc))))
    } finally { this.polling = false }
  }

  save(path: string): Promise<boolean> {
    const doc = this.items.get(path)
    if (!doc) return Promise.resolve(true)
    clearTimeout(doc.saveTimer)
    return this.queue(doc, async () => {
      if (!doc.state.dirty) return true
      if (doc.state.external || !doc.disk) {
        await this.refreshDraft(doc).catch(() => this.report('復旧データの保存に失敗しました'))
        return false
      }
      const { content, revision } = doc.state
      this.change(doc, { status: 'saving', message: undefined })
      try {
        const result = await this.fs.call('writeText', doc.state.path, content, doc.disk.content)
        if (result.status !== 'written') {
          await this.diskChanged(doc, true)
          this.change(doc, { status: 'conflict', external: doc.state.external ?? 'changed',
            message: result.retained ? translate(this.settings().language, '競合した版を保持しました {0}', result.retained) : undefined })
          await this.refreshDraft(doc)
          return false
        }
        // The stamp is read along with bytes. A writer may have already
        // changed the new file, so never associate its stamp with our bytes.
        let disk: Disk | null = null
        try { disk = await this.fs.call('textRead', doc.state.path) } catch { /* Recheck below. */ }
        const dirty = doc.state.revision !== revision && doc.state.content !== content
        doc.disk = { content, stamp: disk?.content === content ? disk.stamp : '' }
        this.change(doc, { savedRevision: dirty ? revision : doc.state.revision,
          dirty, status: dirty ? 'editing' : 'saved', recovery: undefined })
        await this.refreshDraft(doc).catch(() => this.report('復旧データの保存に失敗しました'))
        if (disk?.content !== content) await this.diskChanged(doc, true)
        return !doc.state.external
      } catch (error) {
        this.change(doc, { status: 'error', message: (error as Error).message })
        await this.refreshDraft(doc).catch(() => this.report('復旧データの保存に失敗しました'))
        this.report('保存に失敗しました ' + basename(doc.state.path))
        return false
      }
    })
  }

  async reload(path: string) {
    const doc = this.items.get(path)
    if (!doc) throw new Error('開いているメモがありません')
    return this.queue(doc, async () => {
      const disk = await this.fs.call('textRead', path)
      clearTimeout(doc.saveTimer)
      doc.disk = disk
      const revision = doc.state.revision + 1
      const state = this.change(doc, { content: disk.content, revision, savedRevision: revision,
        status: 'saved', dirty: false, message: undefined, external: undefined, recovery: undefined })
      await this.refreshDraft(doc)
      return state
    })
  }
  async keepDraft(id: string) {
    const draft = this.drafts.get(id)
    if (!draft) throw new Error('復旧データが見つかりません')
    await this.open(draft.path)
    const doc = this.items.get(draft.path)!
    return this.queue(doc, async () => {
      if (doc.state.dirty && id !== doc.draftId) {
        await this.refreshDraft(doc)
        // The previous dirty version stays available as a separate draft.
        doc.draftId = undefined
      }
      doc.draftId = draft.id
      const external = doc.disk?.content !== draft.base ? doc.state.external ?? 'changed' : undefined
      const state = this.change(doc, { content: draft.content, status: external ? 'conflict' : 'editing',
        revision: doc.state.revision + 1, dirty: true, external, recovery: true })
      this.debounce(doc)
      return state
    })
  }
  discardDraft(id: string) { return this.eraseDraft(id) }

  async saveAll(paths = this.all()) {
    const results = await Promise.all(paths.map(path => this.save(path)))
    return results.every(Boolean)
  }
  async persistDrafts() {
    await Promise.allSettled([...this.items.values()].map(doc => this.refreshDraft(doc)))
  }

  async movePath<T>(from: string, operation: () => Promise<{ to: string | null; result: T }>) {
    if (this.frozen.values().some(prefix => under(prefix, from) || under(from, prefix))) {
      throw new Error('同じ場所を操作しています')
    }
    this.frozen.add(from)
    try {
      const paths = this.all().filter(path => under(from, path))
      if (!await this.saveAll(paths)) throw new Error('未解決の編集中ファイルがあります')
      const { to, result } = await operation()
      for (const path of paths) {
        const doc = this.items.get(path)!
        this.items.delete(path)
        if (!to) continue
        const next = replacePrefix(path, from, to)
        this.items.set(next, doc)
        doc.state = { ...doc.state, path: next }
      }
      return result
    } finally { this.frozen.delete(from) }
  }
}
