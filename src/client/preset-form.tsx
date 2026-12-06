import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { type LibraryPreset, type LibraryPresetDraft } from '../library-types.ts'
import { ActionDialog } from './action-dialog.tsx'
import { Field, type FormProps } from './library-editor-fields.tsx'

/** 复制时找一个没用过的名称：名称不能重复。 */
function uniqueName(base: string, taken: readonly { readonly name: string }[]): string {
  const names = new Set(taken.map(item => item.name))
  const stem = base.slice(0, 60)
  if (!names.has(stem)) return stem
  for (let n = 2; ; n++) if (!names.has(`${stem} ${n}`)) return `${stem} ${n}`
}

/** 破限预设表单。preset 为空表示新建（template 是空白或复制来源）。 */
export function PresetForm({ view, busy, saveStatus, removeError, clearError, onDirty, run, preset, template, onSaved, onRemoved, onCopy, onCancel }: FormProps & {
  readonly preset: LibraryPreset | undefined
  readonly template: LibraryPresetDraft
  readonly onSaved: (id: string) => void
  readonly onRemoved: () => void
  readonly onCopy: (draft: LibraryPresetDraft) => void
  readonly onCancel: () => void
}) {
  const create = preset === undefined
  const [draft, setDraft] = useState<LibraryPresetDraft>(preset ?? template)
  const [confirming, setConfirming] = useState(false)
  const edit = (patch: Partial<LibraryPresetDraft>) => { setDraft(d => ({ ...d, ...patch })); onDirty(true) }
  const save = async () => {
    // 新建时 id 由服务端生成，从返回值里拿。
    const saved = (await run({ action: 'preset.save', create, preset: draft }))?.saved
    if (saved !== undefined) onSaved(saved)
  }
  const isDefault = !create && view.currentPreset === preset.id
  const replacement = view.presets.find(p => p.id === (isDefault ? view.presets.find(p => p.id !== preset?.id)?.id : view.currentPreset))

  return <fieldset className="ql-form ql-editor" disabled={busy}>
    <div className="ql-fields">
    <Field label="名称">
      <input value={draft.name} data-modal-autofocus={create ? '' : undefined} onChange={(event) => { edit({ name: event.target.value }) }} />
    </Field>
    <Field label="开头" hint="放在系统提示词最前面，角色设定之前">
      <textarea rows={6} value={draft.head} onChange={(event) => { edit({ head: event.target.value }) }} />
    </Field>
    <Field label="中间" hint="紧跟在角色设定之后">
      <textarea rows={4} value={draft.mid} onChange={(event) => { edit({ mid: event.target.value }) }} />
    </Field>
    <Field label="结尾" hint="放在系统提示词最后">
      <textarea rows={4} value={draft.tail} onChange={(event) => { edit({ tail: event.target.value }) }} />
    </Field>
    </div>
    <div className="ql-savebar qq-settings-actions">
      <span className="ql-save-status qq-settings-status" role="status">{busy ? '保存中…' : saveStatus}</span>
      <Button size="sm" variant="primary" disabled={busy} onClick={() => { void save() }}>{busy ? '保存中…' : create ? '创建预设' : '保存'}</Button>
      {create && <Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>取消</Button>}
      <Button size="sm" variant="outline" disabled={busy}
        onClick={() => { const { id: _, ...copy } = draft; onCopy({ ...copy, name: uniqueName(`${draft.name || '提示词'} 副本`, view.presets) }) }}>
        复制预设
      </Button>
      {!create && <>
        <Button size="sm" variant="outline" disabled={busy || isDefault} onClick={() => { void run({ action: 'preset.current', id: preset.id }) }}>{isDefault ? '使用中' : '设为使用中'}</Button>
        <Button size="sm" variant="outline" disabled={busy || view.presets.length <= 1} onClick={() => { clearError(); setConfirming(true) }}>删除预设</Button>
      </>}
    </div>
    {!create && confirming && <ActionDialog title={`删除“${preset.name}”？`} busy={busy} error={removeError} confirmLabel="确认删除"
      onCancel={() => { clearError(); setConfirming(false) }}
      onConfirm={() => { void run({ action: 'preset.remove', id: preset.id }).then((ok) => { if (ok) onRemoved() }) }}>
      删除后不能恢复。{isDefault && `全部 QQ 会话将改用“${replacement?.name}”。`}
    </ActionDialog>}
  </fieldset>
}
