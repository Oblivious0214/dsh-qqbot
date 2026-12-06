import { DEFAULT_BURST, type BurstSettings, type ToySettings } from '../api-types.ts'
import { parseMotion, type MotionConfig } from '../core/config.ts'
import { NO_HOTKEY } from '../core/hotkey.ts'
import { MAX_BEHAVIOR_LENGTH } from '../core/rules.ts'
import { parseActionLibrary, type ActionLibrary } from '../motion-library/config.ts'
import { DEFAULT_SAFETY_WORDS, parseSafetyWords, type SafetyWords } from '../core/safety-words.ts'

export const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)

/** 面板里可编辑的设置。 */
export interface Draft {
  readonly actionLibrary?: ActionLibrary | undefined
  readonly motion: MotionConfig
  readonly behavior: string
  readonly hotkey: string
  readonly resumeHotkey: string
  readonly burst: BurstSettings
  readonly safetyWords: SafetyWords
}

export const draftOf = (settings: ToySettings, actionLibrary?: ActionLibrary): Draft => ({
  ...actionLibrary === undefined ? {} : { actionLibrary },
  motion: settings.motion, behavior: settings.behavior, hotkey: settings.hotkey, resumeHotkey: settings.resumeHotkey ?? '',
  burst: settings.burst ?? DEFAULT_BURST,
  safetyWords: settings.safetyWords ?? DEFAULT_SAFETY_WORDS,
})

export function settingsOf(base: ToySettings, draft: Draft): ToySettings {
  const { resumeHotkey: _resumeHotkey, ...rest } = base
  return {
    ...rest, motion: draft.motion, behavior: draft.behavior, hotkey: draft.hotkey,
    ...draft.resumeHotkey === '' ? {} : { resumeHotkey: draft.resumeHotkey },
    burst: draft.burst,
    safetyWords: draft.safetyWords,
  }
}

/** 保存前先在本地查一遍，提示和 host 相同。 */
export function problemOf(draft: Draft): string {
  try {
    parseMotion(draft.motion)
    parseSafetyWords(draft.safetyWords)
    if (draft.actionLibrary !== undefined) parseActionLibrary(draft.actionLibrary)
    if (draft.resumeHotkey !== NO_HOTKEY && draft.resumeHotkey === draft.hotkey) throw new Error('恢复快捷键不能和暂停快捷键相同')
    if (draft.behavior.length > MAX_BEHAVIOR_LENGTH) throw new Error(`补充互动规则不超过 ${MAX_BEHAVIOR_LENGTH} 字`)
    return ''
  } catch (error) {
    return messageOf(error)
  }
}

export type EditProps = { readonly draft: Draft; readonly edit: (patch: Partial<Draft>) => void }
