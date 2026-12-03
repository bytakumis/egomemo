import { expect, test } from 'vitest'
import { shortcutId } from '../../src/shared/shortcuts'

test('Terminal Lab requires all four macOS modifiers and physical J', () => {
  const keys = { key: 'J', code: 'KeyJ', control: true, command: true, shift: true, alt: true, mac: true }
  expect(shortcutId(keys)).toBe('terminal-show')
  for (const modifier of ['control', 'command', 'shift', 'alt', 'mac'] as const) {
    expect(shortcutId({ ...keys, [modifier]: false })).not.toBe('terminal-show')
  }
  expect(shortcutId({ ...keys, code: 'KeyK' })).not.toBe('terminal-show')
})
