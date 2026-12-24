import { ImageSettingsPage } from './image-settings.tsx'
/**
 * 角色、破限预设、界面和语音设置编辑器。统一在 `shell.overlay` 的独立弹窗里编辑；
 * 选中 DSH 设置侧栏的"QQ Bot"即跳转，角色菜单和提示词查看器可直接定位到对应条目。
 * 角色和预设来自 host 的 LIBRARY_PATH，保存后下一条消息起生效；界面设置和头像见 ui-editor.tsx，语音见 voice-editor.tsx。
 */

import { UpdateButton, UpdateSettings } from './update-settings.tsx'
import { writeHeaders } from './cleanup-epoch.ts'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button, Modal, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import { LIBRARY_PATH, type LibraryAction, type LibraryPresetDraft, type LibraryRoleDraft, type LibraryView } from '../library-types.ts'
import { UiForm } from './ui-editor.tsx'
import type { UiState } from './ui-state.ts'
import { VoicePage } from './voice-editor.tsx'
import type { VoiceState } from './voice-state.ts'
import type { PhoneGuide } from './phone-guide.ts'
import type { MemeGuide } from './meme-guide.ts'
import type { ImageGuide } from './image-guide.ts'
import { ActionDialog } from './action-dialog.tsx'
import { UiExtensionFields, type UiExtensions } from './ui-extensions.tsx'
import { DataSettings } from './data-settings.tsx'
import type { MaintenanceClient } from './maintenance.ts'
import { ConfigImport } from './config-import.tsx'
import { PhoneSettings } from './phone-settings.tsx'
import { type DynamicsContext } from './dynamics-editor.tsx'
import { EDITOR_CLASS } from './library-editor-styles.ts'
import { messageOf } from './library-editor-fields.tsx'
import { PresetForm } from './preset-form.tsx'
import { RoleForm } from './role-form.tsx'

export { EDITOR_CLASS, EDITOR_CSS } from './library-editor-styles.ts'

type EditorTab = 'roles' | 'presets' | 'ui' | 'image' | 'voice' | 'toy' | 'reply' | 'phone' | 'data' | 'update'

/** 打开编辑器时要定位到的条目；id 为空时选第一个，角色库为空则留白。 */
export interface EditorTarget {
  readonly tab: EditorTab
  readonly sessionId?: string | undefined
  readonly id?: string
  readonly focusProactivity?: boolean
}

export type OpenEditor = (target: EditorTarget) => void

async function request(action?: LibraryAction, signal?: AbortSignal): Promise<LibraryView> {
  // 相对路径：DSH 可能挂在子路径下（与提示词查看器一致）。
  const init: RequestInit = action === undefined
    ? { cache: 'no-store' }
    : { method: 'POST', cache: 'no-store', headers: writeHeaders(), body: JSON.stringify(action) }
  if (signal !== undefined) init.signal = signal
  const response = await fetch(LIBRARY_PATH.slice(1), init)
  const body = await response.json().catch(() => undefined) as (LibraryView & { message?: string }) | undefined
  if (!response.ok) throw new Error(body?.message ?? `请求失败（${response.status}）`)
  return body as LibraryView
}

const BLANK_ROLE: LibraryRoleDraft = { name: '', description: '', persona: '' }
const BLANK_PRESET: LibraryPresetDraft = { name: '', head: '', mid: '', tail: '' }

/** 列表里选中的条目：已有条目的 id，或一份还没保存的新条目。 */
type Selection<T> = { readonly id: string } | { readonly draft: T }

/** 编辑器内容和关闭前的检查：有未保存的改动时，guard 先显示确认，确认后才执行。 */
function useLibraryEditor(target: EditorTarget, ui: UiState, voice: VoiceState, extensions?: UiExtensions, memeGuide?: MemeGuide, maintenance?: MaintenanceClient, phoneGuide?: PhoneGuide, dynamicsContext?: DynamicsContext, imageGuide?: ImageGuide): { readonly guard: (next: () => void) => void; readonly content: ReactNode } {
  const dataVersion = useSyncExternalStore(maintenance?.subscribe ?? NO_SUBSCRIBE, maintenance?.getDataVersion ?? ZERO)
  const seenVersion = useRef(dataVersion)
  const [view, setView] = useState<LibraryView | undefined>()
  const [loadError, setLoadError] = useState<string | undefined>()
  const [actionError, setActionError] = useState<{ message: string; removing: boolean }>()
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const [voiceBusy, setVoiceBusy] = useState(false)
  const [uiBusy, setUiBusy] = useState(false)
  const [tab, setTab] = useState<EditorTab>(target.tab)
  const [focusProactivity, setFocusProactivity] = useState(target.focusProactivity === true)
  const [presetSel, setPresetSel] = useState<Selection<LibraryPresetDraft> | undefined>(target.tab === 'presets' && target.id !== undefined ? { id: target.id } : undefined)
  useEffect(() => {
    document.querySelector('.dsh-qqbot-library .ql-tabs [aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [tab])
  const [roleSel, setRoleSel] = useState<Selection<LibraryRoleDraft> | undefined>(
    target.tab === 'roles' && target.id !== undefined ? { id: target.id } : undefined)
  // 有未保存的改动时，切换和关闭要先确认。pending 是确认后要做的事。
  const [dirty, setDirty] = useState(false)
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty || busy || uiBusy || voiceBusy) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, busy, uiBusy, voiceBusy])
  const [pending, setPending] = useState<(() => void) | undefined>()
  const [importOpen, setImportOpen] = useState(false)
  const [importNotice, setImportNotice] = useState('')
  // 保存后加一，表单换 key 重新挂载，读到服务端规范化后的内容。
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (seenVersion.current === dataVersion) return
    seenVersion.current = dataVersion
    window.dispatchEvent(new Event('qqbot:discard-settings-drafts'))
    setDirty(false); setPending(undefined); setImportOpen(false); setImportNotice('')
    setRoleSel(undefined); setPresetSel(undefined); setActionError(undefined); setLoadError(undefined)
    setTab('data'); setRevision(n => n + 1); setView(undefined)
  }, [dataVersion])

  useEffect(() => {
    const abort = new AbortController()
    request(undefined, abort.signal).then(next => { if (!abort.signal.aborted) setView(next) }, (error: unknown) => { if (!abort.signal.aborted) setLoadError(messageOf(error)) })
    return () => { abort.abort() }
  }, [tab, dataVersion])

  const run = useCallback(async (action: LibraryAction, onError?: (message: string) => void): Promise<LibraryView | undefined> => {
    if (submitting.current) return undefined
    submitting.current = true
    setBusy(true)
    setActionError(undefined)
    try {
      const next = await request(action)
      if (seenVersion.current !== dataVersion) return undefined
      setView(next)
      // 名称变了头像首字跟着变，删了角色要去掉头像，改了默认角色时还没开始的会话跟着变：让各会话重读当前角色。
      if (action.action === 'role.save' || action.action === 'role.meme-prompt.save' || action.action === 'role.proactivity-text.save'
        || action.action === 'role.memory.save' || action.action === 'role.memory.consolidate'
        || action.action === 'role.remove' || action.action === 'role.default') ui.forgetRoles()
      return next
    } catch (error) {
      if (onError) onError(messageOf(error))
      else setActionError({ message: messageOf(error), removing: action.action === 'role.remove' || action.action === 'preset.remove' })
      return undefined
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }, [ui, dataVersion])

  const guard = (next: () => void) => {
    if (submitting.current || voiceBusy || uiBusy || pending !== undefined || importOpen) return
    if (dirty) setPending(() => next)
    else next()
  }
  const go = (next: () => void) => { guard(() => { setDirty(false); setActionError(undefined); setRevision(n => n + 1); next() }) }
  const saved = (select: () => void) => { setDirty(false); select(); setRevision(n => n + 1) }

  const body = (() => {
    if (loadError !== undefined) return <div className="ql-state ql-warn">{loadError}</div>
    if (view === undefined) return <div className="ql-empty">加载中…</div>
    const formProps = { view, ui, voice, memeGuide, dynamicsContext, busy: busy || uiBusy, saveStatus: dirty ? '有未保存的修改' : '', onBusy: setUiBusy, onDirty: setDirty, run,
      removeError: actionError?.removing === true ? actionError.message : undefined,
      clearError: () => { setActionError(undefined) } }
    if (tab === 'data') return <DataSettings readLibrary={() => request()} maintenance={maintenance} onBusy={setUiBusy} onImport={() => { setImportNotice(''); setImportOpen(true) }} />
    if (tab === 'update') return <UpdateSettings />
    if (tab === 'phone') return <PhoneSettings onBusy={setUiBusy} onDirty={setDirty} guide={phoneGuide} />
    if (tab === 'toy' || tab === 'reply') return <div className="ql-main">{extensions && <UiExtensionFields extensions={extensions} page={tab} onBusy={setUiBusy} onDirty={setDirty}
      {...tab === 'toy' ? { onOpenRoleProactivity: () => { go(() => { setFocusProactivity(true); setTab('roles') }) } } : {}} />}</div>
    if (tab === 'ui') return <div className="ql-main"><UiForm ui={ui} onBusy={setUiBusy} onDirty={setDirty} exampleRole={view.roles[0]} extensions={extensions} /></div>
    if (tab === 'image') return <ImageSettingsPage roles={view.roles} ui={ui} guide={imageGuide} onBusy={setUiBusy} onDirty={setDirty} />
    if (tab === 'voice') return <VoicePage voice={voice} roles={view.roles} onDirty={setDirty} onBusy={setVoiceBusy} guard={guard}
      onAssignVoice={async (id, voiceId) => {
        // 绑定前重读角色，避免用打开语音页时的旧正文覆盖文件中的新改动。
        const latest = await request()
        const role = latest.roles.find(role => role.id === id)
        if (role === undefined) throw new Error('这个角色已被删除，请重新打开设置。')
        const next = await request({ action: 'role.save', create: false, role: { ...role, voice: voiceId } })
        setView(next)
        ui.forgetRoles()
      }}
      onOpenRole={(id) => { go(() => { setRoleSel(id === undefined ? undefined : { id }); setTab('roles') }) }} />
    if (tab === 'presets') {
      const selected = presetSel ?? { id: view.currentPreset }
      const preset = 'id' in selected ? view.presets.find(p => p.id === selected.id) : undefined
      return <div className="ql-main">
        <div className="ql-list">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => { go(() => { setPresetSel({ draft: BLANK_PRESET }); setDirty(true) }) }}>新建预设</Button>
          {view.presets.map(p => <button key={p.id} type="button" className="ql-row" disabled={busy} aria-current={preset?.id === p.id}
            onClick={() => { if (preset?.id !== p.id) go(() => { setPresetSel({ id: p.id }) }) }}>
            <span className="ql-name">{p.name}</span>{view.currentPreset === p.id && <Tag tone="neutral">使用中</Tag>}
          </button>)}
        </div>
        {'id' in selected && preset === undefined ? <div className="ql-empty">这份预设已被删除。</div>
          : <PresetForm key={`${preset?.id ?? 'new'}:${revision}`} {...formProps} preset={preset}
            template={'draft' in selected ? selected.draft : BLANK_PRESET}
            onSaved={id => { saved(() => { setPresetSel({ id }) }) }}
            onRemoved={() => { saved(() => { setPresetSel(undefined) }) }}
            onCancel={() => { go(() => { setPresetSel(undefined) }) }}
            onCopy={draft => { go(() => { setPresetSel({ draft }); setDirty(true) }) }} />}
      </div>
    }
    if (tab === 'roles') {
      const selected = roleSel ?? (view.roles[0] === undefined ? undefined : { id: view.roles[0].id })
      const role = selected !== undefined && 'id' in selected ? view.roles.find(r => r.id === selected.id) : undefined
      return <div className="ql-main">
        <div className="ql-list">
          <Button size="sm" variant="outline" onClick={() => { go(() => { setRoleSel({ draft: BLANK_ROLE }) }) }}>新建角色</Button>
          {view.roles.length === 0 && <div className="ql-empty">角色库是空的</div>}
          {view.roles.map(r => <button key={r.id} type="button" className="ql-row" aria-current={role?.id === r.id}
            onClick={() => { if (role?.id !== r.id) go(() => { setRoleSel({ id: r.id }) }) }}>
            <span className="ql-name">{r.name}</span>
            {view.defaultRole === r.id && <Tag tone="neutral">默认</Tag>}
          </button>)}
        </div>
        {selected === undefined ? <div className="ql-empty-pane" /> : 'id' in selected && role === undefined
          ? <div className="ql-empty">这个角色已经不在角色库里，可能已在文件里删除。</div>
          : <RoleForm key={`${role?.id ?? 'new'}:${revision}`} {...formProps} role={role}
            focusProactivity={focusProactivity}
            template={'draft' in selected ? selected.draft : BLANK_ROLE}
            onSaved={(id) => { saved(() => { setRoleSel({ id }) }) }}
            onRemoved={() => { saved(() => { setRoleSel(undefined) }) }}
            onCancel={() => { go(() => { setRoleSel(undefined) }) }}
            onManageVoices={() => { go(() => { setTab('voice') }) }} /> }
      </div>
    }
    return null
  })()

  const content = <div className="ql-body">
      <header className="ql-heading"><h2>QQ Bot 设置</h2><UpdateButton active={tab === 'update'} onClick={() => go(() => setTab('update'))} /></header>
      <nav className="ql-tabs" aria-label="QQ Bot 设置">
        {([['roles', '角色'], ['presets', '预设'], ['reply', '聊天辅助'], ['ui', '界面'], ['voice', '语音'], ['image', '画图'], ['toy', '联动设备'], ['phone', '手机'], ['data', '数据']] as const).map(([key, label]) =>
          <Button key={key} size="sm" variant={tab === key ? 'outline' : 'ghost'}
            aria-current={tab === key ? 'page' : undefined}
            onClick={() => { if (tab !== key) go(() => { setTab(key) }) }}>{label}</Button>)}
        {extensions && <UiExtensionFields extensions={extensions} page="promotion" onBusy={setUiBusy} />}
      </nav>
      {importNotice && <div className="ql-state" role="status">{importNotice}</div>}
      <div className="ql-page">{body}</div>
      {importOpen && <ConfigImport onClose={() => { setImportOpen(false) }} onImported={(next, result) => {
        setView(next)
        ui.forgetRoles()
        setRevision(n => n + 1)
        setImportOpen(false)
        setImportNotice(`已导入 ${result.presets} 份预设、${result.roles} 个角色，更新 ${result.updated ?? 0} 个角色，跳过 ${result.skipped} 项${result.image ? '，已应用全局画图配置' : ''}`)
      }} />}
      {pending !== undefined && <ActionDialog title="放弃未保存的改动？" cancelLabel="继续编辑" confirmLabel="放弃改动"
        onCancel={() => { setPending(undefined) }}
        onConfirm={() => {
          const next = pending
          window.dispatchEvent(new Event('qqbot:discard-settings-drafts'))
          setPending(undefined); setDirty(false); next()
        }}>
        还有未保存的改动，放弃后无法恢复。
      </ActionDialog>}
      {actionError !== undefined && !actionError.removing && <ActionDialog title="操作未完成" cancelLabel="知道了" onCancel={() => { setActionError(undefined) }}>
        {actionError.message}
      </ActionDialog>}
    </div>
  return { guard, content }
}

function LibraryDialog({ target, ui, voice, onClose, extensions, memeGuide, maintenance, phoneGuide, imageGuide, dynamicsContext }: {
  readonly dynamicsContext?: DynamicsContext | undefined
  readonly target: EditorTarget; readonly ui: UiState; readonly voice: VoiceState; readonly onClose: () => void; readonly extensions?: UiExtensions | undefined; readonly memeGuide?: MemeGuide | undefined; readonly maintenance?: MaintenanceClient | undefined; readonly phoneGuide?: PhoneGuide | undefined; readonly imageGuide?: ImageGuide | undefined
}) {
  const { guard, content } = useLibraryEditor(target, ui, voice, extensions, memeGuide, maintenance, phoneGuide,
    dynamicsContext === undefined ? undefined : { ...dynamicsContext, current:target.sessionId }, imageGuide)
  return <Modal open onClose={() => { guard(onClose) }} title="QQ Bot 设置" headless className={EDITOR_CLASS}>
    <div className="ql-dialog-layout"><Button className="ql-close" size="sm" variant="ghost" aria-label="关闭" onClick={() => guard(onClose)}>×</Button>{content}</div>
  </Modal>
}

export interface LibrarySettingsInjected {
  readonly openEditor: OpenEditor
}

/** 选中设置侧栏 QQ Bot 时即挂载：关闭宿主设置，再打开独立编辑器，不渲染中间页面。 */
export function LibrarySettingsSection({ close, openEditor }: PropsRuntime<'settings.section'> & InjectFace<LibrarySettingsInjected>) {
  const opened = useRef(false)
  useEffect(() => {
    if (opened.current) return
    opened.current = true
    close()
    openEditor(ROLES)
  }, [close, openEditor])
  return null
}

const ROLES: EditorTarget = { tab: 'roles' }

export interface LibraryEditorInjected {
  readonly dynamicsContext?: DynamicsContext | undefined
  readonly hooks: { readonly editorTarget: SnapshotStore<EditorTarget | null> }
  readonly closeEditor: () => void
  readonly ui: UiState
  readonly voice: VoiceState
  readonly memeGuide?: MemeGuide | undefined
  readonly extensions?: UiExtensions
  readonly maintenance?: MaintenanceClient
  readonly phoneGuide?: PhoneGuide | undefined
  readonly imageGuide?: ImageGuide | undefined
}

const NO_SUBSCRIBE = () => () => {}
const ZERO = () => 0

/** `shell.overlay` 里的常驻组件：没有打开时什么也不渲染。target 变化时换 key，重新加载。 */
export function LibraryEditorHost({ useEditorTarget, closeEditor, ui, voice, extensions, memeGuide, maintenance, phoneGuide, imageGuide, dynamicsContext }: InjectFace<LibraryEditorInjected>) {
  const target = useEditorTarget(state => state)
  if (target === null) return null
  return <LibraryDialog key={`${target.tab}:${target.id ?? ''}:${target.focusProactivity === true}`} target={target} ui={ui} voice={voice} extensions={extensions} memeGuide={memeGuide} maintenance={maintenance} phoneGuide={phoneGuide} imageGuide={imageGuide} dynamicsContext={dynamicsContext} onClose={closeEditor} />
}
