/**
 * 设备插件的界面：输入栏暂停按钮、首次授权、设置面板。只在 qqbot 会话里出现。
 * 所有样式收在 ROOT_CLASS 下（CLAUDE.md 隔离原则第 3 条）。
 *
 * 设置面板的布局参考 dsh-serveu 的 client/index.jsx（ToyPanel）和 controls.jsx（Authorization、ConversationSettings），
 * 按新的设置格式重写：设置存 host，简单参数自动保存，独立内容一次保存；连接和接入立即生效。
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { type MotionConfig } from '../core/config.ts'
import { hotkeyLabel, NO_HOTKEY, RECOMMENDED_HOTKEY } from '../core/hotkey.ts'
import type { ToyController, ToySnapshot } from './controller.ts'
import { REVOKE_DETAIL } from './status.ts'
import { SwitchRow } from '../../client/switch.tsx'
import { mergeSettings } from './settings-merge.ts'
import { useToy } from './toy-button.tsx'
import { ROOT_CLASS } from './panel-styles.ts'
import { messageOf, type Draft, draftOf, settingsOf, problemOf } from './panel-draft.ts'
import { InputMemory, Section, MotionSection, AutoStopSection, StopSection, SafetyWordsSection, BehaviorSection } from './panel-fields.tsx'

export { QQBOT_PRESET, type ConnectionPrefs, type ToyInjected, useToy, ToyButton } from './toy-button.tsx'
export { ROOT_CLASS, TOY_CSS } from './panel-styles.ts'
export { MotionFineControls } from './panel-fields.tsx'

/** 首次授权。建议起步值：行程 0–50，速度上限 300。暂停快捷键默认不设，这里推荐用户勾选设好。 */
export function Consent({ controller, close, accept }: { controller: ToyController; close: () => void; accept: () => void }) {
  const toy = useToy(controller)
  const [recommended, setRecommended] = useState(true)
  const [pauseKey, setPauseKey] = useState(false)
  const [error, setError] = useState('')
  const confirm = async () => {
    const settings = toy.settings
    if (settings === undefined) { setError(toy.loadError || '设置还没读到，请稍后再试'); return }
    const motion: MotionConfig = recommended
      ? { ...settings.motion, minPosition: 0, maxPosition: 50, maxSpeed: 300, speedBreakpoints: [100, 200] }
      : settings.motion
    try {
      const hotkey = pauseKey && settings.resumeHotkey !== RECOMMENDED_HOTKEY ? RECOMMENDED_HOTKEY : settings.hotkey
      await controller.grant(motion, hotkey, settings)
      accept()
    } catch (reason) {
      setError(`保存失败：${messageOf(reason)}`)
    }
  }
  return <Modal open onClose={close} title="首次联动授权" headless className={`${ROOT_CLASS} tb-window`}>
    <div className="tb-header"><h2>首次联动授权</h2></div>
    <div className="tb-scroll">
      <p>授权后，你将把设备控制权交给 AI，使用风险由你自行承担。请提前设置好行程范围和速度上限，需要停止时请使用暂停按钮或快捷键。</p>
      <SwitchRow label="使用建议起步值：行程 0–50，速度上限 300" title="之后可以按体验逐步放大"
        checked={recommended} onChange={setRecommended} />
      {toy.settings?.hotkey === NO_HOTKEY && <SwitchRow label={`设置暂停快捷键 ${hotkeyLabel(RECOMMENDED_HOTKEY)}（推荐）`}
        title="已经用 ServeUCentral 等外部急停时不用设" checked={pauseKey} onChange={setPauseKey} />}
      {error !== '' && <p className="tb-error" role="alert">{error}</p>}
    </div>
    <div className="tb-footer qq-settings-actions">
      <Button variant="outline" onClick={close}>暂不开启</Button>
      <Button variant="primary" disabled={toy.busy} onClick={() => { void confirm() }}>同意授权并设置</Button>
    </div>
  </Modal>
}

interface PanelProps {
  readonly embedded?: boolean
  readonly afterReplySettings?: ReactNode
  readonly onDirty?: (dirty: boolean) => void
  readonly onBusy?: (busy: boolean) => void
  readonly controller: ToyController
  readonly close: () => void
}

let panelMemorySequence = 0
interface PanelMemory { id: number; generation: number; base: Draft; draft: Draft; inputs: Map<string, string>; status: string }
const panelMemories = new WeakMap<ToyController, PanelMemory>()

export function ToyPanel({ controller, close, embedded = false, afterReplySettings, onDirty, onBusy }: PanelProps) {
  const toy = useToy(controller)
  const memory = useRef(panelMemories.get(controller))
  if (memory.current?.generation !== controller.settingsDraftGeneration) memory.current = undefined
  if (!memory.current && toy.settings) {
    const base = draftOf(toy.settings, toy.actionLibrary)
    memory.current = { id: ++panelMemorySequence, generation: controller.settingsDraftGeneration, base, draft: base, inputs: new Map(), status: '' }
    panelMemories.set(controller, memory.current)
  }
  const [, render] = useState(0)
  useEffect(() => {
    const discard = () => {
      panelMemories.delete(controller)
      memory.current = undefined
      render(n => n + 1)
      onDirty?.(false)
    }
    window.addEventListener('qqbot:discard-settings-drafts', discard)
    return () => window.removeEventListener('qqbot:discard-settings-drafts', discard)
  }, [controller, onDirty])
  const [saving, setSaving] = useState(0)
  const [editorOpen, setEditorOpen] = useState(false)
  const state = memory.current
  const draft = state?.draft
  const changed = () => { render(n => n + 1); onDirty?.(true) }
  const dirty = state !== undefined && (JSON.stringify(state.base) !== JSON.stringify(state.draft) || state.inputs.size > 0)
  useEffect(() => { onDirty?.(dirty || editorOpen) }, [dirty, editorOpen, onDirty])
  useEffect(() => { onBusy?.(saving > 0); return () => { onBusy?.(false) } }, [saving, onBusy])
  useEffect(() => () => { onDirty?.(false) }, [onDirty])
  useEffect(() => {
    if (!toy.settings || !state) return
    const next = draftOf(toy.settings, toy.actionLibrary)
    try { state.draft = mergeSettings(state.base, state.draft, next, true) }
    catch (error) { state.status = messageOf(error); render(n => n + 1); return }
    state.draft = { ...state.draft, actionLibrary: toy.actionLibrary }
    state.base = next
    render(n => n + 1)
  }, [toy.settings, toy.actionLibrary, state])
  const submit = async (before: Draft, after: Draft) => {
    if (!state) return
    const problem = problemOf(after)
    if (problem) { state.status = problem; changed(); return }
    setSaving(n => n + 1)
    state.status = ''
    try {
      await controller.updateSettings(latest => mergeSettings(settingsOf(latest, before), settingsOf(latest, after), latest, true))
      state.status = ''
    } catch (error) { state.status = `保存失败：${messageOf(error)}` }
    finally { setSaving(n => n - 1); render(n => n + 1) }
  }
  const edit = (patch: Partial<Draft>) => {
    if (!state) return
    const before = state.draft
    const next = { ...before, ...patch }
    state.draft = next
    changed()
    if (!('behavior' in patch)) void submit(before, next)
  }
  const retry = () => {
    if (state) void submit(state.base, { ...state.draft, behavior: state.base.behavior })
  }
  const revoke = async () => {
    setSaving(n => n + 1)
    try { await controller.revoke(); close() }
    catch { /* 控制器保存撤销失败状态，供设置页和右栏重试。 */ }
    finally { setSaving(n => n - 1) }
  }
  const problem = draft ? problemOf(draft) : ''
  const pending = state && JSON.stringify({ ...state.base, behavior: '' }) !== JSON.stringify({ ...state.draft, behavior: '' })
  const footerStatus = saving > 0 ? '保存中…' : problem || (state?.status.startsWith('保存失败') ? state.status : '')
    || (state?.inputs.size ? '有未完成的输入' : dirty ? '有未保存的修改' : state?.status || '')
  const content = <>
    {!embedded && <div className="tb-header"><h2>联动设置</h2>
      <Button variant="outline" size="sm" disabled={saving > 0} onClick={close} aria-label="关闭联动设置">关闭</Button></div>}
    <div className="tb-scroll">
      {!draft || !state ? <p className="tb-error">{toy.loadError || '正在读取设置…'}</p>
        : <InputMemory.Provider value={{ inputs: state.inputs, changed }}><fieldset key={state.id} className="tb-draft">
          <MotionSection draft={draft} edit={edit} fine={false} controller={controller} onEditorOpen={setEditorOpen} />
          <MotionSection draft={draft} edit={edit} fine controller={controller} onEditorOpen={setEditorOpen} />
          <Section title="回复结束后" heading={false}>
            <AutoStopSection draft={draft} edit={edit} />
            {afterReplySettings}
          </Section>
          <StopSection draft={draft} edit={edit} />
          <SafetyWordsSection draft={draft} edit={edit} />
          <BehaviorSection draft={draft} edit={edit} saving={saving > 0} dirty={draft.behavior !== state.base.behavior}
            save={behavior => { edit({ behavior }); void submit(state.base, { ...state.base, behavior }) }}
            cancel={() => { state.draft = { ...state.draft, behavior: state.base.behavior }; state.status = ''; changed() }} />
          <AuthorizationSection toy={toy} saving={saving > 0 || dirty} revoke={() => { void revoke() }} />
        </fieldset></InputMemory.Provider>}
    </div>
    {(footerStatus || pending) && <div className="tb-footer qq-settings-actions">
      <span className="tb-footer-status qq-settings-status" role="status" data-error={problem !== '' || state?.status.startsWith('保存失败') || undefined}>
        {footerStatus}
      </span>
      {pending && !problem && <Button variant="outline" disabled={saving > 0} onClick={retry}>重试</Button>}
    </div>}
  </>
  return embedded ? <div className={`${ROOT_CLASS} qq-settings-scope tb-embedded`}>{content}</div>
    : <Modal open onClose={close} title="联动设置" headless className={`${ROOT_CLASS} qq-settings-scope tb-window tb-panel`}>{content}</Modal>
}

function AuthorizationSection({ toy, saving, revoke }: {
  toy: ToySnapshot
  saving: boolean; revoke: () => void
}) {
  const phase = toy.transport.phase
  const hardware = toy.transport.hardware
  return <Section title="设备授权" heading={false}>
    <div className="tb-compact-row">
    {hardware !== undefined && <p className="tb-hint">机内行程 {hardware.minPosition}–{hardware.maxPosition}，速度上限 {hardware.maxSpeed} unit/s</p>}
    <div className="tb-row qq-settings-row"><Button variant="outline" size="sm" disabled={saving || toy.busy} onClick={revoke}>{toy.revokeFailed ? '重试撤销' : '撤回授权'}</Button></div>
    {(toy.transport.error !== '' || (phase !== 'ready' && toy.transport.message !== '')) && <p className="tb-hint" role="status" data-error={toy.transport.error !== '' || undefined}>
      {toy.transport.error || toy.transport.message}
    </p>}
      {toy.revokeFailed
      ? <p className="tb-error" role="alert"><strong>撤销未保存</strong><br />{REVOKE_DETAIL}</p>
      : toy.notice !== '' && <p className="tb-hint" role="status">{toy.notice}</p>}
    </div>
  </Section>
}
