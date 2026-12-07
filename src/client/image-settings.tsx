import { request } from './image-tail.tsx'
import { Fragment, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { validHost } from '../image-generation/relay-config.ts'
import type { ImageGuide } from './image-guide.ts'
import { ImageHelp } from './image-help.tsx'
import { Strength } from './hamubox-loras.tsx'
import { RoleImageSection } from './role-image-settings.tsx'
import { SwitchRow } from './switch.tsx'
import { TextEditor } from './text-editor.tsx'
import type { UiState } from './ui-state.ts'
import {
  type FlexModel, type FlexTuning, HAMU_MODELS, HAMU_NAI_MODELS, isHamuNai, FLEX_MODELS, FLEX_RESOLUTIONS, type FlexQueue, PROMPT_KEYS, promptLimit, type PromptKey, MODELS, ASPECT_RATIOS,
  IMAGE_SETTINGS_PATH, type AspectRatio, type Backend, type ImageSettingsView, type PromptStyle,
} from '../image-generation/types.ts'
import { effectivePromptStyle, optimizerTemplates } from '../image-generation/prompt-styles.ts'
import type { LibraryRole } from '../library-types.ts'

const NO_SUBSCRIBE = () => () => {}
const ZERO = () => 0

const ratioNames: Record<AspectRatio, string> = {
  '1:1': '1:1 方图',
  '2:3': '2:3 竖图',
  '3:2': '3:2 横图',
  '3:4': '3:4 竖图',
  '4:3': '4:3 横图',
  '9:16': '9:16 竖屏',
  '16:9': '16:9 横屏',
}

const BACKENDS: readonly { readonly id: Backend; readonly title: string }[] = [
  { id: 'hamubox', title: 'HamuBox' },
  { id: 'novelai', title: 'NovelAI 官网' },
  { id: 'openai-images', title: '中转站（OpenAI 图片接口）' },
  { id: 'comfyui', title: 'ComfyUI' },
]

function serviceProxy(view: ImageSettingsView) {
  return view.backend === 'hamubox' ? view.proxy : view[view.backend].proxy
}

function CredentialField({ label, hasKey, changing, value, placeholder, onChange, onReplace, onCancel, onDelete, onCommit }: {
  label: string
  hasKey: boolean
  changing: boolean
  value: string
  placeholder: string
  onChange(value: string): void
  onCommit(): void
  onReplace(): void
  onCancel(): void
  onDelete(): void
}) {
  const id = useId()
  const editing = !hasKey || changing
  const input = <input id={id} type="password" autoComplete="off"
    placeholder={hasKey ? '留空保持原密钥' : placeholder}
    value={value} onBlur={() => { if (value.trim()) onCommit() }} onKeyDown={blurOnEnter} onChange={event => onChange(event.target.value)} />

  return <div className="ql-field ql-inline qq-settings-row qq-image-inline-field">
    <span>{editing ? <label htmlFor={id}>{label}</label> : label}</span>
    {!editing ? <div className="ql-actions qq-settings-actions">
      <span className="ql-note">已配置</span>
      <Button type="button" variant="outline" size="sm" onClick={onReplace}>更换</Button>
      <Button type="button" variant="outline" size="sm" onClick={onDelete}>删除</Button>
    </div> : hasKey ? <div className="ql-actions qq-settings-actions">
      {input}
      <Button type="button" variant="outline" size="sm" onMouseDown={event => event.preventDefault()} onClick={onCancel}>取消</Button>
    </div> : input}
  </div>
}

const labels: Record<PromptKey, string> = {
  optimizer: '绘图提示词改写模板',
  optimizerExtra: '改写通用附加提示词',
  appearanceRefine: '角色外观提炼模板',
  toolDescription: '主模型画图工具说明',
  toolParamDescription: '主模型画面参数说明',
  appearanceRequired: '缺少角色外观时的引导词',
}

const styleNames: Record<PromptStyle, string> = {
  auto: '自动（随当前模型）',
  anima: 'Anima 标签',
  hybrid: '标签 + 自然语言混合',
  tags: '纯英文标签',
  compat: '经典兼容',
}

type Section = 'main' | 'api' | 'advanced'
type ImageTab = 'service' | 'roles' | 'prompts'

function blurOnEnter(event: React.KeyboardEvent<HTMLInputElement>) {
  if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur()
}

function NetworkField({ value, onChange, onCommit }: { value: string; onChange(value: string, commit: boolean): void; onCommit(): void }) {
  const mode = value === 'direct' ? 'direct' : value ? 'proxy' : 'inherit'
  return <>
    <label className="ql-field ql-inline qq-settings-row qq-image-inline-field">
      <span>网络</span>
      <select value={mode} onChange={event => {
        const next = event.target.value
        onChange(next === 'inherit' ? '' : next === 'direct' ? 'direct' : 'http://', next !== 'proxy')
      }}>
        <option value="inherit">跟随宿主</option>
        <option value="direct">直连</option>
        <option value="proxy">指定代理</option>
      </select>
    </label>
    {mode === 'proxy' && (
      <label className="ql-field ql-inline qq-settings-row qq-image-inline-field">
        <span>代理地址</span>
        <input className="qq-image-url" autoFocus onBlur={() => { if (value.trim() && value !== 'http://') onCommit() }} onKeyDown={blurOnEnter} placeholder="http://127.0.0.1:7890" value={value} onChange={e => onChange(e.target.value || 'http://', false)} />
      </label>
    )}
  </>
}

export function ImageSettingsPage({ roles, ui, guide, onBusy, onDirty }: {
  roles: readonly Pick<LibraryRole, 'id' | 'name'>[]
  ui?: UiState
  guide?: ImageGuide | undefined
  onBusy(value: boolean): void
  onDirty(value: boolean): void
}) {
  useSyncExternalStore(ui?.subscribe ?? NO_SUBSCRIBE, ui?.getVersion ?? ZERO)
  const fileInput = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<ImageSettingsView>()
  const [imageKey, setImageKey] = useState('')
  const [relayKey, setRelayKey] = useState('')
  const [addressChanged, setAddressChanged] = useState(false)
  const [sizeDraft, setSizeDraft] = useState<[string, string] | null>(null)
  const [hostDraft, setHostDraft] = useState<string>()
  const [textKey, setTextKey] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [helpBusy, setHelpBusy] = useState(false)
  const [roleDirty, setRoleDirty] = useState(false)
  const [roleBusy, setRoleBusy] = useState(false)
  const [saved, setSaved] = useState<ImageSettingsView>()
  const [edits, setEdits] = useState<Partial<Record<PromptKey, string>>>({})
  const [savingPrompt, setSavingPrompt] = useState<PromptKey>()
  const [imageTab, setImageTab] = useState<ImageTab>('service')
  const [selectedPrompt, setSelectedPrompt] = useState<PromptKey>('optimizer')
  const [changingKey, setChangingKey] = useState<Partial<Record<'hamubox' | 'novelai' | 'openai-images', boolean>>>({})
  const running = useRef(false)

  const mounted = useRef(false)
  const latest = useRef(draft)
  const confirmed = useRef(saved)
  const secrets = useRef({ key: '', token: '', relayKey: '' })
  const [section, setSection] = useState<Section>('api')
  const [saving, setSaving] = useState(false)
  const [retry, setRetry] = useState(false)
  type Pending = { view: ImageSettingsView; section: Section; key: string; token: string; relayKey: string }
  const pending = useRef<Pending | undefined>(undefined)
  const flight = useRef<Promise<void> | undefined>(undefined)
  const writes = useRef(Promise.resolve())
  const style = draft ? effectivePromptStyle(draft) : 'compat'
  const previewPrompts = draft && {
    ...draft.prompts,
    optimizer: draft.customPrompts.optimizer ? draft.prompts.optimizer : optimizerTemplates[style],
  }
  const mainDirty = JSON.stringify(draft) !== JSON.stringify(saved) || !!imageKey || !!textKey || !!relayKey || sizeDraft !== null || hostDraft !== undefined
  const promptDirty = PROMPT_KEYS.some(key => edits[key] !== undefined && edits[key] !== previewPrompts?.[key])
  const dirty = mainDirty || promptDirty || retry || saving || roleDirty

  useEffect(() => { onDirty(dirty); return () => onDirty(false) }, [dirty, onDirty])
  useEffect(() => { onBusy(busy || saving || roleBusy || helpBusy); return () => onBusy(false) }, [busy, saving, roleBusy, helpBusy, onBusy])
  useEffect(() => {
    mounted.current = true
    const controller = new AbortController()
    void request<ImageSettingsView>(IMAGE_SETTINGS_PATH, controller.signal).then(view => {
      if (controller.signal.aborted) return
      latest.current = confirmed.current = view
      setDraft(view); setSaved(view)
    }).catch(() => {
      if (!controller.signal.aborted) setError('暂时无法读取画图设置')
    })
    return () => { mounted.current = false; controller.abort() }
  }, [])

  function writeDraft(view: ImageSettingsView) {
    latest.current = view
    setDraft(view)
  }
  // The settings endpoint accepts one write at a time. Merge each response before the next write starts.
  function queueWrite<T>(work: () => Promise<T>) {
    const result = writes.current.then(work)
    writes.current = result.then(() => {}, () => {})
    return result
  }
  function syncRoleView(next: ImageSettingsView) {
    if (!mounted.current) return
    const merge = (view: ImageSettingsView): ImageSettingsView => {
      const { roleRecipes: _recipes, ...connection } = view.hamubox
      const { roleRecipes } = next.hamubox
      return {
        ...view, appearances: next.appearances,
        hamubox: { ...connection, ...(roleRecipes && { roleRecipes }) },
      }
    }
    confirmed.current = merge(confirmed.current!)
    setSaved(confirmed.current)
    writeDraft(merge(latest.current!))
  }
  function editSecret(field: 'key' | 'token' | 'relayKey', value: string) {
    secrets.current[field] = value
    if (field === 'key') setImageKey(value)
    else if (field === 'relayKey') setRelayKey(value)
    else setTextKey(value)
    setStatus('')
  }
  function commit(area: Section, force = false) {
    const view = latest.current
    if (!view || !confirmed.current) return
    if (!force && JSON.stringify(view) === JSON.stringify(confirmed.current) && !flight.current && !secrets.current.key && !secrets.current.token && !secrets.current.relayKey) return
    pending.current = { view, section: area, ...secrets.current }
    if (flight.current) return
    setSaving(true)
    flight.current = queueWrite(drain)
  }
  async function drain() {
    try {
      while (pending.current) {
        const item = pending.current
        pending.current = undefined
        setSection(item.section); setRetry(false); setStatus(''); setError('')
        const base = confirmed.current!
        // Keep incomplete proxy edits local even when another section commits.
        const proxy = (value: string, previous: string) => value === 'http://' ? previous : value
        const v = item.view
        const { appearances: _appearances, hamubox, ...global } = v
        const { roleRecipes: _recipes, ...hamuApi } = hamubox
        const payload = {
          ...global,
          hamubox: hamuApi,
          proxy: proxy(v.proxy, base.proxy),
          'openai-images': { ...v['openai-images'], proxy: proxy(v['openai-images'].proxy, base['openai-images'].proxy) },
          novelai: { ...v.novelai, proxy: proxy(v.novelai.proxy, base.novelai.proxy) },
          comfyui: { ...v.comfyui, proxy: proxy(v.comfyui.proxy, base.comfyui.proxy) },
        }
        try {
          const next = await request<ImageSettingsView>(IMAGE_SETTINGS_PATH, undefined,
            { ...payload, action: 'save', key: item.key, token: item.token, relayKey: item.relayKey }, '画图设置保存失败')
          if (!mounted.current) return
          const current = latest.current!
          const merged = { ...next }
          for (const field of ['enabled', 'backend', 'ratio', 'promptStyle', 'novelai', 'openai-images', 'comfyui', 'proxy'] as const) {
            if (current[field] !== v[field] || JSON.stringify(v[field]) !== JSON.stringify(payload[field]))
              Object.assign(merged, { [field]: current[field] })
          }
          if (current.hamubox !== v.hamubox) {
            const { model, resolution, queue, tuning } = current.hamubox
            merged.hamubox = { ...next.hamubox, model, resolution, queue, ...(tuning !== undefined ? { tuning } : {}) }
          }
          confirmed.current = next
          setSaved(next); writeDraft(merged)
          for (const field of ['key', 'token', 'relayKey'] as const) {
            if (item[field] && secrets.current[field] === item[field]) {
              editSecret(field, '')
              setChangingKey(previous => ({ ...previous, [field === 'key' ? 'hamubox' : field === 'relayKey' ? 'openai-images' : 'novelai']: false }))
            }
          }
        } catch (caught) {
          if (!mounted.current) return
          setError(caught instanceof Error && caught.message || '画图设置保存失败'); setRetry(true)
        }
      }
    } finally {
      flight.current = undefined
      if (mounted.current) setSaving(false)
    }
  }
  function update(patch: Partial<ImageSettingsView>, area: Section = 'api', save = true) {
    writeDraft({ ...latest.current!, ...patch }); setStatus('')
    if (save) commit(area)
  }
  const cancelKeyChange = (target: 'hamubox' | 'novelai' | 'openai-images') => {
    setChangingKey(current => ({ ...current, [target]: false }))
    editSecret(target === 'hamubox' ? 'key' : target === 'openai-images' ? 'relayKey' : 'token', '')
  }
  const apply = async (target: 'hamubox' | 'novelai' | 'openai-images') => {
    if (running.current) return
    running.current = true; setBusy(true)
    try {
      await writes.current
      if (!mounted.current) return
      setSection('api'); setStatus(''); setError(''); setRetry(false)
      const next = await request<ImageSettingsView>(IMAGE_SETTINGS_PATH, undefined, { action: 'remove-key', target })
      if (!mounted.current) return
      confirmed.current = next; setSaved(next)
      update({ hasKey: next.hasKey, hasToken: next.hasToken, hasRelayKey: next.hasRelayKey, appearances: next.appearances, hamubox: next.hamubox }, 'api', false)
      cancelKeyChange(target)
      setStatus(target === 'novelai' ? '令牌已删除' : '密钥已删除')
    } catch (caught) {
      if (mounted.current) setError(caught instanceof Error ? caught.message : '画图设置保存失败')
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }

  const savePrompt = async (key: PromptKey, value: string | null) => {
    if (running.current) return
    running.current = true
    setSavingPrompt(key); setBusy(true); setError(''); setStatus('')
    try {
      await writes.current
      if (!mounted.current) return
      setSection('advanced'); setRetry(false)
      const next = await request<ImageSettingsView>(IMAGE_SETTINGS_PATH, undefined, { action: 'save-prompt', key, value })
      if (!mounted.current) return
      update({ prompts: next.prompts, customPrompts: next.customPrompts, appearances: next.appearances, hamubox: next.hamubox }, 'advanced', false)
      confirmed.current = next; setSaved(next)
      setEdits(current => { const updated = { ...current }; delete updated[key]; return updated })
      setStatus(value === null ? '已恢复默认' : '提示词已保存')
    } catch (caught) {
      if (mounted.current) setError(caught instanceof Error ? caught.message : '提示词保存失败')
    } finally {
      running.current = false
      if (mounted.current) { setBusy(false); setSavingPrompt(undefined) }
    }
  }

  if (!draft || !previewPrompts) return <div className="ql-empty" role="status">{error || '加载中…'}</div>

  const flexModel = FLEX_MODELS.find(model => model === draft.hamubox.model)
  const tune = flexModel && draft.hamubox.tuning?.[flexModel] || {}
  function updateFlexTune(model: FlexModel, updater: (prev: FlexTuning) => FlexTuning, save = true) {
    const current = latest.current!
    const prev = current.hamubox.tuning?.[model] ?? {}
    const updated = updater(prev)
    update({ hamubox: { ...current.hamubox, tuning: { ...current.hamubox.tuning, [model]: updated } } }, 'api', save)
  }
  function changeTune(patch: Partial<FlexTuning>, save = true) {
    if (!flexModel) return
    updateFlexTune(flexModel, prev => {
      const next: FlexTuning = { ...prev, ...patch }
      for (const key of Object.keys(patch) as (keyof FlexTuning)[]) {
        if (patch[key] === undefined) delete next[key]
      }
      return next
    }, save)
  }
  const comfy = (patch: Partial<ImageSettingsView['comfyui']>, save = true) => update({ comfyui: { ...latest.current!.comfyui, ...patch } }, 'api', save)
  const importFile = async (file: File) => {
    if (running.current) return
    running.current = true; setBusy(true); setError('')
    try {
      await writes.current
      if (!mounted.current) return
      setSection('api'); setStatus(''); setRetry(false)
      if (file.size > 1048576) throw new Error('工作流文件超过 1 MB')
      let workflow: unknown
      try { workflow = JSON.parse(await file.text()) } catch { throw new Error('工作流文件无效') }
      const next = await request<ImageSettingsView>(IMAGE_SETTINGS_PATH, undefined, { action: 'import-workflow', workflow })
      if (!mounted.current) return
      confirmed.current = next
      comfy({ nodes: next.comfyui.nodes, count: next.comfyui.count, loraOverrides: {}, positive: '', negative: '' }, false)
      setSaved(next); setStatus('工作流已导入')
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : '工作流文件无效')
    } finally {
      running.current = false; if (mounted.current) setBusy(false)
    }
  }

  const customPromptCount = PROMPT_KEYS.filter(key => draft.customPrompts[key]).length
  const feedback = (area: Section) => section === area && <>
    {saving ? <div className="ql-note qq-settings-status" role="status">保存中…</div>
      : error ? <div className="ql-warn qq-settings-status" role="alert">{error}</div>
      : status && <div className="ql-note qq-settings-status" role="status">{status}</div>}
    {!saving && retry && <div className="ql-actions qq-settings-actions">
      <Button variant="outline" size="sm" onClick={() => commit(area, true)}>重试保存</Button>
    </div>}
  </>

  const relay = draft['openai-images']
  const relayPatch = (patch: Partial<typeof relay>, save = true) => update({ 'openai-images': { ...latest.current!['openai-images'], ...patch } }, 'api', save)
  const dimensions = sizeDraft ?? relay.size?.map(String)
  const sizeValid = dimensions?.every(text => text.trim() !== '' && Number.isInteger(Number(text)) && Number(text) >= 256 && Number(text) <= 4096)
  const updateProxy = (proxy: string, save: boolean) => {
    if (draft.backend === 'hamubox') update({ proxy }, 'api', save)
    else if (draft.backend === 'novelai') update({ novelai: { ...draft.novelai, proxy } }, 'api', save)
    else if (draft.backend === 'openai-images') relayPatch({ proxy }, save)
    else comfy({ proxy }, save)
  }

  const network = <NetworkField value={serviceProxy(draft)} onChange={updateProxy} onCommit={() => { if (saved && serviceProxy(saved) !== serviceProxy(draft)) commit('api') }} />

  const hamuKeyRow = <CredentialField
    label="HamuBox API Key"
    hasKey={draft.hasKey}
    changing={changingKey.hamubox === true}
    value={imageKey}
    placeholder="输入 HamuBox API Key"
    onChange={value => editSecret('key', value)}
    onCommit={() => commit('api')}
    onReplace={() => setChangingKey(current => ({ ...current, hamubox: true }))}
    onCancel={() => cancelKeyChange('hamubox')}
    onDelete={() => void apply('hamubox')}
  />

  const hamuModelSelect = <label className="ql-field ql-inline qq-settings-row">
    <span>模型</span>
    <select value={draft.hamubox.model} onChange={e => update({ hamubox: { ...draft.hamubox, model: e.target.value } })}>
      {!HAMU_MODELS.some(model => model === draft.hamubox.model) && <option disabled value={draft.hamubox.model}>{draft.hamubox.model} · 不可用</option>}
      <optgroup label="开源工作流">{FLEX_MODELS.map((model, i) => <option key={model} value={model}>{['Anima', '光辉（Illustrious）', 'NoobAI'][i]}</option>)}</optgroup>
      <optgroup label="NovelAI V5">{HAMU_NAI_MODELS.map((model, i) => <option key={model} value={model}>{i === 0 ? 'NAI5 Full' : 'NAI5 Curated'}</option>)}</optgroup>
    </select>
  </label>

  const ratioSelect = <label className="ql-field ql-inline qq-settings-row">
    <span>图片比例</span>
    <select value={draft.ratio} onChange={event => update({ ratio: event.target.value as AspectRatio })}>
      {ASPECT_RATIOS.map(ratio => <option key={ratio} value={ratio}>{ratioNames[ratio]}</option>)}
    </select>
  </label>

  const hamuNaiNote = isHamuNai(draft.hamubox.model) && (
    <div className="ql-note">尺寸按图片比例换算，单张不超过 1024×1024 像素，采样 28 步。每张图都要你在对话气泡里点「提交到 HamuBox」后才会生成。</div>
  )

  function promptEditor(key: PromptKey, current: string, custom: boolean) {
    const extra = key === 'optimizerExtra'
    const value = edits[key] ?? current
    const changed = value !== current
    const suffix = extra ? '' : custom ? ' · 已修改' : key === 'optimizer' ? ` · 当前默认（${styleNames[style]}）` : ''
    const label = labels[key] + suffix
    return <Fragment key={key}>
      <div className="qq-prompt-editor-head"><strong>{label}</strong></div>
      <TextEditor
        fold={false}
        label={label}
        value={value}
        placeholder={extra ? '留空则不附加；可填写全局画图改写规则或通用前置指令' : undefined}
        maxLength={promptLimit(key)}
        dirty={changed}
        saving={savingPrompt === key}
        saveDisabled={!extra && !value.trim()}
        before={extra
          ? <p className="ql-note">默认留空。填写后会前置拼在当前生效的画图改写提示词之前，不影响按底模自动切换内置模板；支持随配置包导入导出。</p>
          : key === 'optimizer'
            ? <p className="ql-note">模板里包含安全规则和输出格式。修改时请保留只输出 prompt 和 negativePrompt 两个字段的 JSON，否则画图会报错。</p>
            : (key === 'toolDescription' || key === 'toolParamDescription') && <p className="ql-note">修改后会触发一次对话缓存重建</p>}
        onChange={next => setEdits(current => ({ ...current, [key]: next }))}
        onCancel={() => setEdits(current => { const updated = { ...current }; delete updated[key]; return updated })}
        resetDisabled={!custom && !changed}
        onReset={() => { void savePrompt(key, null) }}
        onSave={() => { void savePrompt(key, value) }}
      />
    </Fragment>
  }

  return <div className="ql-main">
    <div className="ql-form ql-editor" data-qqbot-image-settings="">
      <fieldset disabled={busy} className="ql-fields ql-settings-scroll">
        <section className="qq-section qq-image-master">
          <div className="qq-settings-row">
            <SwitchRow label="启用画图" checked={draft.enabled} disabled={roleBusy || roleDirty || helpBusy} onChange={enabled => update({ enabled }, 'main')} />
            <ImageHelp
              route={draft.backend}
              guide={guide}
              disabled={busy || saving || roleBusy || roleDirty || helpBusy}
              onBusy={setHelpBusy}
            />

          </div>
          {feedback('main')}
        </section>

        {draft.enabled && <>
          <div className="qq-subtabs" role="tablist" aria-label="画图设置">
            {([
              ['service', '服务与参数'],
              ['roles', '角色与 LoRA'],
              ['prompts', '提示词与改写'],
            ] as const).map(([id, title]) => (
              <button
                key={id}
                type="button"
                role="tab"
                className="qq-subtab"
                aria-selected={imageTab === id}
                disabled={imageTab !== id && (roleBusy || roleDirty || helpBusy)}
                onClick={() => setImageTab(id)}
              >
                <span>{title}</span>
                {id === 'prompts' && customPromptCount > 0 && <span className="qq-tab-badge">已改 {customPromptCount}</span>}
              </button>
            ))}
          </div>

          {imageTab === 'service' && <section className="qq-section qq-image-api">
            <h3>服务与连接</h3>
            <div className="ql-compact-fields">
              <label className="ql-field ql-inline qq-settings-row">
                <span>画图服务</span>
                <select value={draft.backend} onChange={event => { setSizeDraft(null); setHostDraft(undefined); update({ backend: event.target.value as Backend }) }}>
                  {BACKENDS.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
                </select>
              </label>
            </div>

            {draft.backend === 'hamubox' && <>
              <div className="ql-compact-fields">{hamuKeyRow}</div>
              {!draft.hasKey && <div className="ql-note">还没有密钥？点上方「查看教程」，让 DSH 带你注册并填写。</div>}
              <div className="ql-compact-fields">
                {hamuModelSelect}
                {ratioSelect}
                {flexModel && <label className="ql-field ql-inline qq-settings-row">
                  <span>分辨率</span>
                  <select value={draft.hamubox.resolution} onChange={e => update({ hamubox: { ...draft.hamubox, resolution: e.target.value as typeof FLEX_RESOLUTIONS[number] } })}>
                    {FLEX_RESOLUTIONS.map(value => <option key={value} value={value}>{value === '1024p' ? '1024p（默认）' : value}</option>)}
                  </select>
                </label>}
                {flexModel && <label className="ql-field ql-inline qq-settings-row">
                  <span>执行档位</span>
                  <select value={draft.hamubox.queue} onChange={e => update({ hamubox: { ...draft.hamubox, queue: e.target.value as FlexQueue } })}>
                    <option value="priority">优先档（默认）</option>
                    <option value="default">普通档</option>
                  </select>
                </label>}
              </div>
              {flexModel && draft.hamubox.resolution !== '1024p' &&
                <div className="ql-note">分辨率越高，单张费用越高、出图越慢。</div>}
              {flexModel && draft.hamubox.queue === 'priority' &&
                <div className="ql-note">优先档需账号支持对应积分计费；若提示无权限，可切回普通档。</div>}
              {hamuNaiNote}
              <details className="ql-group qq-settings-fold">
                <summary><strong>{flexModel ? '高级：采样覆盖与网络' : '高级：网络设置'}</strong></summary>
                <div className="ql-group-body">
                  {flexModel && <>
                    <div className="ql-compact-fields">
                      {(['steps', 'cfg', 'sampler', 'scheduler'] as const).map((key, i) => <label key={key} className="ql-field ql-inline qq-settings-row">
                        <span>{['步数', 'CFG', '采样器', '调度器'][i]}</span>
                        <input
                          type={i < 2 ? 'number' : 'text'}
                          min={1}
                          max={key === 'steps' ? 80 : 15}
                          step={key === 'steps' ? 1 : 'any'}
                          list={i >= 2 ? 'qq-hamu-' + key : undefined}
                          pattern={i >= 2 ? '[a-z0-9_]{1,40}' : undefined}
                          value={tune[key] ?? ''}
                          onChange={e => changeTune({ [key]: e.target.value === '' ? undefined : i < 2 ? Number(e.target.value) : e.target.value }, false)}
                          onBlur={e => { if (e.currentTarget.reportValidity()) commit('api') }}
                          onKeyDown={blurOnEnter}
                        />
                      </label>)}
                      <datalist id="qq-hamu-sampler">{['er_sde', 'euler', 'euler_ancestral', 'dpmpp_2m_sde'].map(v => <option key={v} value={v} />)}</datalist>
                      <datalist id="qq-hamu-scheduler">{['simple', 'normal', 'karras', 'exponential', 'beta57'].map(v => <option key={v} value={v} />)}</datalist>
                    </div>
                    <div className="ql-note">留空时使用底模推荐配方。</div>
                  </>}
                  <div className="ql-compact-fields">{network}</div>
                </div>
              </details>
            </>}

            {draft.backend === 'novelai' && <>
              <div className="ql-compact-fields">
                <CredentialField
                  label="NovelAI Persistent API Token"
                  hasKey={draft.hasToken}
                  changing={changingKey.novelai === true}
                  value={textKey}
                  placeholder="输入 Persistent API Token"
                  onChange={value => editSecret('token', value)}
                  onCommit={() => commit('api')}
                  onReplace={() => setChangingKey(current => ({ ...current, novelai: true }))}
                  onCancel={() => cancelKeyChange('novelai')}
                  onDelete={() => void apply('novelai')}
                />
              </div>
              <div className="ql-compact-fields">
                <label className="ql-field ql-inline qq-settings-row">
                  <span>NovelAI 模型</span>
                  <select value={draft.novelai.model} onChange={event => update({ novelai: { ...draft.novelai, model: event.target.value } })}>
                    {!MODELS.some(model => model === draft.novelai.model) &&
                      <option value={draft.novelai.model} disabled>{draft.novelai.model} · 不可用</option>}
                    {MODELS.map(model => <option key={model}>{model}</option>)}
                  </select>
                </label>
                {ratioSelect}
                {network}
              </div>
              <div className="ql-note">尺寸按图片比例换算，单张不超过 1024×1024 像素，采样 28 步。每张图都要你在对话气泡里点「提交到 NovelAI」后才会生成。</div>
            </>}

            {draft.backend === 'openai-images' && <>
              <div className="ql-note">按 OpenAI 图片接口格式调用，每次生成一张。</div>
              <div className="ql-compact-fields">
                <label className="ql-field ql-inline qq-settings-row qq-image-inline-field">
                  <span>接口地址</span>
                  <input
                    className="qq-image-url"
                    value={relay.baseUrl}
                    placeholder="https://example.com/v1"
                    onChange={e => { editSecret('relayKey', ''); relayPatch({ baseUrl: e.target.value }, false) }}
                    onKeyDown={blurOnEnter}
                    onBlur={() => { if (relay.baseUrl !== saved?.['openai-images'].baseUrl) { setAddressChanged(!!saved?.hasRelayKey); commit('api') } }}
                  />
                </label>
                <CredentialField
                  label="中转站 API Key"
                  hasKey={draft.hasRelayKey}
                  changing={!!changingKey['openai-images']}
                  value={relayKey}
                  placeholder="输入中转站 API Key"
                  onChange={value => editSecret('relayKey', value)}
                  onCommit={() => commit('api')}
                  onReplace={() => setChangingKey(old => ({ ...old, 'openai-images': true }))}
                  onCancel={() => cancelKeyChange('openai-images')}
                  onDelete={() => void apply('openai-images')}
                />
              </div>
              {addressChanged && !draft.hasRelayKey &&
                <div className="ql-note">接口地址已更改，请重新填写 API Key。</div>}
              <div className="ql-compact-fields">
                <label className="ql-field ql-inline qq-settings-row qq-image-inline-field">
                  <span>模型</span>
                  <input
                    className="qq-image-model"
                    placeholder="例如 gpt-image-1"
                    value={relay.model}
                    onChange={e => relayPatch({ model: e.target.value }, false)}
                    onBlur={() => commit('api')}
                    onKeyDown={blurOnEnter}
                  />
                </label>
                <label className="ql-field ql-inline qq-settings-row">
                  <span>图片尺寸</span>
                  <select value={dimensions ? 'custom' : 'default'} onChange={e => {
                    if (e.target.value === 'custom') setSizeDraft(['', ''])
                    else { setSizeDraft(null); relayPatch({ size: null }) }
                  }}>
                    <option value="default">服务默认</option>
                    <option value="custom">自定义</option>
                  </select>
                </label>
                {dimensions && <div className="ql-field ql-inline qq-settings-row qq-image-dimensions">
                  {['宽', '高'].map((name, i) => <Fragment key={name}>
                    {i === 1 && <span aria-hidden="true">×</span>}
                    <label className="ql-field ql-inline qq-settings-row">
                      <span>{name}</span>
                      <input
                        type="number"
                        min={256}
                        max={4096}
                        value={dimensions[i]}
                        onKeyDown={blurOnEnter}
                        onChange={e => {
                          const next: [string, string] = [dimensions[0] ?? '', dimensions[1] ?? '']
                          next[i] = e.target.value
                          setSizeDraft(next)
                        }}
                        onBlur={() => {
                          if (sizeDraft && sizeValid) {
                            setSizeDraft(null)
                            relayPatch({ size: [Number(dimensions[0]), Number(dimensions[1])] })
                          }
                        }}
                      />
                    </label>
                  </Fragment>)}
                </div>}
              </div>
              {dimensions && !sizeValid && <div className="ql-warn">宽高需为 256 到 4096 之间的整数。</div>}
              <details className="ql-group qq-settings-fold">
                <summary><strong>高级：网络与图片下载域名</strong></summary>
                <div className="ql-group-body">
                  <div className="ql-compact-fields">{network}</div>
                  <div className="ql-note">中转站返回图片链接时，默认只从接口地址的域名下载。图片放在其他域名时填在这里。</div>
                  <input
                    aria-label="图片下载域名"
                    placeholder="例如 cdn.example.com"
                    value={hostDraft ?? relay.downloadHost}
                    onChange={e => setHostDraft(e.target.value)}
                    onKeyDown={blurOnEnter}
                    onBlur={() => {
                      if (hostDraft !== undefined && (!hostDraft || validHost(hostDraft))) {
                        relayPatch({ downloadHost: hostDraft })
                        setHostDraft(undefined)
                      }
                    }}
                  />
                  {hostDraft && !validHost(hostDraft) && <div className="ql-warn">请只填写域名，例如 cdn.example.com。</div>}
                </div>
              </details>
            </>}

            {draft.backend === 'comfyui' && <>
              <div className="ql-compact-fields">
                <label className="ql-field ql-inline qq-settings-row qq-image-inline-field">
                  <span>ComfyUI 服务地址</span>
                  <input
                    className="qq-image-url"
                    placeholder="http://127.0.0.1:8188"
                    value={draft.comfyui.baseUrl}
                    onBlur={() => { if (draft.comfyui.baseUrl !== saved?.comfyui.baseUrl) commit('api') }}
                    onKeyDown={blurOnEnter}
                    onChange={event => comfy({ baseUrl: event.target.value }, false)}
                  />
                </label>
                <div className="ql-field ql-inline qq-settings-row qq-image-inline-field">
                  <span>ComfyUI 工作流</span>
                  <div className="ql-actions qq-settings-actions">
                    <span className="ql-note">{draft.comfyui.count ? `已导入，共 ${draft.comfyui.count} 个节点` : '尚未导入'}</span>
                    <input hidden ref={fileInput} type="file" accept=".json,application/json"
                      onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importFile(file) }} />
                    <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
                      {draft.comfyui.count ? '重新导入' : '导入工作流'}
                    </Button>
                  </div>
                </div>
              </div>
              <div className="ql-note">在 ComfyUI 里用「Export (API)」导出 JSON 后导入。模型、尺寸和采样参数都由工作流决定。</div>
              <div className="ql-compact-fields">
                {(['positive', 'negative'] as const).map(key => <label key={key} className="ql-field ql-inline qq-settings-row">
                  <span>{key === 'positive' ? '正面提示词节点' : '负面提示词节点'}</span>
                  <select value={draft.comfyui[key]} onChange={event => comfy({ [key]: event.target.value })}>
                    <option value="">{key === 'positive' ? '请选择节点' : '不使用'}</option>
                    {draft.comfyui.nodes.filter(node => node.text).map(node => <option key={node.id} value={node.id}>{node.id} · {node.title}</option>)}
                  </select>
                </label>)}
                <SwitchRow label="每次随机种子" checked={draft.comfyui.randomSeed} onChange={randomSeed => comfy({ randomSeed })} />
                {network}
              </div>
              {draft.comfyui.count > 0 && !draft.comfyui.positive &&
                <div className="ql-warn">还没选正面提示词节点，选好后才能画图。</div>}
              {draft.comfyui.nodes.some(node => node.lora) && <div className="ql-field qq-settings-field"><span>LoRA 节点</span>
                <div className="ql-note">只调整工作流里已有的 LoRA 节点。停用时强度按 0 提交，不改动工作流本身。</div>
                {draft.comfyui.nodes.map(({ id, title, lora }) => {
                  if (!lora) return null
                  const overrides = draft.comfyui.loraOverrides ?? {}, row = overrides[id] ?? { enabled: true }
                  const change = (patch: Partial<typeof row>) => comfy({ loraOverrides: { ...overrides, [id]: { ...row, ...patch } } })
                  return <div key={id} className="ql-field qq-settings-field qq-lora-item qq-settings-card">
                    <div className="ql-compact-fields">
                      <label className="qq-lora-toggle"><input type="checkbox" aria-label={'启用 ' + id + ' · ' + title} checked={row.enabled} onChange={e => change({ enabled: e.target.checked })} />{id} · {title}</label>
                      <small className="ql-note">{lora.name}</small>
                      {([['strength_model', '模型强度', lora.model], ['strength_clip', 'CLIP 强度', lora.clip]] as const).map(([key, label, value]) =>
                        value === undefined ? null : value === null ? <small key={key} className="ql-note">{label} · 由工作流连线决定</small> :
                        <Strength key={key} label={label} limit={100} value={row[key] ?? value} onCommit={n => change({ [key]: n })} />)}
                    </div>
                  </div>
                })}
              </div>}
            </>}
            {feedback('api')}
          </section>}

          {imageTab === 'roles' && <RoleImageSection
            roles={roles}
            view={draft}
            ui={ui}
            activeFlexModel={draft.backend === 'hamubox' ? flexModel : undefined}
            disabled={busy}
            onViewSync={syncRoleView}
            onDirty={setRoleDirty}
            onBusy={setRoleBusy}
            queueWrite={queueWrite}
          />}

          {imageTab === 'prompts' && <section className="qq-section qq-image-prompts">
            <h3>提示词与改写</h3>
            <div className="ql-compact-fields">
              <label className="ql-field ql-inline qq-settings-row">
                <span>提示词改写风格</span>
                <select value={draft.promptStyle} disabled={draft.customPrompts.optimizer}
                  onChange={event => update({ promptStyle: event.target.value as PromptStyle }, 'advanced')}>
                  {Object.entries(styleNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                </select>
              </label>
            </div>
            {draft.customPrompts.optimizer
              ? <div className="ql-note">已自定义改写模板，风格选项不生效。恢复默认后可重新选择风格。</div>
              : draft.promptStyle === 'auto' && <div className="ql-note">当前生效：{styleNames[style]}</div>}
            <div className="ql-note">改写模板默认随所选风格切换。任一项自定义后以自定义内容为准，可单独保存或恢复默认。</div>

            <div className="qq-prompt-workspace">
              <div className="qq-prompt-list" role="tablist" aria-label="选择提示词条目">
                {PROMPT_KEYS.filter(key => key !== 'optimizerExtra').map(key => {
                  const val = edits[key] ?? previewPrompts[key]
                  const changed = val !== previewPrompts[key]
                  return <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={selectedPrompt === key}
                    className="qq-prompt-item"
                    onClick={() => setSelectedPrompt(key)}
                  >
                    <span className="qq-prompt-item-title">{labels[key]}</span>
                    {changed ? <span className="qq-chip-badge is-brand">未保存</span>
                      : draft.customPrompts[key] ? <span className="qq-chip-badge">已修改</span> : null}
                  </button>
                })}
              </div>

              <div className="qq-prompt-editor">
                {selectedPrompt === 'optimizer' && promptEditor('optimizerExtra', previewPrompts.optimizerExtra, draft.customPrompts.optimizerExtra)}
                {promptEditor(selectedPrompt, previewPrompts[selectedPrompt], draft.customPrompts[selectedPrompt])}
              </div>
            </div>
            {feedback('advanced')}
          </section>}
        </>}
      </fieldset>
    </div>
  </div>
}
