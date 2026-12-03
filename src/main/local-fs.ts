import { closeSync, fstatSync, readSync, realpathSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { basename, dirname, extname, join } from 'node:path'
import { MEDIA_BYTES, TEXT_BYTES, type Entry } from '../shared/model'
import { absolute } from './guard'

const native: {
  open(path: string, directory: boolean): number
  list(path: string, purge: boolean): Array<{ name: string; directory: boolean }>
  mkdir(path: string): void
  remove(path: string): void
  move(from: string, to: string): void
  store(path: string, temp: string, data: Buffer, previous: Buffer | null): 'written' | 'conflict' | 'retained'
  // eslint-disable-next-line @typescript-eslint/no-require-imports
} = require('./local-fs.node')

export const errorCode = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code
export const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
const stampFor = (s: ReturnType<typeof stat>) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':')
const stat = (fd: number) => fstatSync(fd, { bigint: true })

export function stamp(path: string, directory = false): string {
  const fd = native.open(absolute(path), directory)
  try { return stampFor(stat(fd)) } finally { closeSync(fd) }
}
export function canonical(path: string, directory: boolean, followDirectoryLink = true) {
  // Native picker paths may start with OS aliases such as /var. Resolve their
  // parents once at the grant boundary; regular operations reject every link.
  const result = directory && followDirectoryLink ? realpathSync(path) : join(realpathSync(dirname(path)), basename(path))
  stamp(result, directory)
  return result
}
export function read(path: string, max: number) {
  const fd = native.open(absolute(path), false)
  try {
    const before = stat(fd)
    if (before.size > max) throw new Error('このファイルはサイズ上限を超えています')
    const data = Buffer.alloc(Number(before.size))
    let offset = 0
    while (offset < data.length) {
      const count = readSync(fd, data, offset, data.length - offset, offset)
      if (!count) break
      offset += count
    }
    if (offset !== data.length || stampFor(before) !== stampFor(stat(fd))) {
      throw new Error('読み込み中にファイルが更新されました。再試行してください')
    }
    return { data, stamp: stampFor(before) }
  } finally { closeSync(fd) }
}
export function textRead(path: string) {
  const { data, stamp } = read(path, TEXT_BYTES)
  const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  if (content.includes('\0')) throw new Error('UTF-8のテキストファイルを開いてください')
  return { content, stamp }
}
export const listing = (path: string, purge = false): Entry[] => native.list(absolute(path), purge)
  .map(entry => ({ ...entry, path: join(path, entry.name) }))
export const mkdir = (path: string) => native.mkdir(absolute(path))
export const move = (from: string, to: string) => native.move(absolute(from), absolute(to))
export const remove = (path: string) => native.remove(absolute(path))
export function store(path: string, data: Buffer, previous: Buffer | null = null) {
  const temp = '.egomemo-stage-' + randomUUID()
  const status = native.store(absolute(path), temp, data, previous)
  return { status, retained: status === 'retained' ? join(dirname(path), temp) : undefined }
}
export function numbered<T>(file: string, action: (candidate: string) => T, skip = false): { path: string; value: T } | null {
  const extension = extname(file)
  const stem = extension ? file.slice(0, -extension.length) : file
  for (let i = 1; i <= 10000; i++) {
    const path = i === 1 ? file : `${stem} ${i}${extension}`
    try { return { path, value: action(path) } }
    catch (error) { if (errorCode(error) !== 'EEXIST') throw error; if (skip) return null }
  }
  throw new Error('空いているファイル名が見つかりません')
}
export function ensureDir(path: string) {
  try { mkdir(path) } catch (error) { if (errorCode(error) !== 'EEXIST') throw error; stamp(path, true) }
}
export function copyItem(from: string, to: string, directory: boolean) {
  if (!directory) { store(to, read(from, MEDIA_BYTES).data); return }
  mkdir(to)
  try {
    for (const entry of listing(from)) copyItem(entry.path, join(to, entry.name), entry.directory)
  } catch (error) {
    try { removeTree(to, true) } catch { /* Keep a partial copy if another process changed it. */ }
    throw error
  }
}
export function removeTree(path: string, directory: boolean) {
  if (directory) for (const entry of listing(path, true)) removeTree(entry.path, entry.directory)
  remove(path)
}
