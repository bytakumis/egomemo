import { existsSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { spawn, type IPty } from 'node-pty'
import type { TerminalChunk, TerminalSnapshot } from '../shared/model'
import type { Params } from '../shared/ipc'

const shellArguments = new Map([
  ['/bin/zsh', ['-f', '-i']],
  ['/usr/bin/zsh', ['-f', '-i']],
  ['/bin/bash', ['--noprofile', '--norc', '-i']],
  ['/bin/sh', ['-i']],
  ['/bin/ksh', ['-i']],
  ['/bin/tcsh', ['-f', '-i']],
  ['/bin/csh', ['-f', '-i']],
  ['/opt/homebrew/bin/fish', ['--no-config', '--interactive']],
  ['/usr/local/bin/fish', ['--no-config', '--interactive']],
])
function shellFor(preference: Params<'terminalStart'>['shell']) {
  const userShell = userInfo().shell ?? ''
  const fallback = existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/bash'
  const shell = preference === 'default'
    ? shellArguments.has(userShell) && existsSync(userShell) ? userShell : fallback
    : '/bin/' + preference
  if (!existsSync(shell)) throw new Error('選択したシェルを起動できません')
  return { shell, args: shellArguments.get(shell)! }
}
type Slot = TerminalSnapshot & { owner: string; pty: IPty | null }
export class Terminals {
  private readonly slots = new Map<string, Slot>()

  constructor(private readonly data: (owner: string, chunk: TerminalChunk) => void,
    private readonly ended: (owner: string, id: string) => void) {}

  start(owner: string, { id, cwd, shell: preference, cols, rows }: Params<'terminalStart'>): TerminalSnapshot {
    const existing = this.slots.get(id)
    if (existing) {
      if (existing.owner !== owner) throw new Error('ターミナルの所有者が違います')
      return { offset: existing.offset, buffer: existing.buffer, exited: existing.exited }
    }
    if (this.slots.size >= 80 || [...this.slots.values()].filter(slot => slot.owner === owner).length >= 30) {
      throw new Error('開いているターミナルを閉じてから再試行してください')
    }
    const { shell, args } = shellFor(preference)
    // Start a clean interactive shell. The parent environment can contain
    // service credentials and shell startup hooks, so inherit neither.
    const variables = {
      HOME: homedir(), USER: userInfo().username, LOGNAME: userInfo().username, SHELL: shell,
      PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin',
      TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: process.env.LANG || 'en_US.UTF-8',
    }
    const pty = spawn(shell, args, { name: 'xterm-256color', cols, rows, cwd: cwd ?? homedir(), env: variables })
    const slot = { owner, pty: pty as IPty | null, offset: 0, buffer: '', exited: false }
    this.slots.set(id, slot)
    pty.onData(data => {
      if (this.slots.get(id) !== slot) return
      const offset = slot.offset
      slot.offset += data.length
      slot.buffer = (slot.buffer + data).slice(-262_144)
      this.data(slot.owner, { id, data, offset })
    })
    pty.onExit(() => {
      if (this.slots.get(id) !== slot) return
      slot.pty = null
      slot.exited = true
      this.ended(slot.owner, id)
    })
    return { offset: slot.offset, buffer: slot.buffer, exited: slot.exited }
  }

  owned(owner: string, id: string) {
    const slot = this.slots.get(id)
    return slot?.owner === owner ? slot : undefined
  }
  write(owner: string, id: string, data: string) { this.owned(owner, id)?.pty?.write(data) }
  resize(owner: string, { id, cols, rows }: Params<'terminalResize'>) { this.owned(owner, id)?.pty?.resize(cols, rows) }
  close(owner: string, id: string) {
    const slot = this.owned(owner, id)
    if (!slot) return
    this.slots.delete(id)
    slot.pty?.kill()
  }
  transfer(from: string, to: string, ids: string[]) {
    for (const id of ids) {
      const slot = this.owned(from, id)
      if (slot) slot.owner = to
    }
  }
  any(owner: string) { return this.slots.values().some(slot => slot.owner === owner && slot.pty) }
  closeWindow(owner: string) {
    for (const [id, slot] of this.slots) if (slot.owner === owner) this.close(owner, id)
  }
}
