import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { HARD_LIMITS, speedBands, type MotionConfig } from '../core/config.ts'
import { hotkeyFromEvent, hotkeyLabel, NO_HOTKEY, RECOMMENDED_HOTKEY } from '../core/hotkey.ts'
import { DEFAULT_BEHAVIOR, MAX_BEHAVIOR_LENGTH } from '../core/rules.ts'
import type { ToyController } from './controller.ts'
import { TextEditor } from '../../client/text-editor.tsx'
import { SwitchRow } from '../../client/switch.tsx'
import { PresetPools } from './preset-library.tsx'
import { type ActionLibrary } from '../motion-library/config.ts'
import { MAX_SAFETY_WORD_LENGTH, MAX_SAFETY_WORDS } from '../core/safety-words.ts'
import { type EditProps } from './panel-draft.ts'

export const InputMemory = createContext<{ inputs: Map<string, string>; changed: () => void } | undefined>(undefined)

export function Section({ title, heading = true, children }: {
  readonly title: string; readonly heading?: boolean; readonly children: ReactNode
}) {
  return <section className="tb-card qq-settings-card" aria-label={title}>{heading && <h3>{title}</h3>}{children}</section>
}

/** 单、双句柄共用轨道和圆点。分界只有刻度，没有“选中区间”。 */
function Slider({ label, labels, values, min, max, cuts, disabled = false, format = String, onChange }: {
  readonly label: string; readonly labels?: readonly [string, string]; readonly values: readonly number[]
  readonly min: number; readonly max: number; readonly cuts?: 'speed' | 'stroke'; readonly disabled?: boolean
  readonly format?: (value: number) => string; readonly onChange: (index: number, value: number) => void
}) {
  const [preview, setPreview] = useState(values)
  const pending = useRef<({ index: number; value: number }) | undefined>(undefined)
  useEffect(() => { if (!pending.current) setPreview(values) }, [values.join(',')])
  const commit = () => {
    const next = pending.current
    pending.current = undefined
    if (next) onChange(next.index, next.value)
  }
  const at = (value: number) => `${Math.max(0, Math.min(100, (value - min) / Math.max(1, max - min) * 100))}%`
  return <div className="tb-slider qq-settings-slider" data-cuts={cuts || undefined} data-dual={values.length === 2 || undefined}
    style={{ '--tb-a': preview.length === 2 ? at(preview[0]!) : '0%', '--tb-b': at(preview.at(-1)!) } as CSSProperties}>
    <div className="tb-slider-track" />
    {preview.map((value, index) => <input key={index} type="range" min={min} max={max} step={1} value={value} disabled={disabled}
      aria-label={labels?.[index] ?? label} aria-valuetext={format(value)}
      style={{ zIndex: index === 0 && value > (min + max) / 2 ? 3 : index + 1 }}
      onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId) }}
      onPointerUp={commit} onKeyUp={commit} onBlur={commit}
      onPointerCancel={() => { pending.current = undefined; setPreview(values) }}
      onChange={event => {
        const raw = Number(event.target.value)
        const next = values.length === 2 ? (index === 0 ? Math.min(raw, preview[1]! - 1) : Math.max(raw, preview[0]! + 1)) : raw
        pending.current = { index, value: next }
        setPreview(current => current.map((v, i) => i === index ? next : v))
      }} />)}
  </div>
}

/** Keep incomplete numeric input locally; commit only a valid blur/Enter value. */
function NumberRow({ label, hint, value, min, max, unit, compact = false, onChange }: {
  readonly label: string; readonly hint?: string | undefined; readonly value: number; readonly min: number; readonly max: number
  readonly unit?: string; readonly compact?: boolean; readonly onChange: (value: number) => void
}) {
  const memory = useContext(InputMemory)
  const [text, setText] = useState(memory?.inputs.get(label) ?? String(value))
  useEffect(() => { if (!memory?.inputs.has(label)) setText(String(value)) }, [value])
  const valid = text.trim() !== '' && Number.isInteger(Number(text)) && Number(text) >= min && Number(text) <= max
  const commit = () => {
    if (!valid) return
    memory?.inputs.delete(label)
    if (Number(text) !== value) onChange(Number(text))
    memory?.changed()
  }
  return <div className={`tb-number qq-settings-number${compact ? ' tb-number-compact' : ''}`}>
    <span title={hint}>{label}</span>
    <div className="tb-number-control">
      {!compact && <Slider label={label} min={min} max={max} values={[Math.min(max, Math.max(min, value))]} format={n => `${n}${unit ?? ''}`}
        onChange={(_index, next) => { memory?.inputs.delete(label); setText(String(next)); onChange(next) }} />}
      <span className="tb-number-value"><input type="number" min={min} max={max} step={1} value={text} aria-label={`${label}数值`} aria-invalid={!valid || undefined}
        onChange={event => { const raw = event.target.value; setText(raw); memory?.inputs.set(label, raw); memory?.changed() }}
        onBlur={commit} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />
        {unit !== undefined && <small>{unit}</small>}</span>
    </div>
  </div>
}

/**
 * 双句柄滑条，用于成对的上下限和分界（迁移自 dsh-serveu 的 DualRange）。两个句柄至少隔 1。
 * 拖动预览留在滑条内，松手或键盘操作结束后提交。
 */
function DualRow({ label, hint, labels, value, min, max, format, onChange }: {
  readonly label: string; readonly hint?: string | undefined; readonly labels: readonly [string, string]
  readonly value: readonly [number, number]; readonly min: number; readonly max: number
  readonly format: (value: number) => string; readonly onChange: (value: [number, number]) => void
}) {
  const move = (index: 0 | 1, raw: number) => {
    const next: [number, number] = [value[0], value[1]]
    next[index] = index === 0 ? Math.min(raw, value[1] - 1) : Math.max(raw, value[0] + 1)
    if (next[index] !== value[index]) onChange(next)
  }
  return <div className="tb-dual">
    <span title={hint}>{label}</span>
    <Slider label={label} labels={labels} min={min} max={max} values={value}
      format={format} onChange={(index, value) => { move(index as 0 | 1, value) }} />
    <output>{format(value[0])} – {format(value[1])}</output>
  </div>
}

/** 参考旧版 DualRange：刻度跟随圆点，下面列出三段实际范围；速度三色，行程保持中性。 */
function DefinitionRow({ label, labels, kind, value, max, minCut, maxCut, format, ranges, onChange }: {
  readonly label: string; readonly labels: readonly [string, string]; readonly kind: 'speed' | 'stroke'
  readonly value: readonly [number, number]; readonly max: number; readonly minCut: number; readonly maxCut: number
  readonly format: (value: number) => string
  readonly ranges: readonly { readonly name: string; readonly value: string }[]
  readonly onChange: (value: [number, number]) => void
}) {
  const at = (n: number) => n / max * 100
  const close = at(value[1] - value[0]) < 18
  const markStyle = (percent: number): CSSProperties => ({
    left: `${percent}%`, transform: percent < 10 ? 'none' : percent > 90 ? 'translateX(-100%)' : 'translateX(-50%)',
  })
  const move = (index: number, raw: number) => {
    const next: [number, number] = [...value]
    const bounded = Math.max(minCut, Math.min(maxCut, raw))
    next[index as 0 | 1] = index === 0 ? Math.min(bounded, value[1] - 1) : Math.max(bounded, value[0] + 1)
    if (next[index as 0 | 1] !== value[index as 0 | 1]) onChange(next)
  }
  return <div className="tb-definition" data-kind={kind} role="group" aria-label={label}>
    <span className="tb-definition-label">{label}{kind === 'speed' && <small>unit/s</small>}</span>
    <div className="tb-definition-content">
      <Slider label={label} labels={labels} min={0} max={max} values={value} cuts={kind}
        format={(n) => kind === 'speed' ? `${n} unit/s` : `${n}%（相对行程）`} onChange={move} />
      <div className="tb-cut-values" aria-label={`${label}分界值`}>
        {close
          ? <output className="tb-cut-pair" style={markStyle(at((value[0] + value[1]) / 2))}>{format(value[0])} / {format(value[1])}</output>
          : value.map((n, index) => <output key={index} data-index={index} style={markStyle(at(n))}>{format(n)}</output>)}
      </div>
      <div className="tb-band-ranges" aria-label={`${label}分区`}>
        {ranges.map((range, index) => <span key={range.name} data-index={index}><span>{range.name}</span><output>{range.value}</output></span>)}
      </div>
    </div>
  </div>
}

/** 恢复旧版范围偏好的大卡片：标题在上、曲线在下，与动作卡片等宽。 */
function HighRangeChoices({ value, shrink, onChange, onShrink }: {
  readonly value: 'large' | 'local'; readonly shrink: number; readonly onChange: (value: 'large' | 'local') => void
  readonly onShrink: (value: number) => void
}) {
  const name = useId()
  return <div className="tb-high-choice" role="radiogroup" aria-label="高速偏好">
    <span>高速偏好</span>
    <div className="tb-high-cards">{(['large', 'local'] as const).map(preference => {
      const local = preference === 'local'
      const retained = 1 - shrink / 100
      const cycles = local ? Math.round(12 / retained) : 4
      const amplitude = local ? 26 / 3 * retained : 26
      const points = Array.from({ length: cycles * 2 + 1 }, (_, index) =>
        `${4 + index / (cycles * 2) * 232},${30 + (index % 2 === 0 ? amplitude : -amplitude)}`).join(' ')
      return <div key={preference} className="tb-high-card" data-selected={value === preference || undefined}>
        <label className="tb-high-card-select" title={local ? '根部、中段或龟头局部往返' : '全程或偏根部、偏龟头的半程往返'}>
        <span className="tb-high-card-title">
          <input type="radio" name={name} value={preference} aria-label={local ? '小行程高频' : '大行程高速'} checked={value === preference} onChange={() => { onChange(preference) }} />
          <span>{local ? '小行程高频' : '大行程高速'}</span>
        </span>
        <svg viewBox="0 0 240 60" preserveAspectRatio="none" role="img" aria-label={`${local ? '小行程高频' : '大行程高速'}示意曲线`}>
          <path d="M4 4H236M4 30H236M4 56H236" fill="none" stroke="currentColor" opacity=".15" />
          <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        </svg>
        </label>
        {local && value === 'local' && <div className="tb-high-card-footer">
          <NumberRow label="行程缩短" hint="仅高速时，围绕所选行程的中点额外缩短"
            value={shrink} min={0} max={90} unit="%" onChange={onShrink} />
        </div>}
      </div>
    })}</div>
  </div>
}

export function MotionSection({ draft, edit, fine, controller, onEditorOpen }: EditProps & { readonly fine: boolean; controller: ToyController; onEditorOpen: (open: boolean) => void }) {
  const motion = draft.motion
  const set = (patch: Partial<MotionConfig>) => { edit({ motion: { ...motion, ...patch } }) }
  return <Section title={fine ? '动作细调' : '行程和速度'}>
    {!fine && <>
    <DualRow label="行程" hint="下限是根部：深插到底、顶住研磨；上限是龟头" labels={['行程下限（根部）', '行程上限（龟头）']}
      value={[motion.minPosition, motion.maxPosition]} min={HARD_LIMITS.minPosition} max={HARD_LIMITS.maxPosition}
      format={String} onChange={([minPosition, maxPosition]) => { set({ minPosition, maxPosition }) }} />
    <NumberRow label="速度上限" value={motion.maxSpeed} min={HARD_LIMITS.minSpeed} max={HARD_LIMITS.maxSpeed} unit="unit/s"
      onChange={(value) => { set({ maxSpeed: value }) }} />
    </>}
    {fine && <MotionFineControls motion={motion} set={set} actionLibrary={draft.actionLibrary} controller={controller} onEditorOpen={onEditorOpen} />}
  </Section>
}

/** 设置页与右栏共用分区和预设入口。 */
export function MotionFineControls({ motion, set, actionLibrary, controller, onEditorOpen, disabled = false }: {
  motion: MotionConfig; set: (patch: Partial<MotionConfig>) => void; actionLibrary: ActionLibrary | undefined
  controller: ToyController; onEditorOpen: (open: boolean) => void; disabled?: boolean
}) {
  const bands = useMemo(() => { try { return speedBands(motion) } catch { return undefined } }, [motion])
  // 显示按当前上限实际生效的分界；拖动后存的就是看到的值。
  const cuts: [number, number] = bands === undefined ? [...motion.speedBreakpoints] : [bands.low, bands.high]
  const span = motion.maxPosition - motion.minPosition
  const stroke = (percent: number) => Number((motion.minPosition + span * percent / 100).toFixed(1))
  const [lower, upper] = motion.rangeBreakpoints
  const speedInterval = (min: number, max: number) => min <= max ? `${min}–${max}` : '不可用'
  return <>
    <DefinitionRow label="部位分界" kind="stroke" labels={['根部与中段的分界', '中段与龟头的分界']}
      value={motion.rangeBreakpoints} max={100} minCut={1} maxCut={99}
      ranges={[
        { name: '根部', value: `${motion.minPosition}–${stroke(lower)}` },
        { name: '中段', value: `${stroke(lower)}–${stroke(upper)}` },
        { name: '龟头', value: `${stroke(upper)}–${motion.maxPosition}` },
      ]}
      format={(percent) => `${percent}%`} onChange={(rangeBreakpoints) => { set({ rangeBreakpoints }) }} />
    <DefinitionRow label="快慢定义" kind="speed" labels={['慢与中的分界', '中与快的分界']} value={cuts} max={motion.maxSpeed}
      minCut={motion.maxSpeed === 2 ? 0 : 1} maxCut={motion.maxSpeed - 1}
      ranges={[
        { name: '慢速', value: speedInterval(1, cuts[0] - 1) },
        { name: '中速', value: speedInterval(Math.max(1, cuts[0]), cuts[1] - 1) },
        { name: '高速', value: speedInterval(cuts[1], motion.maxSpeed) },
      ]}
      format={String} onChange={(speedBreakpoints) => { set({ speedBreakpoints }) }} />
    {actionLibrary !== undefined && <PresetPools value={actionLibrary} controller={controller} onOpen={onEditorOpen}
      highPreference={<fieldset className="tb-high-preference tb-draft" disabled={disabled}>
        <HighRangeChoices value={motion.tiers.high.rangePreference} shrink={motion.tiers.high.localShrinkPercent} onChange={rangePreference => {
            set({ tiers: { ...motion.tiers, high: { ...motion.tiers.high, rangePreference } } })
          }} onShrink={(value) => {
            set({ tiers: { ...motion.tiers, high: { ...motion.tiers.high, localShrinkPercent: value } } })
          }} />
      </fieldset>} />}
  </>
}

/** 点一下开始录入，按下组合键即保存。Escape、Tab 照常用于关闭和切换焦点。退格或"清除"去掉快捷键。 */
function HotkeyField({ label, value, recommended, onChange }: {
  readonly label: string; readonly value: string; readonly recommended?: string
  readonly onChange: (value: string) => void
}) {
  const [recording, setRecording] = useState(false)
  const clear = () => { onChange(NO_HOTKEY) }
  return <div className="tb-row qq-settings-row">
    <input className="tb-hotkey" data-toy-hotkey="" readOnly aria-label={label}
      value={recording ? '请按下快捷键…' : value === NO_HOTKEY ? '未设置' : hotkeyLabel(value)}
      onFocus={() => { setRecording(true) }} onBlur={() => { setRecording(false) }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' || event.key === 'Tab') return
        event.preventDefault()
        if (event.key === 'Backspace' || event.key === 'Delete') {
          setRecording(false); event.currentTarget.blur()
          if (value !== NO_HOTKEY) clear()
          return
        }
        event.stopPropagation()
        const next = hotkeyFromEvent(event.nativeEvent)
        if (next !== undefined) { onChange(next); setRecording(false); event.currentTarget.blur() }
      }} />
    <Button variant="outline" disabled={value === NO_HOTKEY} onClick={clear}>清除</Button>
    {recommended !== undefined && <Button variant="outline" disabled={value === recommended} onClick={() => { onChange(recommended) }}>
      推荐 {hotkeyLabel(recommended)}</Button>}
  </div>
}

const PAUSE_HINT = '设备和文字一起暂停。带 Ctrl、Alt 或 Meta 的组合键在输入框里也有效'

export function AutoStopSection({ draft, edit }: EditProps) {
  const motion = draft.motion
  const standby = motion.standby
  const mode = standby !== undefined ? 'standby' : motion.autoStopSeconds === 0 ? 'none' : 'stop'
  // 切换处理方式时暂存细调，重新选回可继续编辑；保存格式仍只包含当前模式。
  const lastStandby = useRef(standby)
  const lastWait = useRef(motion.autoStopSeconds || 30)
  if (standby !== undefined) lastStandby.current = standby
  if (motion.autoStopSeconds) lastWait.current = motion.autoStopSeconds
  const set = (patch: Partial<MotionConfig>) => { edit({ motion: { ...motion, ...patch } }) }
  return <>
    <div className="tb-compact-row">
    <label className="tb-compact-field"><span>回复结束后</span><select aria-label="回复结束后" value={mode} onChange={event => {
      const { standby: _standby, ...base } = motion
      const next = event.target.value
      edit({ motion: { ...base, autoStopSeconds: next === 'none' ? 0 : lastWait.current,
        ...next === 'standby' ? { standby: lastStandby.current ?? { preset: draft.actionLibrary?.library.clips[0]?.name ?? '', minPosition: motion.minPosition, maxPosition: motion.maxPosition, maxSpeed: Math.min(50, motion.maxSpeed) } } : {} } })
    }}><option value="stop">延时停止</option><option value="none">持续当前动作</option><option value="standby">转入待机</option></select></label>
    {mode !== 'none' && <NumberRow compact label="等待时间" value={motion.autoStopSeconds ?? 30} min={1} max={86400} unit="秒" onChange={autoStopSeconds => { set({ autoStopSeconds }) }} />}
    </div>
    {standby !== undefined && <>
      <label className="tb-compact-field"><span>待机动作</span><select aria-label="待机动作" value={standby.preset} onChange={event => { set({ standby: { ...standby, preset: event.target.value } }) }}>
        {draft.actionLibrary?.library.clips.filter(clip => clip.points.length >= 3 && Math.abs(clip.points[0]!.pos - clip.points.at(-1)!.pos) <= 1e-6).map(clip => <option key={clip.id} value={clip.name}>{clip.name}</option>)}
      </select></label>
      <details className="tb-fold tb-subsettings qq-settings-fold">
        <summary>待机细调</summary>
        <DualRow label="待机行程" labels={['待机行程下限', '待机行程上限']} value={[standby.minPosition, standby.maxPosition]} min={motion.minPosition} max={motion.maxPosition} format={String}
          onChange={([minPosition, maxPosition]) => { set({ standby: { ...standby, minPosition, maxPosition } }) }} />
        <NumberRow label="待机速度" value={standby.maxSpeed} min={2} max={motion.maxSpeed} unit="unit/s" onChange={maxSpeed => { set({ standby: { ...standby, maxSpeed } }) }} />
      </details>
    </>}
  </>
}

export function StopSection({ draft, edit }: EditProps) {
  return <Section title="快捷键">
    <div className="tb-hotkey-row"><span title={PAUSE_HINT}>暂停快捷键</span>
      <HotkeyField label="暂停快捷键" value={draft.hotkey} recommended={RECOMMENDED_HOTKEY} onChange={(hotkey) => { edit({ hotkey }) }} />
    </div>
    <div className="tb-hotkey-row"><span title='不设时点"继续"恢复'>恢复快捷键</span>
      <HotkeyField label="恢复快捷键" value={draft.resumeHotkey} onChange={(resumeHotkey) => { edit({ resumeHotkey }) }} />
    </div>
  </Section>
}

export function SafetyWordsSection({ draft, edit }: EditProps) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const options = draft.safetyWords
  const add = () => {
    const word = text.trim()
    if (!word) return
    if (options.words.some(value => value.toLocaleLowerCase() === word.toLocaleLowerCase())) { setError('安全词已存在'); return }
    if (options.words.length >= MAX_SAFETY_WORDS) { setError(`安全词最多 ${MAX_SAFETY_WORDS} 个`); return }
    edit({ safetyWords: { ...options, words: [...options.words, word] } })
    setText(''); setError('')
  }
  return <Section title="安全词降速" heading={false}>
    <SwitchRow label="安全词降速" checked={options.enabled} onChange={enabled => { edit({ safetyWords: { ...options, enabled } }) }} />
    {options.enabled && <>
      <p className="tb-hint">消息包含任一安全词时，程序降一档速度，等 AI 新回复接管。</p>
      <div className="tb-safety-words">{options.words.map(word => <span key={word} className="tb-safety-word">
        <span>{word}</span><button type="button" aria-label={`删除安全词：${word}`} onClick={() => { edit({ safetyWords: { ...options, words: options.words.filter(value => value !== word) } }) }}>×</button>
      </span>)}</div>
      <div className="tb-row"><input aria-label="新增安全词" placeholder="输入安全词" maxLength={MAX_SAFETY_WORD_LENGTH} value={text}
        onChange={event => { setText(event.target.value); setError('') }} onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); add() } }} />
        <Button variant="outline" size="sm" disabled={!text.trim()} onClick={add}>添加</Button></div>
      {error && <p className="tb-error" role="alert">{error}</p>}
    </>}
  </Section>
}

export function BehaviorSection({ draft, edit, save, cancel, saving, dirty }: EditProps & { save: (value: string) => void; cancel: () => void; saving: boolean; dirty: boolean }) {
  return <TextEditor label="补充互动规则" value={draft.behavior} onChange={behavior => { edit({ behavior }) }}
    maxLength={MAX_BEHAVIOR_LENGTH} dirty={dirty} saving={saving}
    onSave={() => { save(draft.behavior) }} onCancel={cancel} onReset={() => { save(DEFAULT_BEHAVIOR) }}
    resetDisabled={draft.behavior === DEFAULT_BEHAVIOR && !dirty} />
}
