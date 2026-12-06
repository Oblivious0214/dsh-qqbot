import { useLayoutEffect, useSyncExternalStore } from 'react'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { ToyController, ToySnapshot, TransportKind } from './controller.ts'
import { TAKEOVER_DETAIL } from './status.ts'
import { chatActivity, submissionActivity } from '../../vendor/dialogue-timing/interruptions.js'
import { ROOT_CLASS } from './panel-styles.ts'

/** dsh-qqbot 注册的预设 id。按值比较，不引用 dsh-qqbot 的代码。 */
export const QQBOT_PRESET = 'qqbot'

/** 连接方式和服务地址只跟这台浏览器有关，存在 localStorage。 */
export interface ConnectionPrefs {
  readonly kind: TransportKind
  readonly address: string
}

export interface ToyInjected {
  readonly controller: ToyController
  readonly connection: { get(): ConnectionPrefs; set(prefs: ConnectionPrefs): void }
}

export function useToy(controller: ToyController): ToySnapshot {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot)
}

type ButtonProps = PropsRuntime<'conversation.input.left'> & InjectFace<ToyInjected>

/** 输入栏左侧不可关闭的暂停／继续按钮。标准会话里渲染 null。 */
export function ToyButton(props: ButtonProps) {
  const preset = props.useSessions((state) => {
    // agentPreset 来自 agent-preset-registry 的 projection；按字段名读，不为它多引一个包。
    const value = (state.byId[props.sessionId]?.projectionValues as Record<string, unknown> | undefined)?.['agentPreset']
    return typeof value === 'string' ? value : undefined
  })
  if (preset !== QQBOT_PRESET) return null
  return <QqbotToyButton {...props} />
}

function QqbotToyButton({ sessionId, controller, useChat, useSession }: ButtonProps) {
  const toy = useToy(controller)
  const chat = useChat(chatActivity)
  const submissions = useSession(submissionActivity)
  const generating = useSession(s => s.running || s.pendingSubmissions.length > 0)
  useLayoutEffect(() => { controller.observeInput(sessionId, chat, submissions, generating) }, [controller, sessionId, chat, submissions, generating, toy.owner])
  if (!toy.enabled) return null
  const mine = sessionId !== undefined && toy.owner === sessionId
  if (!mine) return null
  return <span className={ROOT_CLASS}>
    {toy.paused
      ? <button type="button" className="tb-trigger" title={toy.takeoverPaused ? TAKEOVER_DETAIL : undefined} disabled={toy.transport.phase !== 'ready'} onClick={() => { controller.resume() }}>继续设备</button>
      : <button type="button" className="tb-trigger" onClick={() => { controller.pause() }}>暂停设备</button>}
  </span>
}
