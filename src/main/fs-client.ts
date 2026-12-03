import { Worker } from 'node:worker_threads'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { operations } from './fs-worker'

export class FsWorker {
  readonly worker: Worker
  private serial = 0
  private closed = false
  private readonly pending = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>()

  constructor(file = join(__dirname, 'fs-worker.cjs')) {
    const unpacked = file.replace('/app.asar/', '/app.asar.unpacked/')
    this.worker = new Worker(existsSync(unpacked) ? unpacked : file, { trackUnmanagedFds: false })
    this.worker.on('message', ({ id, value, code, message }) => {
      const pending = this.pending.get(id)
      if (!pending) return
      this.pending.delete(id)
      if (message !== undefined) pending.reject(Object.assign(new Error(message), { code }))
      else pending.resolve(value as never)
    })
    this.worker.on('error', error => this.abort(error))
    this.worker.on('exit', () => this.abort(new Error('ファイル処理が終了しました')))
    this.worker.unref()
  }

  call<K extends keyof typeof operations>(operation: K, ...args: Parameters<(typeof operations)[K]>):
    Promise<ReturnType<(typeof operations)[K]>> {
    if (this.closed) return Promise.reject(new Error('ファイル処理を利用できません'))
    const id = ++this.serial
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      try { this.worker.postMessage({ id, operation, args }) } catch (error) { this.pending.delete(id); reject(error) }
    })
  }

  abort(error = new Error('ファイル処理を中断しました')) {
    this.closed = true
    for (const item of this.pending.values()) item.reject(error)
    this.pending.clear()
    void this.worker.terminate()
  }
}
