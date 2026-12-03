import { describe, expect, it } from 'vitest'
import { appendTab, closePane, duplicateTab, makePane, makeTab, makeWorkspace, relocatePane, removeTab, resizeSplit, splitPane, swapPanes } from '../../src/shared/layout'
import { defaultSettings, leaves, settingsSchema, tabSchema, workspaceSchema } from '../../src/shared/model'
import { input, nativeInput } from '../../src/shared/ipc'
import { absolute, externalLink, localReference, Scope } from '../../src/main/guard'
import { appearance, contrast } from '../../src/renderer/theme'

describe('workspace state', () => {
  it('enforces five leaves on each tab and collapses removed branches', () => {
    const first = makeTab()
    let large = first
    for (let i = 0; i < 4; i++) large = splitPane(large, large.active, i % 2 ? 'top' : 'left')
    expect(large.panes).toHaveLength(5)
    expect(splitPane(large, large.active, 'right')).toBe(large)
    const other = splitPane(first, first.active, 'bottom')
    expect(other.panes).toHaveLength(2)
    const reduced = closePane(large, large.active)
    expect(leaves(reduced.layout)).toHaveLength(4)
    expect(leaves(closePane(first, first.active).layout)).toHaveLength(1)
  })

  it('resizes, swaps and duplicates pane content without reusing IDs', () => {
    const note = makePane({ kind: 'file', path: '/notes/設計.md', mode: 'preview' })
    const two = splitPane(makeTab(note), note.id, 'right')
    const change = resizeSplit(two.layout, '', 0.72)
    expect(change).toMatchObject({ ratio: 0.72 })
    expect(leaves(swapPanes(change, note.id, two.active))).toEqual([two.active, note.id])
    const duplicate = duplicateTab({ ...two, layout: change })
    expect(duplicate.id).not.toBe(two.id)
    expect(duplicate.panes[0].content).toEqual(note.content)
    expect(leaves(duplicate.layout)).not.toEqual(leaves(change))
  })

  it('docks across both axes in a five-pane tree and preserves pane state', () => {
    const note = makePane({ kind: 'file', path: '/notes/Note.md', mode: 'rich' })
    note.view = { anchor: 5, head: 5 }
    const terminal = makePane({ kind: 'terminal', cwd: '/notes', shell: 'default', title: 'Terminal' })
    const initial = splitPane(makeTab(note), note.id, 'right', terminal)
    const down = relocatePane(initial, note.id, terminal.id, 'bottom')
    expect(down.layout).toMatchObject({ direction: 'vertical', first: { paneId: terminal.id }, second: { paneId: note.id } })
    const left = relocatePane(down, note.id, terminal.id, 'left')
    expect(left.layout).toMatchObject({ direction: 'horizontal', first: { paneId: note.id }, second: { paneId: terminal.id } })
    let five = left
    for (const direction of ['top', 'right', 'bottom'] as const) five = splitPane(five, five.active, direction)
    const original = leaves(five.layout)
    for (const edge of ['left', 'right', 'top', 'bottom', 'center'] as const) {
      five = relocatePane(five, terminal.id, five.active, edge)
      expect(new Set(leaves(tabSchema.parse(five).layout))).toEqual(new Set(original))
      expect(five.panes[0]).toBe(note)
      expect(five.panes[1]).toBe(terminal)
    }
  })

  it('round-trips window state including its closed tabs and Explorer', () => {
    const start = makeWorkspace(false)
    const next = appendTab(start, splitPane(makeTab(), '', 'left'))
    const result = removeTab(next, next.active)
    const restored = workspaceSchema.parse(JSON.parse(JSON.stringify(result)))
    expect(restored.tabs).toEqual(start.tabs)
    expect(restored.explorer.visible).toBe(false)
    expect(restored.closed).toHaveLength(1)
    expect(settingsSchema.parse(defaultSettings)).toEqual(defaultSettings)
  })
})

describe('appearance', () => {
  it('preserves readable colors, gives presets and System distinct palettes, and adjusts low-contrast choices', () => {
    const settings = { ...defaultSettings, theme: 'system' as const }
    expect(appearance(settings, true).style['--editor']).toBe('#1c1f26')
    expect(appearance(settings, false).style['--editor']).toBe('#ffffff')
    const backgrounds = ['paper', 'pine', 'midnight'].map(theme => appearance(settingsSchema.parse({ ...settings, theme }), true).style['--editor'])
    expect(new Set(backgrounds).size).toBe(3)
    const palette = appearance({ ...settings, themeColors: { background: '#777777', text: '#777777', accent: '#777777' } }, true)
    expect(palette.adjusted).toBe(true)
    for (const foreground of ['--text', '--accent', '--muted', '--subtle', '--success', '--warning', '--error'] as const) {
      for (const background of ['--editor', '--canvas', '--hover', '--side'] as const) {
        expect(contrast(palette.style[foreground], palette.style[background])).toBeGreaterThanOrEqual(4.5)
      }
    }
    expect(contrast(palette.style['--on-accent'], palette.style['--accent'])).toBeGreaterThanOrEqual(4.5)
    expect(settingsSchema.safeParse({ ...settings, themeColors: { background: 'red' } }).success).toBe(false)
  })
})

describe('privileged arguments and path boundaries', () => {
  it('rejects surplus properties, long terminal input and invalid close IDs', () => {
    expect(input.createNote.safeParse({ directory: '/tmp/notes', shell: 'bash' }).success).toBe(false)
    expect(input.edit.safeParse({ path: '/notes/n.md', base: -1, content: '' }).success).toBe(false)
    expect(input.terminalStart.safeParse({ id: crypto.randomUUID(), cwd: '/notes', shell: '/bin/sh', cols: 80, rows: 24 }).success).toBe(false)
    expect(nativeInput.terminalInput.safeParse({ id: crypto.randomUUID(), data: 'x'.repeat(65_537) }).success).toBe(false)
    expect(input.changeTrash.safeParse({ action: 'purge', ids: ['not-an-id'] }).success).toBe(false)
    expect(input.changeTrash.safeParse({ action: 'purge', ids: [] }).success).toBe(false)
  })
  it('filters roots, sibling paths, hidden operation folders, traversal and HTTP schemes', () => {
    const scope = new Scope('/users/Test/Profile/notes')
    scope.terminalDirectories.add('/users/Test/Notes')
    scope.exportedFiles.add('/users/Test/Notes/export.md')
    expect(scope.terminal('/users/Test/Notes')).toBe('/users/Test/Notes')
    expect(() => scope.dir('/users/Test/Notes')).toThrow()
    expect(() => scope.file('/users/Test/Notes/export.md')).toThrow()
    expect(scope.file('/users/Test/Profile/notes/要件.md')).toBe('/users/Test/Profile/notes/要件.md')
    expect(() => scope.file('/users/Test/Profile/notes-other/x.md')).toThrow()
    expect(() => scope.file('/users/Test/Profile/recovery/a')).toThrow()
    expect(() => scope.file('/users/Test/Profile/notes/.EGOMEMO-TRASH/a')).toThrow()
    expect(() => scope.file('/users/Test/Profile/notes/.assets/photo.png')).toThrow()
    expect(scope.file('/users/Test/Profile/notes/.assets/photo.png', true)).toBe('/users/Test/Profile/notes/.assets/photo.png')
    expect(() => absolute('/users/Test/Notes/../x.md')).toThrow()
    expect(localReference('/notes/one/n.md', '../図%201.png')).toBe('/notes/図 1.png')
    expect(localReference('/notes/one/n.md', 'file:///notes/a.png')).toBeNull()
    expect(localReference('/notes/one/n.md', '%2Fnote.png')).toBeNull()
    expect(externalLink('https://example.invalid/a')).toBe('https://example.invalid/a')
    expect(() => externalLink('file:///tmp/example.md')).toThrow()
    expect(() => externalLink('https://user@example.invalid')).toThrow()
  })
})
