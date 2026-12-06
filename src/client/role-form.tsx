import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { MEME_PROMPT_LIMIT, MOTION_RANGE_LABELS, MOTION_RANGES, type LibraryAction, type LibraryRole, type LibraryRoleDraft } from '../library-types.ts'
import { RoleAvatarField } from './ui-editor.tsx'
import { RoleVoiceField } from './voice-editor.tsx'
import { RoleTextEditor } from './role-text-editor.tsx'
import { MemeFields, MemeFrequencyField } from './meme-fields.tsx'
import { MemeHelp } from './meme-help.tsx'
import { ActionDialog } from './action-dialog.tsx'
import { RoleProactivitySelect, RoleToyPrompts, useToyActionNames } from './role-toy-prompts.tsx'
import { MEMORY_LIMIT, MEMORY_SECTIONS } from '../memory-format.ts'
import { DynamicsEditor, dynamicsDraft, dynamicsPatch } from './dynamics-editor.tsx'
import { EDITOR_CLASS } from './library-editor-styles.ts'
import { messageOf, Field, type FormProps } from './library-editor-fields.tsx'

/** 多选一组复选框。value 按 choices 的顺序；一个都不选时传 undefined。 */
function ChoiceField<T extends string>({ label, hint, choices, labels, value, onChange }: {
  readonly label: string; readonly hint?: string; readonly choices: readonly T[]; readonly labels: Record<T, string>
  readonly value: readonly T[] | undefined; readonly onChange: (value: readonly T[] | undefined) => void
}) {
  const selected = new Set(value)
  return <div className="ql-field ql-inline">
    <span title={hint}>{label}</span>
    <div className="ql-actions qq-settings-actions">
      {choices.map(choice => <label key={choice} className="ql-toggle">
        <input type="checkbox" checked={selected.has(choice)} onChange={(event) => {
          const next = choices.filter(c => c === choice ? event.target.checked : selected.has(c))
          onChange(next.length === 0 ? undefined : next)
        }} />
        <span>{labels[choice]}</span>
      </label>)}
    </div>
  </div>
}

/** 新建成功后切换条目；已有角色保存保留其他独立编辑区的草稿。 */
export function RoleForm({ view, ui, voice, memeGuide, busy, saveStatus, removeError, clearError, onBusy, onDirty, run, role, template, onSaved, onRemoved, onManageVoices, onCancel, dynamicsContext, focusProactivity = false }: FormProps & {
  readonly role: LibraryRole | undefined
  readonly template: LibraryRoleDraft
  readonly onSaved: (id: string) => void
  readonly onRemoved: () => void
  readonly onManageVoices: () => void
  readonly onCancel: () => void
  readonly focusProactivity?: boolean
}) {
  const create = role === undefined
  const toySection = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (!focusProactivity || toySection.current === null) return
    toySection.current.open = true
    toySection.current.scrollIntoView({ block: 'start' })
  }, [focusProactivity])
  const [roleDirty, setRoleDirty] = useState(false)
  const [textDirty, setTextDirty] = useState({ meme: false, memory: false, toy: false, dynamics: false })
  const markDynamics = useCallback((dynamics: boolean) => setTextDirty(d => d.dynamics === dynamics ? d : { ...d, dynamics }), [])
  const markMeme = useCallback((meme: boolean) => setTextDirty(d => d.meme === meme ? d : { ...d, meme }), [])
  const markMemory = useCallback((memory: boolean) => setTextDirty(d => d.memory === memory ? d : { ...d, memory }), [])
  const markToy = useCallback((toy: boolean) => setTextDirty(d => d.toy === toy ? d : { ...d, toy }), [])
  useEffect(() => { onDirty(roleDirty || Object.values(textDirty).some(Boolean)) }, [roleDirty, textDirty, onDirty])
  const libraryActions = useToyActionNames()
  const [draft, setDraft] = useState<LibraryRoleDraft>(() => ({
    ...role ?? template,
  }))
  const [dynamicEdit, setDynamicEdit] = useState(() => dynamicsDraft((role ?? template).dynamics))
  const [dynamicBase, setDynamicBase] = useState(role?.dynamicsRevision)
  const [dynamicError, setDynamicError] = useState<string>()
  const [resetDynamics, setResetDynamics] = useState<{ persona: string }>()
  // 角色卡里已有、动作库里已没有的名称也列出来，方便取消勾选。
  const actionChoices = [...libraryActions, ...(draft.motionActions ?? []).filter(name => !libraryActions.includes(name))]
  const [confirming, setConfirming] = useState(false)
  const [memeOpen, setMemeOpen] = useState(false)
  const [personaEditor, setPersonaEditor] = useState<{ text: string; dirtyBefore: boolean }>()
  const [discardPersona, setDiscardPersona] = useState(false)
  const leavePersona = () => {
    if (busy || personaEditor === undefined) return
    setRoleDirty(personaEditor.dirtyBefore)
    setDiscardPersona(false)
    setPersonaEditor(undefined)
  }
  const closePersona = () => {
    if (busy || personaEditor === undefined || discardPersona) return
    if (personaEditor.text !== draft.persona) setDiscardPersona(true)
    else leavePersona()
  }
  const edit = (patch: Partial<LibraryRoleDraft>) => { setDraft(d => ({ ...d, ...patch })); setRoleDirty(true) }
  const save = async (persona = draft.persona, reset = false) => {
    // 新建时 id 由服务端生成，从返回值里拿。
    let payload: LibraryRoleDraft
    try {
      const { dynamics: existing, ...staticDraft } = draft
      payload = { ...staticDraft, persona, ...(create && !dynamicEdit.touched && existing ? { dynamics: existing } : {}),
        ...dynamicsPatch(dynamicEdit, dynamicBase), ...(reset ? { resetDynamics: true } : {}) }
    } catch (reason) { setDynamicError(messageOf(reason)); return }
    setDynamicError(undefined)
    const next = await run({ action: 'role.save', create, role: payload }, message => {
      if (!reset && /需要重置/.test(message)) setResetDynamics({ persona })
      else setDynamicError(message)
    })
    if (next?.saved === undefined) return
    if (create) onSaved(next.saved)
    else {
      const savedRole = next.roles.find(r => r.id === next.saved)
      if (savedRole) { setDraft(savedRole); setDynamicEdit(dynamicsDraft(savedRole.dynamics)); setDynamicBase(savedRole.dynamicsRevision) }
      setRoleDirty(false); setPersonaEditor(undefined)
    }
    setResetDynamics(undefined)
  }
  const syncText = (key: 'memePrompt' | 'proactivityTexts' | 'memory', savedRole: LibraryRole) => {
    setDraft(current => {
      const { [key]: _, ...rest } = current
      const value = savedRole[key]
      return { ...rest, ...value === undefined ? {} : { [key]: value } }
    })
  }
  const saveText = async (action: LibraryAction, key: 'memePrompt' | 'proactivityTexts' | 'memory', creation: LibraryRoleDraft) => {
    let failure: string | undefined
    const next = await run(create ? { action: 'role.save', create: true, role: { ...creation, ...dynamicsPatch(dynamicEdit) } } : action, message => { failure = message })
    if (failure !== undefined) throw new Error(failure)
    const savedRole = next?.roles.find(r => r.id === next.saved)
    if (savedRole) {
      if (create) onSaved(savedRole.id)
      else syncText(key, savedRole)
    }
    return savedRole
  }
  const [consolidating, setConsolidating] = useState(false)
  const consolidate = async () => {
    if (role === undefined) return
    setConsolidating(true)
    const next = await run({ action: 'role.memory.consolidate', id: role.id })
    setConsolidating(false)
    const savedRole = next?.roles.find(r => r.id === role.id)
    if (savedRole) syncText('memory', savedRole)
  }
  const isDefault = !create && view.defaultRole === role.id

  return <fieldset className="ql-form ql-editor" disabled={busy}>
    <div className="ql-fields">
    <div className="ql-role-identity"><div className="ql-identity">
      <Field label="名称">
        <input value={draft.name} data-modal-autofocus={create ? '' : undefined} onChange={(event) => { edit({ name: event.target.value }) }} />
      </Field>
    </div>
    <RoleAvatarField ui={ui} role={role} name={draft.name} onBusy={onBusy}>
    {!create && <Button className="ql-role-default" size="sm" variant="outline" disabled={busy}
      title={isDefault ? '取消新 QQ 会话的默认角色' : '设为新 QQ 会话的默认角色'} aria-pressed={isDefault}
      onClick={() => { void run(isDefault ? { action: 'role.default' } : { action: 'role.default', id: role.id }) }}>
      {isDefault ? '取消默认' : '设为默认角色'}
    </Button>}</RoleAvatarField></div>
    <Field label="角色设定" hint="设定、性格、说话方式、示例对话；共用规则写在预设里">
      <button type="button" className="ql-persona-preview" aria-label="编辑角色设定" aria-haspopup="dialog"
        onClick={() => { setPersonaEditor({ text: draft.persona, dirtyBefore: roleDirty }) }}>
        <span>{draft.persona || '点击编辑角色设定'}</span>
      </button>
    </Field>
    <DynamicsEditor value={dynamicEdit} disabled={busy} error={dynamicError ?? role?.dynamicsError}
      roleId={role?.id} context={dynamicsContext} onPendingChange={markDynamics}
      onChange={value => { setDynamicEdit(value); setDynamicError(undefined); setRoleDirty(true) }} />
      <details className="ql-group ql-meme-group qq-settings-fold" onToggle={event => { if (event.target === event.currentTarget) setMemeOpen(event.currentTarget.open) }}>
        <summary><strong>表情包</strong></summary>
        <div className="ql-group-body">
          <div className="ql-actions">
            {view.features.meme && <MemeFrequencyField draft={draft} onChange={next => { setDraft(next); setRoleDirty(true) }} />}
            <MemeHelp guide={memeGuide} disabled={busy || saveStatus !== ''} onBusy={onBusy} />
          </div>
          {!view.features.meme && <div className="ql-note">需要先安装并启用 dsh-meme。</div>}
          {view.features.meme && <MemeFields draft={draft} active={memeOpen} available={view.features.meme}
            onChange={next => { setDraft(next); setRoleDirty(true) }} promptEditor={<RoleTextEditor label="补充提示词"
              value={role?.memePrompt ?? template.memePrompt ?? ''} disabled={busy} maxLength={MEME_PROMPT_LIMIT} clear create={create}
              onDirty={markMeme} onDraft={create ? prompt => { setDraft(d => ({ ...d, memePrompt: prompt })) } : undefined}
              onSave={async prompt => {
                const savedRole = await saveText({ action: 'role.meme-prompt.save', id: role?.id ?? '', prompt }, 'memePrompt', { ...draft, memePrompt: prompt })
                return savedRole === undefined ? undefined : savedRole.memePrompt ?? ''
              }} />} />}
        </div>
      </details>
    <details className="ql-group qq-settings-fold"><summary><strong>记忆</strong></summary>
      <div className="ql-group-body">
        <RoleTextEditor label="跨会话记忆" value={role?.memory ?? template.memory ?? ''} disabled={busy} fold={false}
          maxLength={MEMORY_LIMIT} placeholder={MEMORY_SECTIONS.map(s => `## ${s.title}`).join('\n')} create={create}
          onDirty={markMemory} onDraft={create ? memory => { setDraft(d => ({ ...d, memory })) } : undefined}
          onSave={async memory => (await saveText({ action: 'role.memory.save', id: role?.id ?? '', memory }, 'memory', { ...draft, memory }))?.memory}
          actions={!create && <Button size="sm" variant="outline" disabled={busy || textDirty.memory}
            title={textDirty.memory ? '先保存对记忆的修改' : '总结最近和这个角色的聊天'}
            onClick={() => { void consolidate() }}>{consolidating ? '总结中…' : '从最近对话总结记忆'}</Button>} />
      </div>
    </details>
    <details className="ql-group qq-settings-fold"><summary><strong>音色</strong></summary>
      <div className="ql-group-body"><RoleVoiceField voice={voice} value={draft.voice} onManage={onManageVoices}
        onChange={(value) => { setDraft(({ voice: _, ...rest }) => value === undefined ? rest : { ...rest, voice: value }); setRoleDirty(true) }} /></div>
    </details>
    {view.features.toy && <details ref={toySection} className="ql-group qq-settings-fold"><summary><strong>联动设备</strong></summary><div className="ql-group-body">
    <div className="ql-field"><span>自主性</span>
      <div className="ql-proactivity">
      <RoleProactivitySelect value={draft.proactivity ?? 'follow'} disabled={busy} onChange={value => {
        setDraft(rest => ({ ...rest, proactivity: value }))
        setRoleDirty(true)
      }} />

      </div>
    </div>
    <RoleToyPrompts level={draft.proactivity ?? 'follow'} disabled={busy} value={role?.proactivityTexts ?? template.proactivityTexts}
      onDirty={markToy} create={create} onDraft={create ? proactivityTexts => { setDraft(d => ({ ...d, proactivityTexts })) } : undefined}
      onSave={async (level, text) => {
        const texts = { ...draft.proactivityTexts }
        if (text === undefined) delete texts[level]
        else texts[level] = text
        return (await saveText({ action: 'role.proactivity-text.save', id: role?.id ?? '', level, text }, 'proactivityTexts', { ...draft, proactivityTexts: texts })) !== undefined
      }} />
    {draft.proactivity === 'high' && <p className="ql-note">高自主性下说“停”，AI 可能按人设继续；要立即停下请用暂停按钮或快捷键。</p>}
    {!draft.motionActions?.length && !draft.motionRanges?.length && <p className="ql-note">无勾选＝动作和范围无特殊偏好，按用户要求、剧情和人设选择。</p>}
    <ChoiceField label="偏好动作" hint="只是倾向，用户的要求优先；动作来自联动的动作库"
      choices={actionChoices} labels={Object.fromEntries(actionChoices.map(name => [name, name]))} value={draft.motionActions}
      onChange={(value) => { setDraft(({ motionActions: _, ...rest }) => value === undefined ? rest : { ...rest, motionActions: value }); setRoleDirty(true) }} />
    <ChoiceField label="偏好范围" hint="只是倾向，用户的要求优先"
      choices={MOTION_RANGES} labels={MOTION_RANGE_LABELS} value={draft.motionRanges}
      onChange={(value) => { setDraft(({ motionRanges: _, ...rest }) => value === undefined ? rest : { ...rest, motionRanges: value }); setRoleDirty(true) }} />
    </div></details>}
    </div>
    <div className="ql-savebar qq-settings-actions">
      <span className="ql-save-status qq-settings-status" role="status">{busy ? '保存中…' : saveStatus}</span>
      <Button size="sm" variant="primary" disabled={busy} onClick={() => { void save() }}>{busy ? '保存中…' : create ? '创建角色' : '保存'}</Button>
      {create && <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>取消</Button>}
      {!create && <Button size="sm" variant="outline" disabled={busy}
        onClick={() => { clearError(); setConfirming(true) }}>删除角色</Button>}
    </div>
    {personaEditor !== undefined && <Modal open headless title="角色设定" className={`${EDITOR_CLASS} ql-persona-dialog`} onClose={closePersona}>
      <div className="ql-dialog-layout">
        <header className="ql-heading"><h2>角色设定</h2></header>
        <Button className="ql-close" size="sm" variant="ghost" aria-label="关闭" disabled={busy} onClick={closePersona}>×</Button>
        <textarea className="ql-persona-text" aria-label="角色设定" data-modal-autofocus disabled={busy} value={personaEditor.text}
          onChange={event => {
            setPersonaEditor({ ...personaEditor, text: event.target.value })
            setRoleDirty(true)
          }} />
        <div className="ql-savebar qq-settings-actions">
          <span className="ql-save-status qq-settings-status" role="status">{busy ? '保存中…' : saveStatus}</span>
          <Button size="sm" variant="primary" disabled={busy} onClick={() => { void save(personaEditor.text) }}>{busy ? '保存中…' : create ? '创建角色' : '保存'}</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={closePersona}>取消</Button>
        </div>
        {discardPersona && <ActionDialog title="放弃未保存的改动？" cancelLabel="继续编辑" confirmLabel="放弃改动"
          onCancel={() => { setDiscardPersona(false) }} onConfirm={leavePersona}>
          还有未保存的改动，放弃后无法恢复。
        </ActionDialog>}
      </div>
    </Modal>}
    {resetDynamics !== undefined && <ActionDialog title="重置这个角色的进度？" busy={busy} error={dynamicError} confirmLabel="重置后应用"
      onCancel={() => { setResetDynamics(undefined); setDynamicError(undefined) }} onConfirm={() => { void save(resetDynamics.persona, true) }}>
      将重置这个角色在各个会话中的动态状态，并应用本次设定。
    </ActionDialog>}
    {!create && confirming && <ActionDialog title={`删除“${role.name}”？`} busy={busy} error={removeError} confirmLabel="确认删除"
      onCancel={() => { clearError(); setConfirming(false) }}
      onConfirm={() => { void run({ action: 'role.remove', id: role.id }).then((ok) => { if (ok) onRemoved() }) }}>
      正在用这个角色的会话之后按无角色运行。角色会移入回收站。
    </ActionDialog>}
  </fieldset>
}
