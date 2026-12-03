import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, writeFile, link } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { FsWorker } from '../../src/main/fs-client'
import { Documents } from '../../src/main/documents'
import { importSelected } from '../../src/main/imports'
import { Scope } from '../../src/main/guard'
import { StateFiles } from '../../src/main/state'
import { defaultSettings, type DocumentState } from '../../src/shared/model'

let directory: string, root: string, profile: string, fs: FsWorker
beforeEach(async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'egomemo-unit-')))
  root = join(directory, 'メモ')
  profile = join(directory, 'profile')
  await Promise.all([mkdir(root), mkdir(profile)])
  fs = new FsWorker(resolve('dist/main/fs-worker.cjs'))
})
afterEach(async () => {
  await fs.worker.terminate()
  await rm(directory, { recursive: true, force: true })
})
describe('real filesystem paths', () => {
  it('creates numbered files atomically and refuses symlinks and hard links', async () => {
    const path = join(root, '無題.md')
    const results = await Promise.all([fs.call('createNote', path), fs.call('createNote', path), fs.call('createNote', path)])
    expect(results).toEqual([path, join(root, '無題 2.md'), join(root, '無題 3.md')])
    const outside = join(directory, 'outside.md')
    await writeFile(outside, '外側')
    await symlink(outside, join(root, 'link.md'))
    await symlink(directory, join(root, 'ancestor'))
    await link(outside, join(root, 'hard.md'))
    await expect(fs.call('textRead', join(root, 'link.md'))).rejects.toThrow()
    await expect(fs.call('textRead', join(root, 'ancestor/outside.md'))).rejects.toThrow()
    await expect(fs.call('textRead', join(root, 'hard.md'))).rejects.toThrow()
    await expect(fs.call('createNote', join(root, 'ancestor/new.md'))).rejects.toThrow()
    expect(await readFile(outside, 'utf8')).toBe('外側')
  })
  it('imports independent copies without granting access to the source or profile', async () => {
    const managed = join(profile, 'notes')
    const scope = new Scope(managed)
    await mkdir(managed)
    await mkdir(join(root, 'subfolder'))
    const first = join(root, 'A.md')
    const second = join(root, 'subfolder', 'A.md')
    const source = Buffer.from('# First\r\n')
    await writeFile(first, source)
    await writeFile(second, '# Second\n')
    await symlink(first, join(root, 'subfolder', 'linked.md'))
    await symlink(join(root, 'subfolder'), join(root, 'directory-link'))
    const result = await importSelected(fs, scope, profile, [first, second], managed, 'files')
    expect(result.errors).toEqual([])
    expect(result.files.map(item => item.path)).toEqual([join(managed, 'A.md'), join(managed, 'A 2.md')])
    expect(await readFile(result.files[0].path)).toEqual(source)
    await fs.call('writeText', result.files[0].path, '# Copy only', source.toString())
    expect(await readFile(first)).toEqual(source)
    expect(await readFile(second, 'utf8')).toBe('# Second\n')
    const folder = await importSelected(fs, scope, profile, [join(root, 'subfolder'), join(root, 'directory-link'), directory], managed, 'folder')
    expect(folder.files).toEqual([{ path: join(managed, 'subfolder'), directory: true }])
    expect(folder.errors).toHaveLength(2)
    expect(await readdir(join(managed, 'subfolder'))).toEqual(['A.md'])
  })
  it('exports normalized relative image paths without rewriting unrelated source bytes', async () => {
    const path = join(root, '議事録.md')
    const target = join(directory, 'exports')
    await mkdir(target)
    await writeFile(join(root, '画像.png'), Buffer.from([1, 2, 3]))
    const content = '# 原文\r\n\r\n![写真][pic]\r\n\r\n[pic]: 画像.png "タイトル"\r\n\r\n$\\mu$\r\n'
    await writeFile(path, content)
    const request = { notes: [{ path, content }], root, profileDirectory: profile, directory: target, preserveFrom: null,
      explicitName: null, nameRule: 'original' as const, collision: 'number' as const, images: true }
    const result = await fs.call('exportNotes', request)
    const next = await fs.call('exportNotes', request)
    expect(result.path).toBe(join(target, '議事録.md'))
    expect(next.path).toBe(join(target, '議事録 2.md'))
    const exported = await readFile(result.path!, 'utf8')
    const href = /\[pic\]: (\S+)/.exec(exported)![1]
    expect(await readFile(join(target, decodeURIComponent(href)))).toEqual(Buffer.from([1, 2, 3]))
    expect(exported).toBe(content.replace('[pic]: 画像.png', '[pic]: ' + href))
    expect(await readFile(path, 'utf8')).toBe(content)
    await expect(fs.call('exportNotes', { ...request, directory, preserveFrom: root,
      notes: [{ path: join(root, 'profile', 'notes', 'would-not-export.md'), content }] })).rejects.toThrow()
    await expect(readdir(profile)).resolves.toEqual([])
  })
  it('searches Unicode filenames and text with path and extension filters', async () => {
    await writeFile(join(root, '資料.md'), '行1\n日本語を書きます\n')
    await writeFile(join(root, '日本語.txt'), '別形式')
    const result = await fs.call('search', { root, query: '日本語', exact: false, regex: false,
      sensitive: false, extension: 'md' })
    expect(result).toEqual([{ path: join(root, '資料.md'), line: 2, text: '日本語を書きます', from: 0, to: 3 }])
    await expect(fs.call('search', { root, query: '[', exact: false, regex: true,
      sensitive: false, extension: '' })).rejects.toThrow()
  })
})
describe('shared revisions and recovery', () => {
  it('serializes saves, rejects stale revisions and protects changed external bytes', async () => {
    const published: DocumentState[] = []
    const assert = () => ({ ...defaultSettings, autosave: false })
    const state = new StateFiles(profile)
    const doc = new Documents(fs, state, assert, value => published.push(value), () => {})
    await doc.load()
    const path = join(root, '企画.md')
    await writeFile(path, '初稿')
    const start = await doc.open(path)
    expect((await doc.edit(path, start.revision, '版1')).accepted).toBe(true)
    const first = doc.save(path)
    expect((await doc.edit(path, 1, '版2')).accepted).toBe(true)
    await first
    expect(await doc.save(path)).toBe(true)
    expect(await readFile(path, 'utf8')).toBe('版2')
    const stale = await doc.edit(path, 0, '別ウィンドウからの古い編集')
    expect(stale.accepted).toBe(false)
    expect(stale.recoveryId).toBeTruthy()
    await doc.edit(path, doc.find(path)!.revision, 'アプリ内の続き')
    await writeFile(path, '外部の最新版')
    expect(await doc.save(path)).toBe(false)
    expect(doc.find(path)).toMatchObject({ status: 'conflict', content: 'アプリ内の続き', dirty: true })
    expect(await readFile(path, 'utf8')).toBe('外部の最新版')
    await doc.persistDrafts()
    await state.idle()
    expect((await readdir(join(profile, 'recovery'))).length).toBe(2)
    const after = new Documents(fs, state, assert, () => {}, () => {})
    await after.load()
    expect(after.recovery()).toHaveLength(2)
    expect((await doc.reload(path)).content).toBe('外部の最新版')
    expect(published.map(item => item.revision)).toEqual([...published.map(item => item.revision)].sort((a, b) => a - b))
  })
})
