import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { LibraryRole } from '../library-types.ts'
import { BASE_MODELS, FLEX_MODELS, IMAGE_SETTINGS_PATH, MAX_STYLE_LORAS, normalizeModelSearchQuery, recipesFor, type FlexModel, type HamuBaseModel, type HamuLora, type HamuModelSearchItem, type ImageSettingsView } from '../image-generation/types.ts'
import { recommendedBaseNames } from '../image-generation/recommended.ts'
import { ACTION_DIALOG_CLASS } from './action-dialog.tsx'
import { request } from './image-tail.tsx'
import { Strength } from './hamubox-loras.tsx'
import { imageUrl } from './qq-style.ts'
import type { UiState } from './ui-state.ts'

const MODEL_SHORT_NAMES: Record<FlexModel, string> = {
  'anima-flex-v1': 'Anima',
  'illustrious-flex-v1': '光辉',
  'noobai-flex-v1': 'NoobAI',
}

const errorMessage = (error: unknown, fallback: string) => error instanceof Error ? error.message : fallback
const button = { type: 'button', variant: 'outline', size: 'sm' } as const
type RecipeEdit = {
  model: FlexModel
  base?: HamuBaseModel | null
  roleLora?: HamuLora | null
  styleLoras?: HamuLora[]
  styleTags?: string
}
type SavePatch = { appearance?: string; recipe?: RecipeEdit }

function mergePatch(previous: SavePatch | undefined, next: SavePatch): SavePatch {
  return { ...previous, ...next, ...(next.recipe && { recipe: { ...previous?.recipe, ...next.recipe } }) }
}

type ManualResult = { items: HamuModelSearchItem[]; more: boolean }

type Role = Pick<LibraryRole, 'id' | 'name'>
type QueueWrite = <T>(work: () => Promise<T>) => Promise<T>
type RoleSectionProps = {
  view: ImageSettingsView
  onViewSync(next: ImageSettingsView): void
  onDirty(value: boolean): void
  onBusy(value: boolean): void
  queueWrite: QueueWrite
}

export function extractSearchQuery(raw: string): string {
  const trimmed = raw.trim()
  const match = /^https?:\/\/(?:www\.)?civitai\.com\/models\/(\d+)(?:\/([^/?#]+))?/i.exec(trimmed)
  if (!match) return trimmed
  const slug = match[2]
  if (slug) {
    let decoded = slug
    try { decoded = decodeURIComponent(slug) } catch { /* Keep raw slug if malformed percent-encoding. */ }
    const words = decoded.replace(/[-_+]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (words) return words
  }
  return match[1] ?? trimmed
}

export function pastedSearchQuery(raw: string): string | undefined {
  const extracted = extractSearchQuery(raw)
  return extracted !== raw.trim() ? extracted : undefined
}

function appearanceFor(view: ImageSettingsView, id: string) {
  return Object.hasOwn(view.appearances, id) ? view.appearances[id] ?? '' : ''
}

function LoraSparkIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
    <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" />
  </svg>
}

function RoleAvatar({ role, ui }: { role: Role; ui?: UiState | undefined }) {
  const version = ui?.avatarVersion(role.id)
  if (version !== undefined) {
    return <img className="qq-role-chip-avatar" src={imageUrl('avatar', version, role.id)} alt="" />
  }
  const initial = Array.from(role.name.trim())[0] ?? '?'
  return <span className="qq-role-chip-avatar qq-role-chip-initial" aria-hidden="true">{initial}</span>
}

export function RoleImageSection({ roles, view, ui, activeFlexModel, disabled, onViewSync, onDirty, onBusy, queueWrite }: RoleSectionProps & {
  roles: readonly Role[]
  ui?: UiState | undefined
  activeFlexModel: FlexModel | undefined
  disabled: boolean
}) {
  const [selectedId, setSelectedId] = useState(roles[0]?.id)
  const [roleDirty, setRoleDirty] = useState(false)
  const [roleBusy, setRoleBusy] = useState(false)
  const supportsLora = activeFlexModel !== undefined
  const model = activeFlexModel ?? FLEX_MODELS[0]
  const role = roles.find(item => item.id === selectedId) ?? roles[0]
  const filledAppearances = roles.filter(({ id }) => appearanceFor(view, id).trim()).length
  const boundRoles = roles.filter(({ id }) => !!recipesFor(view.hamubox, id)?.[model]?.roleLora).length
  const markDirty = useCallback((value: boolean) => { setRoleDirty(value); onDirty(value) }, [onDirty])
  const markBusy = useCallback((value: boolean) => { setRoleBusy(value); onBusy(value) }, [onBusy])

  const switchingBlocked = disabled || roleBusy || roleDirty

  return <section className="qq-section qq-role-image">
    <div className="qq-role-image-head">
      <div className="qq-role-image-title-wrap">
        <h3>{supportsLora ? '角色外观与 LoRA' : '角色外观'}</h3>
        <span className="ql-note">{supportsLora ? '按角色分别配置外观与模型专属 LoRA，画图时自动匹配' : '按角色配置外观描述，画图时自动带入'}</span>
      </div>
      {roles.length > 0 && <div className="qq-role-summary-pills" aria-label="配置进度">
        <span className="qq-meta-pill">外观 {filledAppearances}/{roles.length}</span>
        {supportsLora && <span className="qq-meta-pill">LoRA {boundRoles} 角色</span>}
      </div>}
    </div>

    {!role ? <div className="qq-lora-empty-card">
      <div className="ql-note">暂无角色，请先在「角色」页创建一个角色。</div>
    </div> : <>
      <div className="qq-role-strip" role="group" aria-label="选择角色">
        {roles.map(item => {
          const active = item.id === role.id
          const filled = !!appearanceFor(view, item.id).trim()
          const hasLora = !!recipesFor(view.hamubox, item.id)?.[model]?.roleLora
          return <button
            key={item.id}
            type="button"
            className="qq-role-chip"
            aria-pressed={active}
            disabled={switchingBlocked && !active}
            title={switchingBlocked && !active ? '当前角色正在保存或有未提交改动' : item.name}
            onClick={() => { if (!active) setSelectedId(item.id) }}
          >
            <RoleAvatar role={item} ui={ui} />
            <span className="qq-role-chip-name">{item.name}</span>
            <span className="qq-role-chip-badges">
              {filled && <span className="qq-chip-badge" title="已填外观">外观</span>}
              {supportsLora && hasLora && <span className="qq-chip-badge is-brand" title={`在 ${MODEL_SHORT_NAMES[model]} 下已绑 LoRA`}>LoRA</span>}
            </span>
          </button>
        })}
      </div>

      <RoleImageEditor
        key={role.id + model}
        role={role}
        canApplyToAll={roles.length > 1 && !disabled}
        view={view}
        model={model}
        supportsLora={supportsLora}
        onViewSync={onViewSync}
        queueWrite={queueWrite}
        onDirty={markDirty}
        onBusy={markBusy}
      />
    </>}
  </section>
}

function RoleImageEditor({
  role, view, model, supportsLora, canApplyToAll, onViewSync, onDirty, onBusy, queueWrite,
}: RoleSectionProps & {
  role: Role
  canApplyToAll: boolean
  model: FlexModel
  supportsLora: boolean
}) {
  const roleId = role.id
  const latest = useRef(view)
  const storedAppearance = appearanceFor(view, roleId)
  const [appearance, setAppearance] = useState(storedAppearance)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState<SavePatch>()
  const pending = useRef<(SavePatch) | undefined>(undefined)
  const mounted = useRef(false)
  const savingRef = useRef(false)
  const [saving, setSaving] = useState(false)
  const appearanceId = useId()
  const [undo, setUndo] = useState<string>()
  const [truncated, setTruncated] = useState(false)
  const [refineError, setRefineError] = useState('')
  const [refining, setRefining] = useState<'extract' | 'refine'>()
  const [search, setSearch] = useState<{ type: 'base' | 'style'; replaceId?: string }>()
  const [tagDraft, setTagDraft] = useState<string>()
  const [copied, setCopied] = useState(false)
  const [copying, setCopying] = useState(false)
  const recipe = recipesFor(view.hamubox, roleId)?.[model]
  const styleLoras = recipe?.styleLoras ?? []
  const savedTags = recipe?.styleTags ?? ''
  const styleTags = tagDraft ?? savedTags
  const refineRequest = useRef<(AbortController) | undefined>(undefined)
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; refineRequest.current?.abort() }
  }, [])
  useLayoutEffect(() => { latest.current = view }, [view])
  const dirty = appearance !== storedAppearance || styleTags !== savedTags || retry !== undefined
  useEffect(() => { onDirty(dirty); return () => onDirty(false) }, [dirty, onDirty])
  useEffect(() => () => { if (savingRef.current) onBusy(false) }, [onBusy])

  async function save(patch: SavePatch) {
    if (!mounted.current) return
    setCopied(false)
    pending.current = mergePatch(mergePatch(pending.current, retry ?? {}), patch)
    if (savingRef.current) return
    savingRef.current = true
    setSaving(true); onBusy(true)
    try {
      while (pending.current) {
        const item: SavePatch = pending.current
        pending.current = undefined
        setError(''); setRetry(undefined)
        try {
          const next = await queueWrite(async () => {
            const updated = await request<ImageSettingsView>(IMAGE_SETTINGS_PATH, undefined,
              { action: 'save-role-image', roleId, ...item }, '画图设置保存失败')
            onViewSync(updated)
            return updated
          })
          if (!mounted.current) return
          if (item.appearance !== undefined) {
            setAppearance(current => current === item.appearance ? appearanceFor(next, roleId) : current)
          }
          if (item.recipe?.styleTags !== undefined) {
            setTagDraft(current => current === item.recipe?.styleTags ? undefined : current)
          }
        } catch (caught) {
          if (!mounted.current) return
          if (pending.current) pending.current = mergePatch(item, pending.current)
          else {
            setError(errorMessage(caught, '画图设置保存失败'))
            setRetry(item)
          }
        }
      }
    } finally {
      savingRef.current = false
      if (mounted.current) { setSaving(false); onBusy(false) }
    }
  }

  async function refine(action: 'extract' | 'refine') {
    if (refineRequest.current || (action === 'refine' && !appearance.trim())) return
    const controller = new AbortController()
    refineRequest.current = controller
    setRefining(action); setRefineError(''); setTruncated(false)
    try {
      const result = await request<{ roleId?: string; appearance: string; truncated?: boolean }>(IMAGE_SETTINGS_PATH, controller.signal,
        action === 'extract' ? { action: 'extract-role-appearance', roleId: role.id }
          : { action: 'refine-appearance', roleName: role.name, text: appearance })
      if (controller.signal.aborted || (action === 'extract' && result.roleId !== role.id)) return
      setUndo(appearance)
      setTruncated(result.truncated === true)
      setAppearance(result.appearance)
      await save({ appearance: result.appearance })
    } catch (caught) {
      if (!controller.signal.aborted) setRefineError(errorMessage(caught,
        action === 'extract' ? '外观提取失败，请稍后重试或手动填写。' : '外观提炼失败'))
    } finally {
      if (!controller.signal.aborted) { refineRequest.current = undefined; setRefining(undefined) }
    }
  }

  async function applyToAll() {
    if (savingRef.current || dirty) return
    savingRef.current = true
    setSaving(true); setCopying(true); onBusy(true); setCopied(false); setError('')
    try {
      await queueWrite(async () => {
        const next = await request<ImageSettingsView>(IMAGE_SETTINGS_PATH, undefined,
          { action: 'apply-role-image-to-all', roleId, model }, '同步失败')
        onViewSync(next)
      })
      if (mounted.current) setCopied(true)
    } catch (caught) {
      if (mounted.current) setError(errorMessage(caught, '同步失败'))
    } finally {
      savingRef.current = false
      if (mounted.current) { setSaving(false); setCopying(false); onBusy(false) }
    }
  }

  const editRecipe = (edit: Omit<RecipeEdit, 'model'>) => void save({ recipe: { model, ...edit } })

  function commitTags() {
    const tags = styleTags.trim()
    setTagDraft(tags === savedTags ? undefined : tags)
    if (tags !== savedTags) editRecipe({ styleTags: tags })
  }

  return <>
    <div className={`qq-role-workspace${supportsLora ? '' : ' is-single'}`}>
      <div className="qq-role-col qq-role-col-character">
        <div className="qq-role-panel qq-role-appearance-panel">
          <div className="qq-role-panel-head">
            <div className="qq-role-panel-title-row">
              <label htmlFor={appearanceId} className="qq-role-panel-title">外观描述</label>
              <span className="qq-meta-pill">必填</span>
            </div>
            <small className="ql-note qq-char-count">{appearance.length} / 3000</small>
          </div>
          <div className="ql-note">写清发色、发型、瞳色、服饰和显著特征，画图时自动带入。</div>
          <textarea
            id={appearanceId}
            className="qq-appearance-input"
            rows={5}
            maxLength={3000}
            disabled={!!refining || copying}
            placeholder="例如：银白长发，蓝紫异色瞳，白色内搭配紫蓝短裙与星形发饰……"
            value={appearance}
            onBlur={() => { if (appearance !== storedAppearance || savingRef.current) void save({ appearance }) }}
            onChange={event => { setAppearance(event.target.value); setUndo(undefined); setTruncated(false) }}
          />
          <div className="ql-actions qq-settings-actions qq-role-panel-actions">
            <Button {...button} disabled={!!refining || copying} onClick={() => void refine('extract')}>{refining === 'extract' ? '提取中…' : '从角色设定提取'}</Button>
            <Button {...button} disabled={!!refining || copying || !appearance.trim()} onClick={() => void refine('refine')}>{refining === 'refine' ? '整理中…' : '整理当前文字'}</Button>
            {undo !== undefined && <Button {...button} disabled={!!refining || copying} onClick={() => {
              setAppearance(undo); void save({ appearance: undo }); setUndo(undefined); setTruncated(false)
            }}>还原上一版</Button>}
          </div>
          {truncated && <div className="ql-note qq-inline-callout" role="status">角色设定较长，已优先选取外观相关段落（上限 20,000 字）来提取，可能漏掉部分细节，请检查后补充。</div>}
          {refineError && <div className="ql-warn qq-inline-callout is-warn" role="alert">{refineError}</div>}
        </div>

        {supportsLora && <div className="qq-role-panel qq-role-lora-panel" role="group" aria-label="角色 LoRA">
          <div className="qq-role-panel-head">
            <div className="qq-role-panel-title-row">
              <h4 className="qq-role-panel-title">角色 LoRA</h4>
              <span className="qq-meta-pill is-role">{role.name}</span>
            </div>
            <span className="qq-meta-pill is-brand">{MODEL_SHORT_NAMES[model]}</span>
          </div>
          <RoleLora
            roleName={role.name}
            model={model}
            view={view}
            bound={recipe?.roleLora}
            currentBinding={() => recipesFor(latest.current.hamubox, roleId)?.[model]?.roleLora}
            saving={saving}
            onSave={roleLora => editRecipe({ roleLora })}
          />
        </div>}
      </div>

      {supportsLora && <div className="qq-role-panel qq-role-style-panel">
        <div className="qq-role-panel-head">
          <div className="qq-role-panel-title-row">
            <h4 className="qq-role-panel-title">底模与画风</h4>
          </div>
          <span className="qq-meta-pill is-brand">{MODEL_SHORT_NAMES[model]}</span>
        </div>

        <div className="qq-role-subsection">
          <label className="qq-role-recipe-field">
            <span className="qq-role-subtitle">角色底模</span>
            <div className="qq-role-base-row">
              <select value={recipe?.modelFile ? 'file' : recipe?.baseModel ?? ''} disabled={saving}
                onChange={event => { const value = event.target.value; if (value !== 'file') editRecipe({ base: value ? { baseModel: value } : null }) }}>
                <option value="">默认 · {recommendedBaseNames[model]}</option>
                {BASE_MODELS[model].map(value => <option key={value} value={value}>{value}</option>)}
                {recipe?.modelFile && <option value="file">{recipe.modelFile.name || recipe.modelFile.id}</option>}
              </select>
              <Button {...button} disabled={saving} onClick={() => setSearch({ type: 'base' })}>搜站内底模</Button>
            </div>
          </label>
          {recipe?.modelFile?.selectable === false && <div className="ql-warn qq-inline-callout is-warn">当前站内底模暂时不可用，请更换其他底模或切回内置底模。</div>}
        </div>

        <div className="qq-role-subsection" role="group" aria-label="画风 LoRA">
          <div className="qq-role-subhead">
            <h5 className="qq-role-subtitle">画风 LoRA</h5>
          </div>
          {styleLoras.map(row => <BoundLora key={row.id} row={row} saving={saving}
            onSave={value => editRecipe({ styleLoras: styleLoras.flatMap(item => item.id === row.id ? (value ? [value] : []) : [item]) })}
            onReplace={() => setSearch({ type: 'style', replaceId: row.id })} />)}
          <div className="qq-style-lora-empty">
            <span className="ql-note">{styleLoras.length}/{MAX_STYLE_LORAS}{styleLoras.length >= MAX_STYLE_LORAS ? ' · 已达上限' : ''}</span>
            <Button {...button} disabled={saving || styleLoras.length >= MAX_STYLE_LORAS}
              onClick={() => setSearch({ type: 'style' })}>添加画风 LoRA</Button>
          </div>
        </div>

        <div className="qq-role-subsection">
          <label className="qq-role-recipe-field">
            <span className="qq-role-subtitle">画风标签</span>
            <input className="qq-style-tags-input" placeholder="例如 @klopsiak, @soresaki" maxLength={300}
              value={styleTags} disabled={saving} onChange={event => setTagDraft(event.target.value)} onBlur={commitTags}
              onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }} />
          </label>
          <div className="ql-note">每次画图自动加在角色触发词后面。Anima 的画师名前要加 @。</div>
        </div>

        <div className="qq-role-sync-footer">
          <div className="ql-actions qq-settings-actions qq-role-recipe-actions">
            <Button {...button} disabled={!canApplyToAll || saving || dirty || !!refining} onClick={() => void applyToAll()}>套用到全部角色</Button>
            {copied && <span className="ql-note" role="status">已套用到全部角色</span>}
          </div>
          <div className="ql-note">仅同步底模、画风 LoRA 与画风标签，不影响其他角色的外观和角色 LoRA</div>
        </div>

        {search && <ModelFileSearchDialog key={search.type} model={model}
          type={search.type === 'style' ? 'lora' : model === 'anima-flex-v1' ? 'diffusion_model' : 'checkpoint'}
          hasKey={view.hasKey} selectedId={search.type === 'style' ? search.replaceId : recipe?.modelFile?.id}
          addedIds={search.type === 'style' ? styleLoras.map(row => row.id) : undefined}
          saving={saving} onClose={() => setSearch(undefined)} onSave={row => {
            if (search.type === 'style') {
              const { replaceId } = search
              editRecipe({ styleLoras: replaceId ? styleLoras.map(item => item.id === replaceId ? row : item) : [...styleLoras, row] })
            }
            else {
              const { id, name, version, base, selectable, compatible } = row
              editRecipe({ base: { modelFile: { id, name, version, base, selectable, compatible } } })
            }
          }} />}
      </div>}
    </div>

    {(saving || error || retry) && <div className="qq-role-status-bar">
      {saving && <div className="ql-note qq-settings-status" role="status">保存中…</div>}
      {error && <div className="ql-warn qq-settings-status" role="alert">{error}</div>}
      {retry && <Button {...button} onClick={() => void save(retry.appearance === undefined ? retry : { ...retry, appearance })}>重试保存</Button>}
    </div>}
  </>
}

function BoundLora({ row, saving, onSave, onReplace }: {
  row: HamuLora
  saving: boolean
  onSave(value: HamuLora | null): void
  onReplace(): void
}) {
  const triggerId = useId()
  const [triggers, setTriggers] = useState(row.triggers)
  useEffect(() => setTriggers(row.triggers), [row.triggers])

  return <div className={`qq-lora-bound-card${row.enabled ? '' : ' is-disabled'}`}>
    <div className="qq-lora-bound-head">
      <label className="qq-lora-toggle">
        <input
          type="checkbox"
          aria-label="启用 LoRA"
          checked={row.enabled}
          disabled={saving}
          onChange={event => onSave({ ...row, enabled: event.target.checked })}
        />
        <span className="qq-lora-title-stack">
          <strong className="qq-lora-name">{row.name}</strong>
          {(row.version || row.base) && <span className="qq-lora-submeta">
            {[row.version, row.base].filter(Boolean).join(' · ')}
          </span>}
        </span>
      </label>
      <div className="qq-lora-card-actions">
        <Button type="button" variant="outline" size="sm" disabled={saving} onClick={onReplace}>更换</Button>
        <Button type="button" variant="outline" size="sm" className="qq-lora-unbind" disabled={saving} onClick={() => onSave(null)}>解绑</Button>
      </div>
    </div>

    <div className="qq-lora-strength-grid">
      <Strength
        label="强度"
        slider
        disabled={saving}
        value={row.strength}
        onCommit={strength => { if (strength !== undefined) onSave({ ...row, strength }) }}
      />
      <Strength
        label="CLIP 强度"
        slider
        optional
        disabled={saving}
        value={row.clip}
        onCommit={clip => {
          const { clip: _clip, ...rest } = row
          onSave(clip === undefined ? rest : { ...rest, clip })
        }}
      />
    </div>

    <div className="qq-lora-triggers">
      <label htmlFor={triggerId} className="qq-strength-label">触发词</label>
      <input
        id={triggerId}
        value={triggers}
        maxLength={200}
        disabled={saving}
        placeholder="逗号分隔，画图时自动追加到正向词"
        onChange={event => setTriggers(event.target.value)}
        onBlur={() => { if (triggers !== row.triggers) onSave({ ...row, triggers }) }}
        onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }}
      />
    </div>

    {!row.selectable && <div className="ql-warn qq-inline-callout is-warn">这个 LoRA 目前不可用，画图时会跳过。</div>}
    {!row.compatible && <div className="ql-note qq-inline-callout">可能与当前模型不兼容，效果无法保证。</div>}
  </div>
}

export function civitaiUrl(model: FlexModel, type: 'LORA' | 'Checkpoint') {
  const base = model === 'illustrious-flex-v1' ? 'Illustrious' : MODEL_SHORT_NAMES[model]
  return `https://civitai.com/models?types=${type}&baseModels=${base}`
}

function RoleLora({ roleName, model, view, bound, currentBinding, onSave, saving }: {
  roleName: string
  model: FlexModel
  view: ImageSettingsView
  bound: HamuLora | undefined
  currentBinding(): HamuLora | undefined
  onSave(value: HamuLora | null): void
  saving: boolean
}) {
  const [open, setOpen] = useState(false)
  return <div className="qq-role-lora-body">
    {bound ? <BoundLora key={bound.id} row={bound} saving={saving} onSave={onSave} onReplace={() => setOpen(true)} /> :
      <div className="qq-lora-empty-card">
        <div className="qq-lora-empty-icon"><LoraSparkIcon /></div>
        <div className="qq-lora-empty-title">「{roleName}」在 {MODEL_SHORT_NAMES[model]} 下未绑定 LoRA</div>
        <Button {...button} disabled={saving} onClick={() => setOpen(true)}>搜索并绑定 LoRA</Button>
      </div>}
    {open && <ModelFileSearchDialog model={model} type="lora" hasKey={view.hasKey} selectedId={bound?.id} saving={saving}
      onClose={() => setOpen(false)}
      onSave={row => onSave(row)}
      onResults={items => {
        const current = currentBinding()
        const match = items.find(item => item.id === current?.id)
        if (current && match && (current.compatible !== match.compatible || current.selectable !== match.selectable))
          onSave({ ...current, compatible: match.compatible, selectable: match.selectable })
      }} />}
  </div>
}

function SearchThumbnail({ src }: { src: string | undefined }) {
  const [failed, setFailed] = useState(false)
  return <span className="qq-model-thumbnail" aria-hidden="true">
    {src && !failed
      ? <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} />
      : <LoraSparkIcon />}
  </span>
}

function ModelFileSearchDialog({ model, type, hasKey, selectedId, addedIds, saving, onClose, onSave, onResults }: {
  model: FlexModel
  type: 'lora' | 'checkpoint' | 'diffusion_model'
  hasKey: boolean
  selectedId: string | undefined
  addedIds?: string[] | undefined
  saving: boolean
  onClose(): void
  onSave(row: HamuLora): void
  onResults?(items: HamuLora[]): void
}) {
  const isLora = type === 'lora'
  const isStyleSlot = addedIds !== undefined
  const [query, setQuery] = useState('')
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [manual, setManual] = useState<ManualResult>()
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const attemptedPage = useRef(1)
  const sequence = useRef(0)
  const active = useRef<(AbortController) | undefined>(undefined)
  const onResultsRef = useRef(onResults)
  onResultsRef.current = onResults

  useLayoutEffect(() => () => {
    sequence.current++
    active.current?.abort()
    active.current = undefined
  }, [])

  function cancel() {
    sequence.current++
    active.current?.abort()
    active.current = undefined
    setLoading(false); setError(''); onClose()
  }

  async function load<T>(work: (signal: AbortSignal) => Promise<T>, apply: (result: T) => void, fallback: string) {
    active.current?.abort()
    const controller = new AbortController()
    const ticket = ++sequence.current
    active.current = controller
    const current = () => !controller.signal.aborted && sequence.current === ticket
    setLoading(true); setError('')
    try {
      const result = await work(controller.signal)
      if (current()) apply(result)
    } catch (caught) {
      if (current()) setError(errorMessage(caught, fallback))
    } finally {
      if (current()) { active.current = undefined; setLoading(false) }
    }
  }

  function searchManual(word: string, nextPage = 1) {
    attemptedPage.current = nextPage
    setSubmittedQuery(word)
    if (nextPage === 1) setManual(undefined)
    void load(signal => request<ManualResult>(IMAGE_SETTINGS_PATH, signal, {
      action: 'search-loras', type, model, q: word, page: nextPage,
    }),
      result => {
        setPage(nextPage)
        setManual(previous => {
          const items = new Map((nextPage === 1 ? [] : previous?.items ?? []).map(item => [item.id, item]))
          result.items.forEach(item => items.set(item.id, item))
          return { ...result, items: [...items.values()] }
        })
        onResultsRef.current?.(result.items)
      }, isLora ? '暂时无法读取 HamuBox LoRA 列表。' : '暂时无法读取 HamuBox 底模列表。')
  }

  useEffect(() => {
    if (!hasKey) return
    searchManual('', 1)
    return () => {
      sequence.current++
      active.current?.abort()
      active.current = undefined
    }
  }, [hasKey, model, type])

  function submitSearch(raw: string) {
    const extracted = extractSearchQuery(raw)
    const normalized = normalizeModelSearchQuery(extracted)
    if (normalized !== query) setQuery(normalized)
    // Keep the extracted term for the server, so a repeated extension is removed only once.
    searchManual(extracted, 1)
  }

  function candidate({ thumbnailUrl, ...row }: HamuModelSearchItem) {
    const added = addedIds?.includes(row.id)
    const selected = selectedId === row.id || added === true
    const actionLabel = selected
      ? (added ? '已添加' : isLora ? '已绑定' : '已选用')
      : !row.selectable
        ? '不可用'
        : selectedId
          ? '替换'
          : (isStyleSlot ? '添加' : isLora ? '绑定' : '选用')
    return <div key={row.id} className={`qq-lora-candidate-row${selected ? ' is-selected' : ''}`}>
      <SearchThumbnail key={thumbnailUrl} src={thumbnailUrl} />
      <div className="qq-lora-candidate-info">
        <div className="qq-lora-candidate-title">
          <strong>{row.name}</strong>
          {(row.version || row.base) && <span className="qq-lora-submeta">{[row.version, row.base].filter(Boolean).join(' · ')}</span>}
        </div>
        {row.triggers && <div className="ql-note qq-lora-candidate-triggers">触发词：{row.triggers}</div>}
        {!row.compatible && <div className="ql-note">可能与当前模型不兼容，效果无法保证。</div>}
      </div>
      <Button
        type="button"
        variant={selected ? 'ghost' : 'outline'}
        size="sm"
        className="qq-lora-candidate-action"
        disabled={saving || selected || !row.selectable}
        onClick={() => { onSave(row); cancel() }}
      >
        {actionLabel}
      </Button>
    </div>
  }

  const title = isLora ? `搜索${isStyleSlot ? '画风' : '角色'} LoRA · ${MODEL_SHORT_NAMES[model]}` : `搜索站内底模 · ${MODEL_SHORT_NAMES[model]}`
  return <Modal
    open
    title={title}
    closeLabel="关闭"
    className={`${ACTION_DIALOG_CLASS} qq-model-search-dialog`}
    contentClassName="qa-content qq-model-search-content"
    backdropBlur={false}
    onClose={cancel}
    footer={<Button variant="outline" onClick={cancel}>关闭</Button>}
  >
    {!hasKey ? <div className="ql-note qq-inline-callout">
      请先在「服务与参数」页签填好 HamuBox API Key，填好后即可搜索并选用站内{isLora ? ' LoRA' : '底模'}。
    </div> : <div className="qq-model-search-body">
      <div className="qq-lora-search-input-row">
        <input
          data-modal-autofocus=""
          aria-label={isLora ? '搜索 LoRA' : '搜索底模'}
          value={query}
          maxLength={200}
          placeholder="搜名称、粘贴 C 站链接或 HamuBox 文件 ID"
          onChange={event => setQuery(event.target.value)}
          onPaste={event => {
            const pasted = event.clipboardData.getData('text')
            if (pastedSearchQuery(pasted) !== undefined) {
              event.preventDefault()
              submitSearch(pasted)
            }
          }}
          onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); submitSearch(query) } }}
        />
        <Button {...button} onClick={() => submitSearch(query)}>搜索</Button>
      </div>
      <div className="qq-search-meta-bar">
        <span className="ql-note">支持关键词或粘贴 Civitai 链接自动提取名称。</span>
        <a className="qq-civitai-link" href={civitaiUrl(model, isLora ? 'LORA' : 'Checkpoint')} target="_blank" rel="noopener noreferrer">去 Civitai 找同款 ↗</a>
      </div>
      {manual && manual.items.length > 0 && <div className="qq-lora-result-list">{manual.items.map(candidate)}</div>}
      {loading ? <div className="ql-note" role="status">{manual ? '搜索中…' : '加载中…'}</div>
        : error ? <div className="qq-search-error">
          <span className="ql-warn" role="alert">{error}</span>
          <Button {...button} onClick={() => searchManual(submittedQuery, attemptedPage.current)}>重试</Button>
        </div>
        : manual?.more ? <Button {...button} onClick={() => searchManual(submittedQuery, page + 1)}>加载更多</Button>
        : manual && !manual.items.length && <div className="ql-note">
          {normalizeModelSearchQuery(submittedQuery)
            ? (isLora ? '没有找到匹配的 LoRA，可以换个英文关键词或精简名称再试。' : '没有找到匹配的底模，可以换个关键词再试。')
            : (isLora ? '当前模型下暂无推荐 LoRA，可输入关键词搜索。' : '当前模型下暂无收录底模。')}
        </div>}
    </div>}
  </Modal>
}
