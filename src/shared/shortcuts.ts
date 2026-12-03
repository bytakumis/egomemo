type KeyStroke = {
  key: string; code: string; control: boolean; command: boolean; shift: boolean; alt: boolean;
  linuxTerminal?: boolean; mac?: boolean;
}
const normal: Record<string, string> = {
  p: 'quick', n: 'new-note', t: 'new-tab', w: 'close-tab', s: 'save', o: 'file', f: 'find', b: 'explorer', ',': 'settings',
}
const shifted: Record<string, string> = {
  p: 'commands', n: 'new-window', w: 'close-window', t: 'restore-tab', o: 'folder',
  f: 'search', v: 'preview', e: 'export', m: 'insert-mermaid',
}
export function shortcutId({ key, code, control, command, shift, alt, linuxTerminal, mac }: KeyStroke): string | undefined {
  if (mac && control && command && shift && alt && code === 'KeyJ') return 'terminal-show'
  key = key.toLowerCase()
  if (control && code === 'Backquote') return 'terminal'
  if (control && key === 'tab') return shift ? 'prev-tab' : 'next-tab'
  if (!command || alt || (linuxTerminal && !shift && !['p', 't', 'w'].includes(key))) return
  if (code === 'Backslash') return shift ? 'split-v' : 'split-h'
  if (key === '+' || key === '=') return 'larger'
  if (key === '-') return 'smaller'
  return (shift ? shifted : normal)[key]
}
