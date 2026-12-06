import { join } from 'node:path'
import { isRecord, readGeneration, readJson, writeJson, type Warn } from '../storage.ts'
import { QUICK_REPLY_PROMPT } from './prompts.ts'
import { DEFAULT_QUICK_REPLY_CLICK_MODE, QUICK_REPLY_PROMPT_LIMIT, type AutoReplyPromptView, type QuickReplyClickMode } from './types.ts'

/** Per-session preference; unlike automatic wakeup, this is safe to remember across restarts. */
export class QuickReplySettings {
  private readonly enabled = new Map<string, boolean>()
  private readonly prompts = new Map<string, string>()
  private readonly clickModes = new Map<string, QuickReplyClickMode>()
  private readonly file: string
  private conservative = false
  private generation = -1
  constructor(dir: string, private readonly warn: Warn) {
    this.file = join(dir, 'quick-replies.json')
  }
  private load(): void {
    if (this.generation === readGeneration(this.file)) return
    const stored = readJson(this.file, this.warn, {
      valid: value => isRecord(value) && (value['version'] === 1 && Array.isArray(value['sessions']) || value['version'] === 2 && isRecord(value['sessions'])),
      replacement: () => ({ version: 2, conservative: true, sessions: {} }),
      restored: '已恢复为保守默认',
    })
    this.clear()
    this.generation = readGeneration(this.file)
    this.conservative = isRecord(stored) && stored['conservative'] === true
    if (isRecord(stored) && stored['version'] === 1 && Array.isArray(stored['sessions'])) {
      for (const id of stored['sessions']) if (typeof id === 'string' && id && id.length <= 200) this.enabled.set(id, true)
    } else if (isRecord(stored) && stored['version'] === 2) {
      if (isRecord(stored['clickModes'])) for (const [id, mode] of Object.entries(stored['clickModes'])) {
        if (id && id.length <= 200 && (mode === 'send' || mode === 'draft')) this.clickModes.set(id, mode)
      }
      if (isRecord(stored['sessions'])) for (const [id, enabled] of Object.entries(stored['sessions'])) {
        if (id && id.length <= 200 && typeof enabled === 'boolean') this.enabled.set(id, enabled)
      }
      if (isRecord(stored['prompts'])) for (const [id, prompt] of Object.entries(stored['prompts'])) {
        if (id && id.length <= 200 && typeof prompt === 'string' && prompt.trim() && prompt.length <= QUICK_REPLY_PROMPT_LIMIT) this.prompts.set(id, prompt)
      }
    }
  }
  clear(): void { this.generation = -1; this.conservative = false; this.enabled.clear(); this.prompts.clear(); this.clickModes.clear() }
  get(session: string): boolean { this.load(); return this.enabled.get(session) ?? !this.conservative }
  clickMode(session: string): QuickReplyClickMode { this.load(); return this.clickModes.get(session) ?? (this.conservative ? 'draft' : DEFAULT_QUICK_REPLY_CLICK_MODE) }
  setClickMode(session: string, value: unknown): void {
    if (value !== 'send' && value !== 'draft') throw new Error('快捷回复点击方式无效。')
    if (value === this.clickMode(session)) return
    const next = new Map(this.clickModes).set(session, value)
    this.save(this.enabled, this.prompts, next)
    this.clickModes.set(session, value)
  }
  private save(enabled: ReadonlyMap<string, boolean>, prompts: ReadonlyMap<string, string>, clickModes: ReadonlyMap<string, QuickReplyClickMode> = this.clickModes, conservative = this.conservative): void {
    writeJson(this.file, { version: 2, ...(conservative && { conservative: true }), sessions: Object.fromEntries(enabled), prompts: Object.fromEntries(prompts), clickModes: Object.fromEntries(clickModes) })
  }
  set(session: string, enabled: boolean): void {
    this.load()
    if (!this.conservative && enabled === this.get(session)) return
    const next = new Map(this.enabled).set(session, enabled)
    const conservative = this.conservative && !enabled
    this.save(next, this.prompts, this.clickModes, conservative)
    this.conservative = conservative
    this.enabled.set(session, enabled)
  }
  promptView(session: string): AutoReplyPromptView {
    this.load()
    return { prompt: this.prompts.get(session) ?? QUICK_REPLY_PROMPT, defaultPrompt: QUICK_REPLY_PROMPT }
  }
  setPrompt(session: string, value: unknown): AutoReplyPromptView {
    if (typeof value !== 'string' || !value.trim() || value.length > QUICK_REPLY_PROMPT_LIMIT) {
      throw new Error(`回复建议提示词应为 1–${QUICK_REPLY_PROMPT_LIMIT} 个字符。`)
    }
    this.load()
    const next = new Map(this.prompts)
    if (value === QUICK_REPLY_PROMPT) next.delete(session)
    else next.set(session, value)
    this.save(this.enabled, next)
    this.prompts.clear()
    for (const [id, text] of next) this.prompts.set(id, text)
    return this.promptView(session)
  }
  prompt(session: string): string { return this.get(session) ? this.promptView(session).prompt : '' }
}
