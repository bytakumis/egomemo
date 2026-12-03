import { app, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, protocol, session, shell,
  type IpcMainInvokeEvent, type OpenDialogOptions } from 'electron'
import { watch, type FSWatcher } from 'node:fs'
import { mkdir as makeDirectory, realpath } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { input, nativeInput, type BatchResult, type Method, type NativeMethod, type NativeParams, type Output, type Params } from '../shared/ipc'
import { defaultSettings, fileType, isText, pathString, replacePrefix, settingsSchema, under,
  type FileDescriptor, type Marker, type Settings, type TrashItem } from '../shared/model'
import { type Message, translate, translateKnown } from '../shared/localization'
import { welcomes } from '../shared/welcome'
import { absolute, externalLink, filename, localReference, protectedUnder } from './guard'
import { reportPolicy } from './report-html'
import { FsWorker } from './fs-client'
import { importSelected } from './imports'
import { StateFiles } from './state'
import { Documents } from './documents'
import { Terminals } from './terminals'
import { APP_URL, Windows, type WindowContext } from './windows'

const appScheme = 'egomemo'
protocol.registerSchemesAsPrivileged([
  { scheme: appScheme, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  { scheme: 'egomemo-report', privileges: { standard: true, secure: true } },
])
app.setName('egomemo')

const securityPolicy = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:", "font-src 'self' data: blob:", "worker-src 'self' blob:",
  "connect-src 'self' blob:", "object-src 'none'", "frame-src egomemo-report:", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ')
const profile = z.object({ lastExport: pathString.nullable() }).passthrough()
const markerSchema = z.array(z.strictObject({ path: pathString, favorite: z.boolean(), pinned: z.boolean() })).max(5000)
const trashSchema = z.array(z.strictObject({ id: z.uuid(), original: pathString, directory: z.boolean(), time: z.number(), volume: z.boolean() }))

type Handler<K extends Method> = (context: WindowContext, args: Params<K>) => Output[K] | Promise<Output[K]>
const existsCode = (error: unknown) => (error as NodeJS.ErrnoException).code
const publicMessage = (error: unknown) => error instanceof Error ? error.message : '操作に失敗しました'

async function start() {
  const data = app.getPath('userData')
  await makeDirectory(data, { recursive: true, mode: 0o700 })
  const files = new StateFiles(await realpath(data))
  const fs = new FsWorker()
  const managedRoot = join(files.directory, 'notes')
  // ensureDir opens the existing directory with O_NOFOLLOW. Never resolve a
  // symlink here into a different storage root.
  await fs.call('ensureDir', managedRoot)
  const profileParsed = profile.safeParse(await files.load('folders.json', {}))
  const savedProfile = profileParsed.success ? profileParsed.data : { lastExport: null }
  const savedSettings = settingsSchema.strip().safeParse(await files.load('settings.json', defaultSettings))
  let settings: Settings = savedSettings.success ? savedSettings.data : defaultSettings
  const local = (key: Message, ...values: (string | number)[]) => translate(settings.language, key, ...values)
  const localError = (error: unknown) => translateKnown(settings.language, publicMessage(error))
  const savedMarkers = markerSchema.safeParse(await files.load('favorites.json', []))
  let markers: Marker[] = savedMarkers.success ? savedMarkers.data : []
  const savedRecent = z.array(pathString).max(100).safeParse(await files.load('recent-files.json', []))
  let recent = savedRecent.success ? savedRecent.data : []
  await files.ensure('trash')
  const savedTrash = trashSchema.safeParse(await files.load('trash/index.json', []))
  let trashed = savedTrash.success ? savedTrash.data : []
  const reports = new Map<string, { owner: number; html: string }>()
  const watchers = new Map<string, FSWatcher>()
  const searches = new Map<string, FsWorker>()
  const outsideProfile = (path: string) => !protectedUnder(files.directory, path)
  const noteName = () => settings.noteName.replace(/\.md$/i, '') + '.md'
  let trashQueue = Promise.resolve<unknown>(undefined)
  const serializeTrash = <T>(operation: () => Promise<T>) => {
    const result = trashQueue.catch(() => undefined).then(operation)
    trashQueue = result
    return result
  }

  const documents = new Documents(fs, files, () => settings,
    doc => windows.broadcast('document', doc, context => windows.allowed(context, doc.path, false)),
    message => windows.broadcast('message', translateKnown(settings.language, message)))
  const terminals = new Terminals((owner, chunk) => {
    const context = windows.senderOwner(owner)
    if (context) windows.post(context, 'terminalData', chunk)
  }, (owner, id) => {
    const context = windows.senderOwner(owner)
    if (context) windows.post(context, 'terminalExit', id)
  })
  async function startNote() {
    const marker = 'welcome-guide-seen.json'
    if (await files.load(marker, false) !== true) {
      const session = await files.load<unknown>('session.json', null)
      const hasSession = !Array.isArray(session) ? session !== null : session.length > 0
      const fresh = !hasSession && !trashed.length && !documents.recovery().length
        && (await fs.call('list', managedRoot)).length === 0
      if (fresh) {
        const [title, content] = welcomes[settings.language]
        const path = await fs.call('createNote', join(managedRoot, filename(title)), content)
        await files.write(marker, true)
        return path
      }
      await files.write(marker, true)
    }
    return fs.call('createNote', join(managedRoot, filename(noteName())))
  }
  const windows = new Windows({
    settings: () => settings, managedRoot, startNote, markers: () => markers, recent: () => recent,
    documents, terminals, files,
    watchRoot(context) {
      watchers.get(context.id)?.close()
      watchers.delete(context.id)
      try {
        const watcher = watch(context.scope.root, { recursive: process.platform === 'darwin' }, (_event, name) => {
          if (name && (name.includes('.egomemo-stage-') || name.startsWith('.egomemo-trash'))) return
          scheduleFiles()
        })
        watcher.on('error', () => watcher.close())
        watchers.set(context.id, watcher)
      } catch { /* Missing workspaces remain available in the window for recovery. */ }
    },
    onClosed(context) {
      for (const [id, report] of reports) if (report.owner === context.contentsId) reports.delete(id)
      watchers.get(context.id)?.close()
      watchers.delete(context.id)
      searches.get(context.id)?.abort()
      searches.delete(context.id)
    },
  })
  await documents.load()
  const present = await Promise.all(trashed.map(async entry => {
    // Legacy trash metadata is retained without touching its old workspace.
    if (!under(managedRoot, entry.original)) return entry
    try { await fs.call('stamp', trashPayload(entry), entry.directory); return entry }
    catch (error) { return existsCode(error) === 'ENOENT' ? null : entry }
  }))
  trashed = present.filter(entry => entry !== null)

  const renderer = resolve(__dirname, '../renderer')
  protocol.registerSource(appScheme, { routes: [{
    match: { host: 'app' },
    source: { type: 'directory', root: renderer, headers: {
      'Content-Security-Policy': securityPolicy,
      'X-Content-Type-Options': 'nosniff',
    } },
  }] })
  function reportId(url: URL) {
    if (url.protocol === 'egomemo-report:' && url.hostname === 'preview' && !url.username && !url.password && !url.port && !url.search) {
      return url.pathname.slice(1)
    }
    return ''
  }
  protocol.handle('egomemo-report', request => {
    const report = reports.get(reportId(new URL(request.url)))
    if (!report || request.method !== 'GET') return new Response(null, { status: 404 })
    return new Response(report.html, { headers: {
      'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': reportPolicy,
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    } })
  })
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
  ses.setDevicePermissionHandler(() => false)
  ses.on('will-download', event => event.preventDefault())
  ses.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url)
    if (url.protocol === 'egomemo-report:') {
      const report = reports.get(reportId(url))
      callback({ cancel: details.resourceType !== 'subFrame' || !report || report.owner !== details.webContentsId })
      return
    }
    callback({ cancel: !(url.protocol === 'egomemo:' && url.hostname === 'app')
      && !['data:', 'blob:'].includes(url.protocol) })
  })

  function sender(event: IpcMainInvokeEvent) {
    const context = windows.sender(event.sender.id)
    if (!context || event.senderFrame !== event.sender.mainFrame || event.senderFrame?.url !== APP_URL) {
      throw new Error('許可されていない送信元です')
    }
    return context
  }
  function register<K extends Method>(key: K, handler: Handler<K>) {
    ipcMain.handle('egomemo:' + key, async (event, payload: unknown) => {
      try {
        const context = sender(event)
        const args = input[key].safeParse(payload)
        if (!args.success) throw new Error('操作の引数が無効です')
        return await handler(context, args.data as Params<K>)
      } catch (error) {
        const message = localError(error)
        if (error instanceof Error && error.message === message) throw error
        throw new Error(message, { cause: error })
      }
    })
  }
  function native<K extends NativeMethod>(key: K, handler: (context: WindowContext, args: NativeParams<K>) => void | Promise<void>) {
    ipcMain.handle('egomemo:native:' + key, async (event, payload: unknown) => {
      const context = sender(event)
      const args = nativeInput[key].safeParse(payload)
      // An OS drag can land on a window without transferring keyboard focus.
      // Drop channels are supplied only by preload's trusted native drag listener.
      const drop = key === 'dropFiles' || key === 'dropImages'
      if (!args.success || (!drop && !context.win.isFocused())) return
      try { await handler(context, args.data as NativeParams<K>) }
      catch (error) { windows.post(context, 'message', localError(error)) }
    })
  }
  function noteActivity(path: string) {
    if (recent[0] === path) return
    recent = [path, ...recent.filter(item => item !== path)].slice(0, 100)
    void files.write('recent-files.json', recent).catch(() => windows.broadcast('message', local('最近開いたファイルを保存できませんでした')))
    for (const context of windows.all()) windows.post(context, 'recent', windows.info(context).recent)
  }
  let changeTimer: ReturnType<typeof setTimeout> | undefined
  function refreshFiles() {
    clearTimeout(changeTimer)
    for (const context of windows.all()) context.index = undefined
    windows.broadcast('filesChanged', null)
  }
  function scheduleFiles() {
    clearTimeout(changeTimer)
    changeTimer = setTimeout(refreshFiles, 180)
  }
  function updateRoutes(from: string, to: string | null) {
    windows.route(from, to)
    if (to) {
      markers = markers.map(item => ({ ...item, path: replacePrefix(item.path, from, to) }))
      recent = recent.map(path => replacePrefix(path, from, to))
    } else recent = recent.filter(path => !under(from, path))
    void Promise.all([files.write('favorites.json', markers), files.write('recent-files.json', recent)]).catch(() =>
      windows.broadcast('message', local('ファイルの履歴を保存できませんでした')))
    for (const window of windows.all()) {
      windows.post(window, 'marker', windows.info(window).markers)
      windows.post(window, 'recent', windows.info(window).recent)
    }
    refreshFiles()
  }
  async function choose(context: WindowContext, options: OpenDialogOptions) {
    const result = await dialog.showOpenDialog(context.win, options)
    return result.canceled ? [] : result.filePaths
  }
  async function selectedDirectory(context: WindowContext, title: string) {
    const [path] = await choose(context, { title, properties: ['openDirectory', 'createDirectory'] })
    if (!path) return null
    const name = await fs.call('canonical', path, true)
    if (!outsideProfile(name)) throw new Error('アプリの管理フォルダは使用できません')
    return name
  }
  const accessItem = (context: WindowContext, item: FileDescriptor, modifying = false) => {
    const path = item.directory ? context.scope.dir(item.path) : context.scope.file(item.path)
    if (modifying && path === context.scope.root) throw new Error('The Notes library cannot be moved or deleted.')
    return path
  }
  async function importPaths(context: WindowContext, paths: string[], directory: string, kind: 'files' | 'folder' | 'drop') {
    const result = await importSelected(fs, context.scope, files.directory, paths, directory, kind)
    if (result.files.length) refreshFiles()
    return result
  }
  const exportBase = () => settings.exportDirectory ?? savedProfile.lastExport ?? app.getPath('documents')
  async function chooseExportFile(context: WindowContext, title: string, suggested: string) {
    const answer = await dialog.showSaveDialog(context.win, { title, defaultPath: join(exportBase(), suggested) })
    if (answer.canceled || !answer.filePath) return null
    const directory = await fs.call('canonical', dirname(answer.filePath), true)
    if (!outsideProfile(directory)) throw new Error('アプリの管理フォルダは使用できません')
    return { directory, name: filename(basename(answer.filePath)) }
  }
  async function confirm(context: WindowContext, message: string, detail: string, action: string) {
    const result = await dialog.showMessageBox(context.win, { type: 'warning', message, detail,
      buttons: [local('キャンセル'), action], defaultId: 0, cancelId: 0, noLink: true })
    return result.response === 1
  }
  async function saveDraftAs(context: WindowContext, original: string, content: string) {
    const target = await chooseExportFile(context, local('編集中の内容を別ファイルに保存'),
      basename(original, extname(original)) + ' copy' + extname(original))
    if (!target) return null
    const path = await fs.call('writeBinary', join(target.directory, target.name), Uint8Array.from(Buffer.from(content)))
    context.scope.exportedFiles.add(path)
    return { path, exported: true }
  }
  function trashPayload(entry: z.infer<typeof trashSchema>[number]) {
    return entry.volume ? join(dirname(absolute(entry.original)), '.egomemo-trash', entry.id)
      : join(files.directory, 'trash', entry.id)
  }
  function currentTrash(context: WindowContext) {
    return trashed.filter(item => windows.allowed(context, item.original))
  }

  register('bootstrap', context => {
    context.loaded = true
    const pendingImport = context.pendingImport
    context.pendingImport = { files: [], errors: [] }
    return { ...windows.info(context), pendingImport }
  })
  register('workspace', (context, workspace) => windows.update(context, workspace))
  register('readyClose', (context, { id }) => windows.ack(context, id))
  register('windowChoices', context => windows.choices(context.id))
  register('newWindow', async (context, { file }) => {
    if (file) await fs.call('stamp', context.scope.file(file))
    windows.create({ picked: file ?? undefined })
  })
  register('moveTab', (context, { id, target }) => windows.moveTab(context, id, target))
  register('movePane', (context, { id }) => windows.movePane(context, id))
  register('closeWindow', context => { context.win.close() })
  register('importItems', async (context, { directory, kind }) => {
    context.scope.dir(directory)
    const picked = await choose(context, kind === 'folder'
      ? { title: 'Import Folder', properties: ['openDirectory', 'multiSelections'] }
      : { title: 'Import Files', properties: ['openFile', 'multiSelections'] })
    return importPaths(context, picked, directory, kind)
  })
  register('list', async (context, { path }) => (await fs.call('list', context.scope.dir(path)))
    .filter(entry => windows.allowed(context, entry.path)))
  register('files', async context => {
    const root = context.scope.root
    if (!context.index || context.index.expires < Date.now()) {
      const items = fs.call('scan', context.scope.dir(root))
      context.index = { expires: Date.now() + 2500, items }
    }
    return context.index.items
  })
  register('search', async (context, { directory, ...args }) => {
    const root = directory ?? context.scope.root
    context.scope.dir(root)
    searches.get(context.id)?.abort()
    const search = new FsWorker()
    searches.set(context.id, search)
    const timer = setTimeout(() => search.abort(new Error('検索時間の上限に達しました。条件を絞ってください')), 8000)
    try { return await search.call('search', { ...args, root }) }
    finally {
      clearTimeout(timer)
      if (searches.get(context.id) === search) searches.delete(context.id)
      search.abort()
    }
  })
  register('createNote', async (context, { directory, content }) => {
    const path = await fs.call('createNote', context.scope.child(directory, noteName()), content)
    refreshFiles()
    return path
  })
  register('createDir', async (context, { directory, name }) => {
    const path = context.scope.child(directory, name)
    await fs.call('mkdir', path)
    refreshFiles()
    return path
  })
  register('rename', (context, { name, ...item }) => {
    const from = accessItem(context, item, true)
    const to = join(dirname(from), filename(name))
    if (from === to) return from
    context.scope.file(to)
    return documents.movePath(from, async () => {
      await fs.call('move', from, to)
      updateRoutes(from, to)
      return { to, result: to }
    })
  })
  register('duplicate', async (context, { directoryTo, ...item }) => {
    const from = accessItem(context, item, true)
    const directory = directoryTo ?? dirname(from)
    if (item.directory && under(from, directory)) throw new Error('同じフォルダの中には複製できません')
    const target = context.scope.child(directory, basename(from))
    const to = await fs.call('duplicate', from, target, item.directory)
    refreshFiles()
    return to
  })
  register('move', (context, { directoryTo, ...item }) => {
    const from = accessItem(context, item, true)
    const to = context.scope.child(directoryTo, basename(from))
    if (from === to) return from
    if (item.directory && under(from, to)) throw new Error('フォルダを自身の中へ移動できません')
    return documents.movePath(from, async () => {
      await fs.call('move', from, to)
      updateRoutes(from, to)
      return { to, result: to }
    })
  })
  function discard(path: string, directory: boolean, useTrash: boolean) {
    return documents.movePath(path, async () => {
      await fs.call('stamp', path, directory)
      if (useTrash) {
        const entry = { id: randomUUID(), original: path, directory, time: Date.now(), volume: false }
        // Record the original name before changing the filesystem so that a
        // crash between the two operations cannot hide a trashed item.
        const next = [...trashed, entry]
        await files.write('trash/index.json', next)
        try {
          try { await fs.call('move', path, trashPayload(entry)) }
          catch (error) {
            if (existsCode(error) !== 'EXDEV') throw error
            entry.volume = true
            await fs.call('ensureDir', dirname(trashPayload(entry)))
            await files.write('trash/index.json', next)
            await fs.call('move', path, trashPayload(entry))
          }
        } catch (error) {
          await files.write('trash/index.json', trashed).catch(() => undefined)
          throw error
        }
        trashed = next
      } else await fs.call('removeTree', path, directory)
      updateRoutes(path, null)
      return { to: null, result: true }
    })
  }
  register('remove', (context, item) => serializeTrash(async () => {
    const path = accessItem(context, item, true)
    const useTrash = settings.useTrash
    if ((!useTrash || settings.confirmDelete) && !await confirm(context, useTrash ? local('ゴミ箱へ移動しますか？') : local('1 件を完全に削除しますか？'),
      basename(path), useTrash ? local('ゴミ箱へ移動') : local('完全に削除'))) return false
    return discard(path, item.directory, useTrash)
  }))
  register('moveToTrash', (context, { items }) => serializeTrash(async () => {
    const result: BatchResult = { completed: [], failed: [] }
    const selected: FileDescriptor[] = []
    for (const item of new Map(items.map(item => [item.path, item])).values()) {
      try { selected.push({ ...item, path: accessItem(context, item, true) }) }
      catch (error) { result.failed.push({ key: item.path, message: localError(error) }) }
    }
    const folders = new Set(selected.filter(item => item.directory).map(item => item.path))
    const covered = (path: string) => {
      for (let parent = dirname(path); parent !== managedRoot; parent = dirname(parent)) {
        if (folders.has(parent)) return true
      }
      return false
    }
    for (const item of selected) {
      if (covered(item.path)) continue
      try {
        await discard(item.path, item.directory, true)
        result.completed.push(item.path)
      } catch (error) { result.failed.push({ key: item.path, message: localError(error) }) }
    }
    return result
  }))
  register('trash', (context): TrashItem[] => currentTrash(context).map(({ id, original, directory, time }) => ({ id, original, directory, time })))
  async function restoreTrashed(entry: z.infer<typeof trashSchema>[number]) {
    await fs.call('move', trashPayload(entry), entry.original)
    const next = trashed.filter(item => item.id !== entry.id)
    try { await files.write('trash/index.json', next) }
    catch (error) { await fs.call('move', entry.original, trashPayload(entry)).catch(() => undefined); throw error }
    trashed = next
  }
  async function purgeTrashed(entry: z.infer<typeof trashSchema>[number]) {
    await fs.call('removeTree', trashPayload(entry), entry.directory)
    trashed = trashed.filter(item => item.id !== entry.id)
    await files.write('trash/index.json', trashed)
  }
  register('changeTrash', (context, { action, ids }) => serializeTrash(async () => {
    const result: BatchResult = { completed: [], failed: [] }
    const available = new Map(currentTrash(context).map(item => [item.id, item]))
    const entries = [...new Set(ids ?? available.keys())].flatMap(id => {
      const entry = available.get(id)
      if (!entry) result.failed.push({ key: id, message: local('ゴミ箱の項目が見つかりません') })
      return entry ? [entry] : []
    })
    if (!entries.length) return result
    if (action === 'purge') {
      if (!await confirm(context, local('{0} 件を完全に削除しますか？', entries.length), local('この操作は元に戻せません。'), local('完全に削除'))) {
        return { ...result, canceled: true }
      }
    } else {
      // Restore parent directories before any entries that belong inside them.
      entries.sort((a, b) => a.original.split('/').length - b.original.split('/').length)
    }
    for (const entry of entries) {
      try {
        if (action === 'restore') await restoreTrashed(entry)
        else await purgeTrashed(entry)
        result.completed.push(entry.id)
      } catch (error) {
        const message = action === 'restore' && existsCode(error) === 'EEXIST' ? local('復元先に同名の項目があります。')
          : action === 'restore' && existsCode(error) === 'ENOENT' ? local('元のフォルダまたはゴミ箱の項目が見つかりません。') : localError(error)
        result.failed.push({ key: entry.id, message })
      }
    }
    if (action === 'restore' && result.completed.length) refreshFiles()
    return result
  }))
  register('marker', async (context, { path, kind }) => {
    if (!windows.allowed(context, path)) throw new Error('アクセスできないファイルです')
    if (markers.length >= 5000 && !markers.some(item => item.path === path)) throw new Error('登録できる項目数の上限です')
    const current = markers.find(item => item.path === path) ?? { path, favorite: false, pinned: false }
    const next = { ...current, [kind]: !current[kind] }
    markers = [...markers.filter(item => item.path !== path), next].filter(item => item.favorite || item.pinned)
    await files.write('favorites.json', markers)
    for (const window of windows.all()) windows.post(window, 'marker', windows.info(window).markers)
    return windows.info(context).markers
  })
  register('openDoc', async (context, { path }) => {
    context.scope.file(path)
    if (!isText(path)) throw new Error('テキスト形式のファイルを選択してください')
    const state = await documents.open(path)
    noteActivity(path)
    return state
  })
  register('edit', (context, { path, base, content }) => documents.edit(context.scope.file(path), base, content))
  register('save', (context, { paths }) => documents.saveAll(paths.map(path => context.scope.file(path))))
  register('resolve', async (context, { path, choice }) => {
    context.scope.file(path)
    if (choice === 'reload') return { path, document: await documents.reload(path) }
    const state = documents.find(path)
    if (!state) throw new Error('開いているファイルがありません')
    if (choice === 'keep') {
      await documents.persistDrafts()
      return { path, document: state }
    }
    return saveDraftAs(context, path, state.content)
  })
  // Legacy drafts contain their own text. Their old paths are metadata,
  // never a grant to reopen or write the original file.
  register('drafts', () => documents.recovery())
  register('resolveDraft', async (context, { id, choice }) => {
    const draft = documents.draft(id)
    if (!draft) throw new Error('復旧データが見つかりません')
    if (choice === 'reload') { await documents.discardDraft(id); return null }
    if (choice === 'keep') {
      if (windows.allowed(context, draft.path, false)) return { path: draft.path, document: await documents.keepDraft(id) }
      const path = await fs.call('writeBinary', context.scope.child(managedRoot, basename(draft.path)),
        Uint8Array.from(Buffer.from(draft.content)))
      await documents.discardDraft(id)
      refreshFiles()
      return { path }
    }
    const result = await saveDraftAs(context, draft.path, draft.content)
    if (result) await documents.discardDraft(id)
    return result
  })
  register('report', async (context, { path }) => {
    context.scope.file(path)
    if (fileType(path) !== 'html') throw new Error('HTMLファイルを選択してください')
    const html = await fs.call('report', path)
    const owned = [...reports].filter(([, report]) => report.owner === context.contentsId)
    for (const [id] of owned.slice(0, Math.max(0, owned.length - 9))) reports.delete(id)
    const id = randomUUID()
    reports.set(id, { owner: context.contentsId, html })
    noteActivity(path)
    return { id, url: 'egomemo-report://preview/' + id }
  })
  register('closeReport', (context, { id }) => {
    if (reports.get(id)?.owner === context.contentsId) reports.delete(id)
  })
  register('media', async (context, { path }) => {
    const value = await fs.call('media', context.scope.file(path))
    noteActivity(path)
    return value
  })
  register('asset', async (context, { path, href }) => {
    context.scope.file(path)
    const reference = localReference(path, href)
    if (!reference || !['image', 'svg'].includes(fileType(reference)) || !context.scope.isAllowed(reference, 'file', true)) return null
    try { return await fs.call('media', reference) } catch { return null }
  })
  register('localLink', async (context, { path, href }) => {
    context.scope.file(path)
    const link = localReference(path, href)
    if (!link) return null
    try {
      if (context.scope.isAllowed(link, 'file')) { await fs.call('stamp', link); return { path: link, directory: false } }
    } catch { /* It may be a directory. */ }
    try {
      if (context.scope.isAllowed(link, 'directory')) { await fs.call('stamp', link, true); return { path: link, directory: true } }
    } catch { /* Unavailable link. */ }
    return null
  })
  function assetRoot(context: WindowContext, path: string) {
    context.scope.file(path)
    if (fileType(path) !== 'markdown') throw new Error('Select a Markdown note to attach an image.')
    return context.scope.root
  }
  register('addImage', async (context, { path }) => {
    const root = assetRoot(context, path)
    const [source] = await choose(context, { title: local('メモに添付する画像を選択'), properties: ['openFile'],
      filters: [{ name: local('画像'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'] }] })
    if (!source) return null
    const actual = await fs.call('canonical', source, false)
    if (!outsideProfile(actual)) throw new Error('この画像は使用できません')
    return fs.call('asset', path, root, null, actual)
  })
  register('chooseExport', async (context, { clear }) => {
    const path = clear ? null : await selectedDirectory(context, local('Markdownの書き出し先を選択'))
    if (!path && !clear) return null
    settings = { ...settings, exportDirectory: path }
    if (clear) { savedProfile.lastExport = null; await files.write('folders.json', savedProfile) }
    await files.write('settings.json', settings)
    windows.broadcast('settings', settings)
    return settings
  })
  register('exportNotes', async (context, { paths, folder, saveAs }) => {
    for (const path of paths) context.scope.file(path)
    if (folder) context.scope.dir(folder)
    const preserveFrom = folder ?? (paths.length > 1 ? context.scope.root : null)
    const notes = folder
      ? (await fs.call('scan', folder)).filter(entry => !entry.directory).map(entry => entry.path)
      : paths
    const candidates = [...new Set(notes)].filter(path => fileType(path) === 'markdown' && windows.allowed(context, path, false))
    if (!candidates.length) throw new Error('書き出すMarkdownファイルがありません')
    if (candidates.length > 5000) throw new Error('一度に書き出せるメモは5,000件までです')
    let directory = settings.exportDirectory ?? savedProfile.lastExport
    let explicitName: string | null = null
    if (saveAs && candidates.length === 1) {
      const target = await chooseExportFile(context, local('Markdownを別名で書き出す'), basename(candidates[0], extname(candidates[0])) + '.md')
      if (!target) return null
      directory = target.directory
      explicitName = /\.md$/i.test(target.name) ? target.name : target.name + '.md'
    } else if (!directory || saveAs) directory = await selectedDirectory(context, local('Markdownの書き出し先を選択'))
    if (!directory) return null
    if (!outsideProfile(directory)) throw new Error('アプリの管理フォルダは使用できません')
    const snapshots = []
    for (const path of candidates) {
      const state = documents.find(path)
      snapshots.push({ path, content: state?.content ?? (await fs.call('textRead', path)).content })
    }
    const result = await fs.call('exportNotes', { notes: snapshots, root: context.scope.root, profileDirectory: files.directory, directory,
      preserveFrom: preserveFrom && candidates.every(path => under(preserveFrom, path)) ? preserveFrom : null,
      explicitName, nameRule: settings.exportName, collision: settings.exportCollision, images: settings.exportImages,
    })
    savedProfile.lastExport = directory
    await files.write('folders.json', savedProfile)
    if (settings.revealExport && result.path) shell.showItemInFolder(result.path)
    if (result.path) context.scope.exportedFiles.add(result.path)
    return result
  })
  register('exportCopy', async (context, { path }) => {
    const source = context.scope.file(path)
    const target = await chooseExportFile(context, 'Export a copy', basename(source))
    if (!target) return null
    const destination = join(target.directory, target.name)
    const document = documents.find(source)
    const written = document?.dirty
      ? await fs.call('writeBinary', destination, Uint8Array.from(Buffer.from(document.content)))
      : await fs.call('duplicate', source, destination, false)
    context.scope.exportedFiles.add(written)
    if (settings.revealExport) shell.showItemInFolder(written)
    return written
  })
  register('exportDiagram', async (context, { name, format, data }) => {
    if (!data.byteLength || data.byteLength > 24 * 1024 * 1024) throw new Error('書き出す図が大きすぎます')
    const andExtension = filename(name.replace(/\.(svg|png)$/i, '') + '.' + format)
    const answer = await dialog.showSaveDialog(context.win, { title: local('図を書き出す'), defaultPath: andExtension })
    if (answer.canceled || !answer.filePath) return null
    const directory = await fs.call('canonical', dirname(answer.filePath), true)
    if (!outsideProfile(directory)) throw new Error('アプリの管理フォルダは使用できません')
    const stem = filename(basename(answer.filePath).replace(/\.(svg|png)$/i, ''))
    const path = await fs.call('writeBinary', join(directory, stem + '.' + format), data)
    if (settings.revealExport) shell.showItemInFolder(path)
    return path
  })
  register('settings', async (_context, next) => {
    if (next.exportDirectory !== settings.exportDirectory) throw new Error('書き出し先はネイティブダイアログで選択してください')
    await files.write('settings.json', next)
    const languageChanged = settings.language !== next.language
    settings = next
    if (languageChanged) refreshApplicationMenu()
    windows.broadcast('settings', settings)
    return settings
  })
  register('copy', (_context, { text }) => clipboard.writeText(text))
  register('copyImage', async (context, { path }) => {
    const { data, mime } = await fs.call('media', context.scope.file(path))
    if (!mime.startsWith('image/')) throw new Error('画像を選択してください')
    const image = nativeImage.createFromBuffer(Buffer.from(data))
    if (image.isEmpty()) throw new Error('画像をクリップボードに変換できません')
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([Uint8Array.from(image.toPNG())], { type: 'image/png' }) })])
  })
  register('copyPng', async (_context, { data }) => {
    if (!data.byteLength || data.byteLength > 24 * 1024 * 1024) throw new Error('画像が大きすぎます')
    const image = nativeImage.createFromBuffer(Buffer.from(data))
    if (image.isEmpty()) throw new Error('画像を変換できません')
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([Uint8Array.from(image.toPNG())], { type: 'image/png' }) })])
  })
  register('showFile', async (context, { path }) => {
    if (!windows.allowed(context, path) && !context.scope.exportedFiles.has(path)) throw new Error('This file is unavailable.')
    try { await fs.call('stamp', path) } catch { await fs.call('stamp', path, true) }
    shell.showItemInFolder(path)
  })
  register('openDefault', async (context, { path }) => {
    context.scope.file(path)
    await fs.call('stamp', path)
    if (!await confirm(context, local('標準のアプリで開きますか？'), basename(path), local('開く'))) return
    const error = await shell.openPath(path)
    if (error) throw new Error(error)
  })
  register('external', async (context, { url }) => {
    const safe = externalLink(url)
    if (await confirm(context, local('外部ブラウザでリンクを開きますか？'), safe, local('開く'))) await shell.openExternal(safe)
  })
  register('chooseTerminal', async context => {
    const path = await selectedDirectory(context, local('ターミナルの作業ディレクトリを選択'))
    if (path) context.scope.terminalDirectories.add(path)
    return path
  })
  register('terminalStart', async (context, args) => {
    if (args.cwd) await fs.call('stamp', context.scope.terminal(args.cwd), true)
    return terminals.start(context.id, args)
  })
  register('terminalResize', (context, args) => terminals.resize(context.id, args))
  register('terminalClose', async (context, { id }) => {
    if (terminals.owned(context.id, id)?.pty && !await confirm(context, local('ターミナルを終了しますか？'),
      local('このセッションのシェルと実行中の処理を終了します。'), local('終了'))) return false
    terminals.close(context.id, id)
    return true
  })

  native('dropFiles', async (context, { paths, paneId }) => {
    const result = await importPaths(context, paths, managedRoot, 'drop')
    windows.post(context, 'dropped', { ...result, paneId })
  })
  native('dropImages', async (context, { path, paths }) => {
    const root = assetRoot(context, path)
    const hrefs = []
    for (const source of paths) {
      const actual = await fs.call('canonical', source, false)
      if (outsideProfile(actual)) hrefs.push(await fs.call('asset', path, root, null, actual))
    }
    windows.post(context, 'images', { path, hrefs })
  })
  native('pasteImage', async (context, { path }) => {
    const root = assetRoot(context, path)
    const items = await clipboard.read()
    const item = items.find(item => item.types.includes('image/png'))
    if (item) {
      const image = await item.getType('image/png')
      if (image.size > 24 * 1024 * 1024) throw new Error('画像が大きすぎます')
      const href = await fs.call('asset', path, root, new Uint8Array(await image.arrayBuffer()), null)
      windows.post(context, 'images', { path, hrefs: [href] })
    }
  })
  native('terminalInput', (context, { id, data }) => terminals.write(context.id, id, data))

  function refreshApplicationMenu() {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      ...(process.platform === 'darwin' ? [{ label: 'egomemo', submenu: [{ role: 'about' as const, label: local('egomemoについて') },
        { type: 'separator' as const }, { role: 'quit' as const, label: local('egomemoを終了') }] }] : []),
      { label: local('編集'), submenu: [{ role: 'undo', label: local('取り消す') }, { role: 'redo', label: local('やり直す') },
        { type: 'separator' }, { role: 'cut', label: local('切り取り') }, { role: 'copy', label: local('コピー') },
        { role: 'paste', label: local('貼り付け') }, { role: 'selectAll', label: local('すべて選択') }] },
      { label: local('ウィンドウ'), submenu: [{ role: 'minimize', label: local('しまう') }, { role: 'togglefullscreen', label: local('フルスクリーン') }] },
    ]))
  }
  refreshApplicationMenu()
  await windows.restore()
  const timer = setInterval(() => { void documents.poll() }, 850)
  timer.unref()
  let waiting = false
  app.on('before-quit', event => {
    if (windows.quitting) return
    event.preventDefault()
    if (waiting) return
    waiting = true
    void windows.prepareQuit().then(ready => {
      waiting = false
      if (ready) {
        clearInterval(timer)
        fs.abort()
        app.quit()
      }
    }).catch(() => { waiting = false; windows.broadcast('message', local('セッションを保存できなかったため終了を取り消しました')) })
  })
  app.on('activate', () => windows.activate())
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
  return async (path: string) => {
    windows.activate()
    const context = windows.current()!
    try {
      const result = await importPaths(context, [path], managedRoot, 'files')
      if (context.loaded) windows.post(context, 'dropped', { ...result, paneId: null })
      else {
        context.pendingImport.files.push(...result.files)
        context.pendingImport.errors.push(...result.errors)
      }
    } catch (error) { windows.post(context, 'message', localError(error)) }
  }
}

const pendingFiles: string[] = []
let openNative: ((path: string) => Promise<void>) | undefined
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('open-file', (event, path) => {
    event.preventDefault()
    if (openNative) void openNative(path)
    else pendingFiles.push(path)
  })
  app.on('second-instance', (_event, args) => {
    for (const path of args.filter(value => value.startsWith('/') && extname(value))) {
      if (openNative) void openNative(path)
      else pendingFiles.push(path)
    }
  })
  void app.whenReady().then(start).then(open => {
    openNative = open
    for (const path of pendingFiles.splice(0)) void open(path)
  }).catch(error => { dialog.showErrorBox('egomemoを起動できませんでした', publicMessage(error)); app.exit(1) })
}
