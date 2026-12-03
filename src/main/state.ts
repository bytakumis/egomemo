import { open, readFile, rename, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

export class StateFiles {
  private readonly tails = new Map<string, Promise<void>>()
  constructor(readonly directory: string) {}

  async load<T>(name: string, fallback: T): Promise<T> {
    try { return JSON.parse(await readFile(join(this.directory, name), 'utf8')) as T }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback
      // Keep a malformed state file available for inspection.
      if (error instanceof SyntaxError) return fallback
      throw error
    }
  }

  write(name: string, value: unknown) {
    return this.queue(name, async () => {
      const target = join(this.directory, name)
      const stage = target + '.' + randomUUID() + '.tmp'
      const file = await open(stage, 'wx', 0o600)
      try {
        try { await file.writeFile(JSON.stringify(value)); await file.sync() }
        finally { await file.close() }
        await rename(stage, target)
      } finally { await rm(stage, { force: true }) }
    })
  }
  erase(name: string) { return this.queue(name, () => rm(join(this.directory, name), { force: true })) }
  ensure(name: string) { return mkdir(join(this.directory, name), { recursive: true, mode: 0o700 }) }

  private queue(name: string, operation: () => Promise<void>) {
    const result = (this.tails.get(name) ?? Promise.resolve()).catch(() => undefined).then(operation)
    this.tails.set(name, result)
    void result.finally(() => { if (this.tails.get(name) === result) this.tails.delete(name) }).catch(() => undefined)
    return result
  }
  async idle() { await Promise.allSettled(this.tails.values()) }
}
