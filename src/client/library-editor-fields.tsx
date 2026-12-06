import { type ReactNode } from 'react'
import { type LibraryAction, type LibraryView } from '../library-types.ts'
import type { UiState } from './ui-state.ts'
import type { VoiceState } from './voice-state.ts'
import type { MemeGuide } from './meme-guide.ts'
import { type DynamicsContext } from './dynamics-editor.tsx'

export const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)

/** hint 是悬停在标签上时的提示，不铺在页面上。 */
export function Field({ label, hint, inline = false, children }: { readonly label: string; readonly hint?: string; readonly inline?: boolean; readonly children: ReactNode }) {
  return <label className={`ql-field qq-settings-field${inline ? ' ql-inline qq-settings-row' : ''}`}>
    <span title={hint}>{label}</span>
    {children}
  </label>
}

export interface FormProps {
  readonly dynamicsContext?: DynamicsContext | undefined
  readonly saveStatus: string
  readonly view: LibraryView
  readonly ui: UiState
  readonly voice: VoiceState
  readonly memeGuide?: MemeGuide | undefined
  readonly busy: boolean
  readonly removeError: string | undefined
  readonly clearError: () => void
  readonly onBusy: (busy: boolean) => void
  readonly onDirty: (dirty: boolean) => void
  /** 成功时返回操作后的数据，失败时为 undefined（错误已显示）。 */
  readonly run: (action: LibraryAction, onError?: (message: string) => void) => Promise<LibraryView | undefined>
}
