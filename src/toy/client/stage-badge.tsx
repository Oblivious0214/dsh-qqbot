/** 气泡旁只读标注，参考旧 dsh-serveu 的 client/stage-display.jsx；同一作者，以 MIT 重写。 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { IconRefreshOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ToyController, QqbotSegments } from './controller.ts'
import { countdownLabel, type SegmentAnnotationProps } from './stage-display.ts'

export function StageBadge({ controller, session, reply, stages, index, playback }: SegmentAnnotationProps & { controller: ToyController }) {
  const toy = useSyncExternalStore(controller.subscribe, controller.getSnapshot)
  const [, tick] = useState(0)
  const options = toy.settings?.display ?? { actions: false, countdown: false }
  const state = playback()
  const tail = controller.tailPlayback(session, reply, index)
  const ticking = options.countdown && index === state?.index && (state.status === 'running' && state.remainingMs > 0
    || state.status === 'complete' && tail !== undefined && !tail.paused)
  useEffect(() => {
    if (!ticking) return
    const timer = setInterval(() => { tick(value => value + 1) }, 100)
    return () => { clearInterval(timer) }
  }, [ticking])
  const stage = controller.stageAnnotation(session, reply, stages, index)
  const action = options.actions ? stage.label : undefined
  const replay = options.actions && !stage.continued && stage.intent ? controller.replayState(session, reply, index) : undefined
  const timer = options.countdown ? countdownLabel(index, state, tail) : undefined
  if (!replay && action === undefined && timer === undefined) return null
  const description = [action, timer].filter(Boolean).join('；')
  // 生成内容不进入 DOM 文本节点和正文复制源；可访问名称供读屏使用。
  return <span className="dsh-toy-stage-info" role={description ? 'note' : undefined} aria-label={description ? `第 ${index + 1} 段：${description}` : undefined}>
    {action !== undefined && <span aria-hidden="true" data-label={action} />}
    {replay && <button type="button" className="dsh-toy-replay" disabled={replay.disabled} title={replay.title} aria-label={replay.title}
      onClick={() => controller.replayStage(session, reply, stages, index)}>
      {replay.playing ? <span aria-hidden="true">■</span> : <IconRefreshOutlineRegular size={14} />}
    </button>}
    {timer !== undefined && <span aria-hidden="true" data-label={timer} />}
  </span>
}

/** 设备联动启用时登记段落标注；动作文字与重放按钮同受 display.actions 控制，停用时撤销。 */
export function installStageBadges(segments: QqbotSegments, controller: ToyController): () => void {
  const annotate = segments.annotate?.bind(segments)
  if (annotate === undefined) return () => {}
  const Badge = (props: SegmentAnnotationProps) => <StageBadge {...props} controller={controller} />
  let remove: (() => void) | undefined
  const refresh = () => {
    const enabled = controller.getSnapshot().enabled
    if (enabled && remove === undefined) remove = annotate(Badge)
    else if (!enabled && remove !== undefined) { remove(); remove = undefined }
  }
  const unsubscribe = controller.subscribe(refresh)
  refresh()
  return () => { unsubscribe(); remove?.() }
}

export const STAGE_CSS = `
[data-qqbot] [data-qqbot-reply] .dsh-toy-stage-info {
  display: flex; align-items: center; flex-wrap: wrap; gap: 2px 12px; margin: -2px 0 8px; padding: 0 4px;
  color: var(--dsw-alias-text-secondary, #777); font-size: 11px; line-height: 1.6;
  font-variant-numeric: tabular-nums; user-select: none; overflow-wrap: anywhere;
}
[data-qqbot] .dsh-toy-replay { display: inline-flex; align-items: center; padding: 2px; color: inherit; background: transparent; border: 0; cursor: pointer; }
[data-qqbot] .dsh-toy-replay:disabled { opacity: .45; cursor: default; }
[data-qqbot] [data-qqbot-reply] .dsh-toy-stage-info > span::before { content: attr(data-label); }
`
