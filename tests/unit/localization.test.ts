import { describe, expect, it } from 'vitest'
import { translate, translateKnown } from '../../src/shared/localization'
import { defaultSettings, settingsSchema } from '../../src/shared/model'
import { guides, welcomes } from '../../src/shared/welcome'

describe('app language', () => {
  it('preserves legacy settings without a language and defaults to Japanese', () => {
    const legacy = { ...defaultSettings, editorSize: 19, language: undefined }
    expect(settingsSchema.parse(legacy)).toEqual({ ...legacy, language: 'ja' })
    expect(settingsSchema.safeParse({ ...legacy, language: 'ko' }).success).toBe(false)
  })
  it('renders known text with parameters and leaves external strings alone', () => {
    expect(translate('ja', '{0} 件を選択中', 3)).toBe('3 件を選択中')
    expect(translate('en', '{0} 件を選択中', 3)).toBe('Selected: 3')
    expect(translateKnown('en', '保存に失敗しました')).toBe('Could not save.')
    expect(translateKnown('en', '個人のメモ.md')).toBe('個人のメモ.md')
  })
  it('provides the same seven guide topics for both languages', () => {
    expect(guides.en).toHaveLength(guides.ja.length)
    expect(welcomes.en[1]).toContain('Three things to try')
  })
})
