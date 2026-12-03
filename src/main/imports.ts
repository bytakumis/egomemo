import { basename } from 'node:path'
import type { ImportResult } from '../shared/ipc'
import { fileType } from '../shared/model'
import type { FsWorker } from './fs-client'
import { protectedUnder, type Scope } from './guard'

type ImportKind = 'files' | 'folder' | 'drop'

export async function importSelected(fs: FsWorker, scope: Scope, profile: string,
  paths: string[], directory: string, kind: ImportKind): Promise<ImportResult> {
  scope.dir(directory)
  const result: ImportResult = { files: [], errors: [] }
  for (const selected of paths) {
    try {
      let folder = kind === 'folder'
      let source: string
      try {
        source = await fs.call('canonical', selected, folder, false)
      } catch (error) {
        if (kind !== 'drop') throw error
        source = await fs.call('canonical', selected, true, false)
        folder = true
      }
      if (protectedUnder(profile, source) || (folder && protectedUnder(source, profile))) {
        throw new Error('Choose a source folder separate from egomemo’s storage.')
      }
      if (!folder && fileType(source) === 'unsupported') throw new Error('This file type cannot be previewed.')
      const target = scope.child(directory, basename(source))
      const path = await fs.call('duplicate', source, target, folder)
      result.files.push({ path, directory: folder })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Import failed'
      result.errors.push(basename(selected) + ' · ' + message)
    }
  }
  return result
}
