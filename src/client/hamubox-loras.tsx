import { useEffect, useId, useState } from 'react'

export function Strength({ label, value, onCommit, limit = 2, optional = false, slider = false, disabled = false }: {
  label: string
  value: number | undefined
  onCommit(value: number | undefined): void
  limit?: number
  optional?: boolean
  slider?: boolean
  disabled?: boolean
}) {
  const id = useId()
  const [text, setText] = useState(String(value ?? ''))
  useEffect(() => setText(String(value ?? '')), [value])
  const number = text.trim() === '' ? undefined : Number(text)
  const valid = number === undefined ? optional : Number.isFinite(number) && Math.abs(number) <= limit

  const commit = (next: number | undefined) => {
    if (next !== value) onCommit(next)
  }

  if (slider) {
    const sliderValue = number !== undefined && valid ? number : (optional ? 0 : 1)
    return <div className="qq-strength-control">
      <div className="qq-strength-head">
        <label htmlFor={id} className="qq-strength-label">{label}</label>
        <div className="qq-strength-input-wrap">
          <input
            id={id}
            type="number"
            min={-limit}
            max={limit}
            step="0.05"
            disabled={disabled}
            aria-invalid={!valid}
            placeholder={optional ? '默认' : undefined}
            value={text}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }}
            onBlur={() => { if (valid) commit(number) }}
          />
          {optional && text !== '' && <button
            type="button"
            className="qq-strength-clear"
            disabled={disabled}
            title={`恢复${label}默认`}
            aria-label={`恢复${label}默认`}
            onClick={() => { setText(''); commit(undefined) }}
          >×</button>}
        </div>
      </div>
      <input
        type="range"
        className={`qq-strength-range${optional && number === undefined ? ' is-default' : ''}`}
        aria-label={`${label}滑块`}
        min={-limit}
        max={limit}
        step="0.05"
        disabled={disabled}
        value={sliderValue}
        onChange={e => setText(e.target.value)}
        onPointerUp={e => {
          const parsed = Number(e.currentTarget.value)
          if (Number.isFinite(parsed)) commit(parsed)
        }}
        onKeyUp={e => {
          const parsed = Number(e.currentTarget.value)
          if (Number.isFinite(parsed)) commit(parsed)
        }}
        onBlur={e => {
          if (optional && text.trim() === '') return
          const parsed = Number(e.currentTarget.value)
          if (Number.isFinite(parsed)) commit(parsed)
        }}
      />
      {!valid && <div className="ql-warn qq-strength-warn">{limit === 2 ? '强度需在 −2 到 2 之间。' : '强度需在 −100 到 100 之间。'}</div>}
    </div>
  }

  return <div>
    <label className="ql-field ql-inline qq-settings-row">
      <span>{label}</span>
      <input
        type="number"
        min={-limit}
        max={limit}
        step="0.05"
        disabled={disabled}
        placeholder={optional ? '默认' : undefined}
        value={text}
        onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
        onBlur={() => { if (valid && number !== value) onCommit(number) }}
      />
    </label>
    {!valid && <div className="ql-warn">{limit === 2 ? '强度需在 −2 到 2 之间。' : '强度需在 −100 到 100 之间。'}</div>}
  </div>
}
