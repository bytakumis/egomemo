import type { CSSProperties } from 'react'
import { defaultSettings, type Settings } from '../shared/model'

type Preset = {
  canvas: string; editor: string; side: string; hover: string; line: string; text: string;
  muted: string; subtle: string; accent: string; success: string; warning: string; error: string;
}
const dark: Preset = {
  canvas: '#16181d', editor: '#1c1f26', side: '#131519', hover: '#292d36', line: '#343842', text: '#d4d8e0',
  muted: '#858b98', subtle: '#a8afbd', accent: '#82aaff', success: '#a3be8c', warning: '#e5c07b', error: '#e06c75',
}
const light: Preset = {
  canvas: '#eef0f5', editor: '#ffffff', side: '#f4f5f9', hover: '#e2e7f2', line: '#cbd1df', text: '#232b3c',
  muted: '#596477', subtle: '#435066', accent: '#2455a3', success: '#416324', warning: '#825a12', error: '#a83c4b',
}
const presets: Record<Exclude<Settings['theme'], 'system'>, Preset> = {
  dark, light,
  paper: { ...light, canvas: '#f3e8d6', editor: '#fff9ed', side: '#f8efdf', hover: '#eddfc9', line: '#d8c7ad', text: '#382c24',
    muted: '#645b52', subtle: '#594b3f', accent: '#81441f' },
  pine: { ...dark, canvas: '#111e1a', editor: '#192822', side: '#13231c', hover: '#293b32', line: '#41564b', text: '#e5efe7',
    muted: '#a2b5a8', subtle: '#c4d4ca', accent: '#8fd8a9' },
  midnight: { ...dark, canvas: '#141828', editor: '#1b2137', side: '#161b30', hover: '#2c3450', line: '#3c4967', text: '#e9edff',
    muted: '#a2acc8', subtle: '#c3cbe4', accent: '#c2b1ff' },
}
const rgb = (hex: string) => [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16))
const luminance = (hex: string) => rgb(hex).map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0)
export function contrast(a: string, b: string) {
  const [first, second] = [luminance(a), luminance(b)].sort((left, right) => right - left)
  return (first + 0.05) / (second + 0.05)
}
function mix(a: string, b: string, amount: number) {
  const tones = rgb(b)
  return '#' + rgb(a).map((channel, index) => Math.round(channel * (1 - amount) + tones[index] * amount).toString(16).padStart(2, '0')).join('')
}
const black = '#000000'
const white = '#ffffff'
const inkFor = (background: string) => contrast(black, background) >= contrast(white, background) ? black : white

export function appearance(settings: Pick<Settings, 'theme' | 'themeColors' | 'accent'>, systemDark: boolean) {
  const preset = presets[settings.theme === 'system' ? (systemDark ? 'dark' : 'light') : settings.theme]
  const custom = settings.themeColors
  const background = (custom?.background ?? preset.editor).toLowerCase()
  const requestedText = (custom?.text ?? preset.text).toLowerCase()
  const requestedAccent = (custom?.accent ?? (settings.accent !== defaultSettings.accent ? settings.accent : preset.accent)).toLowerCase()
  const fallback = inkFor(background)
  const isDark = fallback === white
  const readable = (ink: string, surfaces: string[]) => surfaces.every(surface => contrast(ink, surface) >= 4.5)
  const onCanvas = (candidate: string) => readable(fallback, [candidate]) ? candidate : background
  const canvas = custom?.background ? onCanvas(mix(background, black, 0.10)) : preset.canvas
  const side = custom?.background ? onCanvas(mix(background, black, 0.06)) : preset.side
  const hover = custom?.background ? onCanvas(mix(background, isDark ? white : black, 0.10)) : preset.hover
  const surfaces = [background, canvas, side, hover]
  const foreground = (value: string) => {
    if (readable(value, surfaces)) return value
    for (let amount = 0.05; amount < 1; amount += 0.05) {
      const adjusted = mix(value, fallback, amount)
      if (readable(adjusted, surfaces)) return adjusted
    }
    return fallback
  }
  const text = foreground(requestedText)
  const accent = foreground(requestedAccent)
  const state = isDark ? dark : light
  const style = {
    colorScheme: isDark ? 'dark' : 'light', '--canvas': canvas, '--editor': background, '--side': side, '--hover': hover,
    '--line': custom?.background ? mix(background, fallback, 0.23) : preset.line,
    '--text': text, '--muted': foreground(preset.muted), '--subtle': foreground(preset.subtle), '--accent': accent, '--on-accent': inkFor(accent),
    '--success': foreground(state.success), '--warning': foreground(state.warning), '--error': foreground(state.error),
    '--file-folder': foreground(isDark ? '#c0a977' : '#76541e'), '--file-media': foreground(isDark ? '#b99be4' : '#6d4ca0'),
  } satisfies CSSProperties & Record<`--${string}`, string>
  return { style, isDark, background, requestedText, requestedAccent,
    adjusted: (!!custom?.text && text !== requestedText) || (!!custom?.accent && accent !== requestedAccent) }
}
