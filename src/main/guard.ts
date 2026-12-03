import { dirname, isAbsolute, join, normalize, resolve, sep } from 'node:path'
import { under } from '../shared/model'

export function absolute(value: string) {
  if (!isAbsolute(value) || value.includes('\0') || value !== normalize(value)
    || value !== resolve(value) || Buffer.byteLength(value) >= 4096) {
    throw new Error('無効なファイルパスです')
  }
  return value
}
export function filename(value: string) {
  if (!value.trim() || value.startsWith('.') || /[/\\\0\p{Cc}]/u.test(value) || Buffer.byteLength(value) > 240) {
    throw new Error('無効なファイル名です')
  }
  return value
}
export const protectedUnder = (base: string, path: string) =>
  under(base.normalize('NFD').toLowerCase(), path.normalize('NFD').toLowerCase())
export function reserved(path: string) {
  return path.toLowerCase().split(sep).some(part => part === '.egomemo-trash' || part.startsWith('.egomemo-stage-'))
}
export class Scope {
  readonly terminalDirectories = new Set<string>()
  readonly exportedFiles = new Set<string>()

  constructor(readonly root: string) {}
  isAllowed(path: string, kind: 'file' | 'directory', includeAssets = false) {
    absolute(path)
    if (!under(this.root, path) || reserved(path)) return false
    if (!includeAssets && path.slice(this.root.length).toLowerCase().split(sep).includes('.assets')) return false
    return kind === 'directory' || path !== this.root
  }
  file(path: string, includeAssets = false) {
    if (!this.isAllowed(path, 'file', includeAssets)) throw new Error('Choose a file in egomemo’s Notes library.')
    return path
  }
  dir(path: string, includeAssets = false) {
    if (!this.isAllowed(path, 'directory', includeAssets)) throw new Error('Choose a folder in egomemo’s Notes library.')
    return path
  }
  child(dir: string, name: string) {
    this.dir(dir)
    return this.file(join(dir, filename(name)))
  }
  terminal(path: string) {
    absolute(path)
    if (this.isAllowed(path, 'directory') || this.terminalDirectories.has(path)) return path
    throw new Error('作業ディレクトリへのアクセスは許可されていません')
  }
}

export function localReference(document: string, href: string) {
  if (!href || href.startsWith('/') || /[\\?#]|^[a-z][a-z\d+.-]*:/i.test(href)) return null
  try {
    const segments = href.split('/').map(decodeURIComponent)
    if (segments.some(segment => /[/\\\0]/.test(segment))) return null
    return absolute(resolve(dirname(document), ...segments))
  } catch { return null }
}
export function externalLink(value: string) {
  const url = new URL(value)
  if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
    throw new Error('このリンクの形式は利用できません')
  }
  return url.href
}
