import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import type { Context } from '@deepseek-ai/cordis'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import { Button, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import { IMAGE_PATH, type AspectRatio, type ImageJobView } from '../image-generation/types.ts'
import { writeHeaders } from './cleanup-epoch.ts'
import { avatarStyle, IMAGE_BUBBLE_ATTRIBUTE, REPLY_ATTRIBUTE, ROLE_ATTRIBUTE } from './qq-style.ts'
import type { UiState } from './ui-state.ts'

declare module '@deepseek-ai/dsh-api-session-controller/client' {
  interface SessionReferenceSourceMap { qqbotImages: unknown }
}

export async function request<T>(path: string, signal?: AbortSignal, body?: object, fallback = '暂时无法读取画图设置'): Promise<T> {
  const response = await fetch(path.slice(1), {
    ...(signal ? { signal } : {}), cache: 'no-store',
    ...(body ? { method: 'POST', headers: writeHeaders(), body: JSON.stringify(body) } : {}),
  })
  const value = await response.json().catch(() => {
    const reason = response.ok ? '服务未返回有效 JSON' : `HTTP ${response.status}`
    throw new Error(`${fallback}（${reason}）`)
  })
  if (!response.ok) throw new Error(value?.message || `${fallback}（HTTP ${response.status}）`)
  return value as T
}

const EMPTY: readonly ImageJobView[] = []
const NO_SUBSCRIBE = () => () => {}
const ZERO = () => 0
const jobsPath = (session: string) => `${IMAGE_PATH}?session=${encodeURIComponent(session)}`

const PLACEHOLDER_SIZES: Record<AspectRatio, readonly [number, number]> = {
  '1:1': [220, 220],
  '2:3': [200, 300],
  '3:2': [270, 180],
  '3:4': [210, 280],
  '4:3': [264, 198],
  '9:16': [180, 320],
  '16:9': [288, 162],
}

function placeholderStyle(ratio?: AspectRatio): CSSProperties {
  const [w, h] = PLACEHOLDER_SIZES[ratio ?? '3:4']
  return { '--qqbot-ph-w': `${w}px`, '--qqbot-ph-ratio': `${w} / ${h}` } as CSSProperties
}

class ImageSession {
  private listeners = new Set<() => void>()
  private controller?: AbortController
  private timer?: ReturnType<typeof setTimeout>
  private snapshot: readonly ImageJobView[] = EMPTY
  private pending = false
  private stopHistory?: () => void
  constructor(readonly session: string, private readonly watchHistory: (changed: () => void) => () => void) {}
  getSnapshot = () => this.snapshot
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    if (this.listeners.size === 1) this.stopHistory = this.watchHistory(() => {
      this.controller?.abort()
      delete this.controller
      this.pending = false
      this.refresh()
    })
    this.refresh()
    return () => {
      this.listeners.delete(listener)
      if (!this.listeners.size) this.dispose()
    }
  }
  refresh = () => {
    if (!this.listeners.size) return
    clearTimeout(this.timer)
    if (this.controller) { this.pending = true; return }
    const controller = new AbortController()
    this.controller = controller
    let again = false
    void request<{ jobs: ImageJobView[] }>(jobsPath(this.session), controller.signal)
      .then(({ jobs }) => {
        if (controller.signal.aborted) return
        again = jobs.some(job => job.status === 'generating')
        this.snapshot = jobs
        for (const listener of this.listeners) listener()
      })
      .catch(() => { again = this.snapshot.some(job => job.status === 'generating') })
      .finally(() => {
        if (controller.signal.aborted) return
        delete this.controller
        if (this.pending) { this.pending = false; this.refresh() }
        else if (again && this.listeners.size) this.timer = setTimeout(this.refresh, 2500)
      })
  }
  dispose() {
    this.stopHistory?.()
    delete this.stopHistory
    this.controller?.abort()
    delete this.controller
    clearTimeout(this.timer)
    this.pending = false
    this.snapshot = EMPTY
  }
}

export interface ImageStore {
  get(sessionId: string): ImageSession | undefined
  isQqbot(sessionId: string): boolean
  subscribe(listener: () => void): () => void
}

function ImageFrameIcon() {
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <circle cx="8.5" cy="9.5" r="1.5" />
    <path d="M21 15l-4.5-4.5a1.5 1.5 0 0 0-2.1 0L7 18" />
  </svg>
}

function ImageAlertIcon() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M12 8v5" />
    <circle cx="12" cy="16.5" r="0.6" fill="currentColor" />
  </svg>
}

function ImagePlaceholder({ label, ratio }: { readonly label: string; readonly ratio?: AspectRatio | undefined }) {
  return <div className="qqbot-image-placeholder-inner" role="status" aria-live="polite" data-ratio={ratio ?? '3:4'}>
    <div className="qqbot-image-placeholder-icon" aria-hidden="true">
      <ImageFrameIcon />
      <span className="qqbot-image-spinner" />
    </div>
    <span className="qqbot-image-placeholder-label">{label}</span>
  </div>
}

function ImagePreview({ src, alt, onClose }: { readonly src: string; readonly alt: string; readonly onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const restoreRef = useRef<HTMLElement | null>(null)
  useEffect(() => {
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose() }
      if (event.key === 'Tab') { event.preventDefault(); closeRef.current?.focus() }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      restoreRef.current?.focus()
    }
  }, [onClose])
  return createPortal(
    <div className="dsh-qqbot-image-lightbox" role="dialog" aria-modal="true" aria-label={alt}>
      <div className="qqbot-lightbox-mask" aria-hidden="true" onMouseDown={onClose} />
      <img className="qqbot-lightbox-img" src={src} alt={alt} />
      <button ref={closeRef} type="button" className="qqbot-lightbox-close" aria-label="关闭大图预览" onClick={onClose}>×</button>
    </div>,
    document.body,
  )
}

async function copyImagePrompt(prompt: string) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(prompt)
    return
  }
  const focused = document.activeElement
  const field = document.createElement('textarea')
  field.value = prompt
  field.readOnly = true
  field.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none'
  document.body.append(field)
  try {
    field.select()
    if (!document.execCommand('copy')) throw new Error('无法复制提示词')
  } finally {
    field.remove()
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true })
  }
}

function Bubble({ state, job, ui }: { state: ImageSession; job: ImageJobView; ui?: UiState | undefined }) {
  useSyncExternalStore(ui?.subscribe ?? NO_SUBSCRIBE, ui?.getVersion ?? ZERO)
  const hidePromptCopy = ui?.settings.hideImagePromptCopy ?? true
  const [busy, setBusy] = useState(false)
  const acting = useRef(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [broken, setBroken] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mounted = useRef(false)
  const imgRef = useRef<HTMLImageElement>(null)
  const src = `${jobsPath(state.session).slice(1)}&image=${encodeURIComponent(job.id)}&attempt=${attempt}`
  const alt = job.role ? `${job.role}生成的图片` : '生成的图片'

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; clearTimeout(copyTimer.current) }
  }, [])

  useEffect(() => {
    setLoaded(false)
  }, [src])

  useEffect(() => {
    if (job.status === 'ready' && !broken && imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setLoaded(true)
    }
  }, [job.status, broken, src])

  const act = async (action: 'submit' | 'dismiss' | 'recover' | 'regenerate') => {
    if (acting.current) return
    acting.current = true
    setBusy(true); setError('')
    try {
      await request(jobsPath(state.session), undefined, { action, id: job.id })
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : '绘图任务操作失败：未收到可识别的结果。')
    } finally {
      acting.current = false
      state.refresh(); setBusy(false)
    }
  }

  const copy = async (prompt: string) => {
    try {
      await copyImagePrompt(prompt)
      if (!mounted.current) return
      clearTimeout(copyTimer.current)
      setCopyError(false)
      setCopied(true)
      copyTimer.current = setTimeout(() => setCopied(false), 1800)
    } catch {
      if (!mounted.current) return
      clearTimeout(copyTimer.current)
      setCopied(false)
      setCopyError(true)
    }
  }

  const kind = job.status === 'generating' || (job.status === 'ready' && !broken) ? 'media' : 'card'
  const status = job.status === 'ready' && broken ? 'broken' : job.status
  const prompt = job.submittedPrompt

  return <div className="qqbot-image-bubble" {...{ [IMAGE_BUBBLE_ATTRIBUTE]: '' }}
    data-qqbot-image-kind={kind} data-qqbot-image-job={job.id} data-qqbot-image-status={status}>
    {job.status === 'confirm' ? <div className="qqbot-image-card qqbot-image-confirm">
      <div className="qqbot-image-confirm-head">
        <span className="qqbot-image-confirm-title">绘图描述已备好</span>
        <Tag tone="info">{job.hamuNai ? 'HamuBox · NAI5' : 'NovelAI'}</Tag>
      </div>
      <span className="qqbot-image-confirm-hint">{job.hamuNai ? '点「提交到 HamuBox」后才会生成。' : '点「提交到 NovelAI」后才会生成。'}</span>
      <details><summary>查看绘图描述</summary><p><b>画面</b>{job.prompt}</p>{job.negativePrompt && <p><b>排除</b>{job.negativePrompt}</p>}</details>
      <div className="qqbot-image-actions">
        <Button type="button" variant="primary" size="sm" disabled={busy} onClick={event => {
          if (event.nativeEvent.isTrusted) void act('submit')
        }}>{busy ? '提交中…' : job.hamuNai ? '提交到 HamuBox' : '提交到 NovelAI'}</Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void act('dismiss')}>不画了</Button>
      </div>
      {error && <span className="qqbot-image-error" role="alert">{error}</span>}
    </div> : job.status === 'dismissed' ? <div className="qqbot-image-card qqbot-image-note" role="status">
      已取消，本次未提交
    </div> : job.status === 'generating' ? <div className="qqbot-image-media qqbot-image-placeholder" style={placeholderStyle(job.ratio)}>
      <ImagePlaceholder label="图片生成中…" ratio={job.ratio} />
    </div> : job.status === 'ready' ? (broken ? <div className="qqbot-image-card qqbot-image-state">
      <div className="qqbot-image-state-row">
        <ImageAlertIcon />
        <span>图片加载失败</span>
      </div>
      <div className="qqbot-image-actions">
        <Button type="button" variant="outline" size="sm" onClick={() => { setBroken(false); setLoaded(false); setAttempt(current => current + 1) }}>重新加载图片</Button>
      </div>
    </div> : <>
      <div className={`qqbot-image-media${loaded ? '' : ' qqbot-image-placeholder'}`}
        style={loaded ? undefined : placeholderStyle(job.ratio)}>
        {!loaded && <ImagePlaceholder label="加载中…" ratio={job.ratio} />}
        <button type="button" className="qqbot-image-trigger" disabled={!loaded}
          aria-label={loaded ? '查看大图' : alt}
          onClick={() => { if (loaded) setPreviewOpen(true) }}>
          <img ref={imgRef} src={src} alt={alt} data-loaded={loaded ? 'true' : undefined}
            onLoad={() => { setBroken(false); setLoaded(true) }}
            onError={() => { setLoaded(false); setBroken(true) }} />
        </button>
      </div>
      {prompt && !hidePromptCopy && <div className="qqbot-image-actions qqbot-image-ready-actions">
        <Button type="button" variant="outline" size="sm" onClick={() => { void copy(prompt) }}>
          {copied ? '已复制' : '复制提示词'}
        </Button>
        {copyError && <span className="qqbot-image-error" role="alert">无法复制提示词</span>}
      </div>}
      {previewOpen && <ImagePreview src={src} alt={alt} onClose={() => setPreviewOpen(false)} />}
    </>) : <div className="qqbot-image-card qqbot-image-state">
      <div className="qqbot-image-state-row">
        <ImageAlertIcon />
        <span role="status">{job.error || '未能显示画图结果：任务未提供具体原因。'}</span>
      </div>
      {(job.canResume || job.canRegenerate) && <div className="qqbot-image-actions">
        {job.canResume && <Button type="button" variant="outline" size="sm" disabled={busy}
          onClick={() => { void act('recover') }}>继续查询</Button>}
        {job.canRegenerate && <Button type="button" variant="outline" size="sm" disabled={busy}
          onClick={() => {
            if (job.status === 'unknown' && !window.confirm('上一次可能已经提交成功并扣费。确定重新提交吗？')) return
            void act('regenerate')
          }}>{busy ? '重新生成中…' : '重试'}</Button>}
      </div>}
      {error && <span className="qqbot-image-error" role="alert">{error}</span>}
    </div>}
  </div>
}

function TurnImagesBody({ state, turn, startSeq, seq, visible, ui }: {
  readonly state: ImageSession
  readonly turn: number
  readonly startSeq: number
  readonly seq: number
  readonly visible: boolean
  readonly ui?: UiState | undefined
}) {
  const jobs = useSyncExternalStore(state.subscribe, state.getSnapshot)
  useEffect(() => { state.refresh() }, [state, turn, startSeq, seq])
  if (!visible) return null
  const matched = jobs.filter(job => job.turn === turn && job.startSeq === startSeq)
  if (!matched.length) return null
  return <>{matched.map(job => <Bubble key={job.id} job={job} state={state} ui={ui} />)}</>
}

export function TurnImages({ store, sessionId, turn, startSeq, seq, visible, ui }: {
  readonly store: ImageStore
  readonly sessionId: string
  readonly turn: number
  readonly startSeq: number
  readonly seq: number
  readonly visible: boolean
  readonly ui?: UiState | undefined
}) {
  const qq = useSyncExternalStore(store.subscribe, () => store.isQqbot(sessionId))
  const state = useMemo(() => qq ? store.get(sessionId) : undefined, [store, qq, sessionId])
  if (!state) return null
  return <TurnImagesBody state={state} turn={turn} startSeq={startSeq} seq={seq} visible={visible} ui={ui} />
}

function FallbackTail({ state, sessionId, turn, startSeq, seq, ui }: {
  readonly state: ImageSession
  readonly sessionId: string
  readonly turn: number
  readonly startSeq: number
  readonly seq: number
  readonly ui: UiState | undefined
}) {
  const jobs = useSyncExternalStore(state.subscribe, state.getSnapshot)
  useEffect(() => { state.refresh() }, [state, turn, startSeq, seq])
  const matched = jobs.filter(job => job.turn === turn && job.startSeq === startSeq)
  if (!matched.length) return null
  const role = ui?.roleAt(sessionId, turn)
  const hasRole = role !== undefined && role !== null
  return <div {...{ [REPLY_ATTRIBUTE]: '', ...hasRole ? { [ROLE_ATTRIBUTE]: '' } : {} }} style={avatarStyle(ui, role)}>
    {matched.map(job => <Bubble key={job.id} job={job} state={state} ui={ui} />)}
  </div>
}

const IMAGE_TAIL_CSS = `
[data-qqbot] .qqbot-image-bubble {
  position: relative;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  width: fit-content;
  max-width: min(304px, 100%);
  margin: 10px 0 0;
  padding: 4px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 16px 16px 16px 6px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
}
[data-qqbot] .qqbot-image-bubble[data-qqbot-image-kind="card"] {
  max-width: min(340px, 100%);
  padding: 12px 14px;
}
[data-qqbot] [${REPLY_ATTRIBUTE}] > .qqbot-image-bubble:first-child {
  margin-top: 0;
}
[data-qqbot] .qqbot-image-media {
  position: relative;
  max-width: 100%;
  overflow: hidden;
  border-radius: 12px 12px 12px 4px;
  background: var(--dsw-alias-bg-layer-3);
}
[data-qqbot] .qqbot-image-media.qqbot-image-placeholder {
  width: var(--qqbot-ph-w, 210px);
  max-width: 100%;
  aspect-ratio: var(--qqbot-ph-ratio, 3 / 4);
  background: linear-gradient(135deg, var(--dsw-alias-bg-layer-3), var(--dsw-alias-bg-module-platform));
}
[data-qqbot] .qqbot-image-placeholder-inner {
  position: relative;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 16px;
  box-sizing: border-box;
  color: var(--dsw-alias-label-secondary);
  overflow: hidden;
}
[data-qqbot] .qqbot-image-placeholder-inner::before {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(110deg, transparent 25%, rgba(255, 255, 255, 0.42) 50%, transparent 75%);
  transform: translateX(-100%);
}
body[data-ds-dark-theme] [data-qqbot] .qqbot-image-placeholder-inner::before {
  background: linear-gradient(110deg, transparent 25%, rgba(255, 255, 255, 0.08) 50%, transparent 75%);
}
[data-qqbot] .qqbot-image-placeholder-icon {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 46px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-brand-primary);
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.06);
}
[data-qqbot] .qqbot-image-spinner {
  position: absolute;
  inset: -3px;
  border-radius: 50%;
  corner-shape: round;
  border: 2px solid transparent;
  border-top-color: var(--dsw-alias-brand-primary);
  border-right-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, transparent);
}
[data-qqbot] .qqbot-image-placeholder-label {
  position: relative;
  padding: 3px 10px;
  border-radius: 999px;
  corner-shape: round;
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l1);
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  color: var(--dsw-alias-label-secondary);
}
[data-qqbot] .qqbot-image-trigger {
  display: block;
  max-width: 100%;
  padding: 0;
  border: 0;
  margin: 0;
  background: transparent;
  cursor: zoom-in;
  line-height: 0;
}
[data-qqbot] .qqbot-image-media.qqbot-image-placeholder .qqbot-image-trigger {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  pointer-events: none;
  cursor: default;
}
[data-qqbot] .qqbot-image-trigger:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
  border-radius: 12px;
}
[data-qqbot] .qqbot-image-bubble img {
  display: block;
  max-width: min(294px, 100%);
  max-height: 360px;
  width: auto;
  height: auto;
  border-radius: 12px 12px 12px 4px;
  object-fit: contain;
  opacity: 0;
}
[data-qqbot] .qqbot-image-bubble img[data-loaded="true"] {
  opacity: 1;
}
[data-qqbot] .qqbot-image-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  width: 100%;
  font-size: 13px;
  line-height: 1.5;
}
[data-qqbot] .qqbot-image-confirm-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
[data-qqbot] .qqbot-image-confirm-title {
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
[data-qqbot] .qqbot-image-confirm-hint {
  color: var(--dsw-alias-label-secondary);
}
[data-qqbot] .qqbot-image-confirm summary {
  cursor: pointer;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
[data-qqbot] .qqbot-image-confirm details p {
  margin: 6px 0 0;
  font-size: 12px;
  overflow-wrap: anywhere;
  color: var(--dsw-alias-label-secondary);
}
[data-qqbot] .qqbot-image-confirm details b {
  margin-right: 6px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
}
[data-qqbot] .qqbot-image-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
[data-qqbot] .qqbot-image-ready-actions {
  padding: 4px 2px 2px;
  align-items: center;
}
[data-qqbot] .qqbot-image-ready-actions > button { border-radius: 8px; }
[data-qqbot] .qqbot-image-state-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  color: var(--dsw-alias-label-secondary);
}
[data-qqbot] .qqbot-image-state-row > svg {
  flex: none;
  margin-top: 1px;
  color: var(--dsw-alias-state-warn-label);
}
[data-qqbot] .qqbot-image-state-row > span {
  min-width: 0;
  overflow-wrap: anywhere;
}
[data-qqbot] .qqbot-image-note {
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
}
[data-qqbot] .qqbot-image-error {
  font-size: 12px;
  overflow-wrap: anywhere;
  color: var(--dsw-alias-state-error-primary);
}
@media (prefers-reduced-motion: no-preference) {
  [data-qqbot] .qqbot-image-bubble { animation: qqbot-bubble-arrive 160ms ease-out; }
  [data-qqbot] .qqbot-image-bubble img[data-loaded="true"] { transition: opacity 180ms ease-out; }
  [data-qqbot] .qqbot-image-placeholder-inner::before { animation: qqbot-image-shimmer 1.8s ease-in-out infinite; }
  [data-qqbot] .qqbot-image-spinner { animation: qqbot-image-spin 0.9s linear infinite; }
}
@keyframes qqbot-image-shimmer { 100% { transform: translateX(100%); } }
@keyframes qqbot-image-spin { 100% { transform: rotate(360deg); } }
.dsh-qqbot-image-lightbox {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.dsh-qqbot-image-lightbox .qqbot-lightbox-mask {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.84);
}
.dsh-qqbot-image-lightbox .qqbot-lightbox-img {
  position: relative;
  z-index: 1;
  max-width: 92vw;
  max-height: 90vh;
  border-radius: 12px;
  object-fit: contain;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.45);
}
.dsh-qqbot-image-lightbox .qqbot-lightbox-close {
  position: absolute;
  top: 18px;
  right: 18px;
  z-index: 2;
  width: 36px;
  height: 36px;
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 50%;
  corner-shape: round;
  background: rgba(20, 24, 32, 0.72);
  color: #fff;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}
.dsh-qqbot-image-lightbox .qqbot-lightbox-close:hover { background: rgba(20, 24, 32, 0.92); }
.dsh-qqbot-image-lightbox .qqbot-lightbox-close:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
`

export function installImageGeneration(
  ctx: Context,
  scope: { isQqbot(id: string): boolean; subscribe(listener: () => void): () => void },
  ui?: UiState,
): ImageStore {
  const sessions = new Map<string, ImageSession>()
  const get = (sessionId: string): ImageSession | undefined => {
    if (!scope.isQqbot(sessionId)) return undefined
    const existing = sessions.get(sessionId)
    if (existing) return existing
    const next = new ImageSession(sessionId, changed => {
      const reference = ctx.sessions.retain(sessionId as PropsRuntime<'conversation.chat.turnTail'>['sessionId'], { source: 'qqbotImages' })
      void reference.ready.catch(() => {})
      const events = reference.binding.eventSource
      const stop = events.subscribe(() => {
        const { change } = events.getSnapshot()
        if (change.kind === 'replace' || (change.kind === 'append' && change.entries.some(entry =>
          entry.type === 'event' && entry.event.type === 'user/message' && entry.event.surfaceOp !== 'append'))) changed()
      })
      return () => { stop(); reference.release() }
    })
    sessions.set(sessionId, next)
    return next
  }
  const store: ImageStore = { get, isQqbot: scope.isQqbot, subscribe: scope.subscribe }

  function Tail(props: PropsRuntime<'conversation.chat.turnTail'>) {
    const qq = useSyncExternalStore(scope.subscribe, () => scope.isQqbot(props.sessionId))
    useSyncExternalStore(ui?.subscribe ?? NO_SUBSCRIBE, ui?.getVersion ?? ZERO)
    const state = useMemo(() => qq ? get(props.sessionId) : undefined, [qq, props.sessionId])
    if (!state || !props.turn.start) return null
    const turnTail = props.turn.data?.get('turn-tail')
    if (!turnTail || turnTail.closing !== null) return null
    return <FallbackTail state={state} sessionId={props.sessionId} turn={props.turn.turn}
      startSeq={props.turn.start.seq} seq={props.seq} ui={ui} />
  }

  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail', id: 'qqbot-images', order: 100,
  }, Tail))
  ctx.effect(() => {
    const style = document.createElement('style')
    style.textContent = IMAGE_TAIL_CSS
    document.head.append(style)
    return () => { style.remove(); for (const state of sessions.values()) state.dispose(); sessions.clear() }
  }, 'qqbot: image display')
  return store
}
