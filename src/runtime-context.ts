/** DSH 的 runtime-context 是整份替换。首次和失去依据时交给宿主，
 * 平常的独立变化以 pre-step 上下文通知追加，避免一个字段替换其他状态。 */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createUserMessage, type Message, type UserMessage } from '@deepseek-ai/dsh-llm'
import { CONTEXT_NAME } from './order.ts'
import { resolveText, runtimeLine, type QqbotRegistryStore, type QqbotSession } from './registry.ts'
import type { TurnHandle } from './role-dynamics/contracts.ts'
import { renderModelProjection, UPDATE_TOOL } from './role-dynamics/model.ts'
import { dynamicsUpdate, visibleDynamics, type VisibleDynamics } from './role-dynamics/updates.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'qqbot-context-update': { kind: 'qqbot-context-update'; form: 'notice'; summary: string }
  }
}

function runtimeRows(store: QqbotRegistryStore, session: QqbotSession): Map<string, string> {
  const rows = new Map<string, string>()
  for (const item of store.snapshot().runtime) {
    const text = resolveText(item.text, session)
    if (text) rows.set(item.name, runtimeLine(item.name, text))
  }
  return rows
}

export function renderRuntime(store: QqbotRegistryStore, session: QqbotSession): string {
  return [...runtimeRows(store, session).values()].join('\n')
}

interface Frame {
  rows: Map<string, string>
  dynamics: VisibleDynamics | undefined
}
interface Snapshot { runtime: string; dynamics: string }
interface Pending { frame: Frame; message: UserMessage; evidence: readonly Message[] }
const SOURCE = 'qqbot-context-update'
const RECOVERY = 'QQ 状态已重新同步。\n'

function escapeReminder(text: string): string {
  return text.replace(/<\/system-reminder\s*>/gi, tag => '<\\' + tag.slice(1))
}

function snapshotOf(message: Message): Snapshot | undefined {
  const source = message.source as { kind: string; sections?: readonly { name: string; text: string }[] }
  if (message.role !== 'user' || source.kind !== 'runtime-context' || !source.sections) return
  const read = (name: string) => source.sections!.find(section => section.name === name)?.text ?? ''
  return { runtime: read(CONTEXT_NAME.RUNTIME), dynamics: read(CONTEXT_NAME.ROLE_DYNAMICS) }
}

function changedRows(previous: Map<string, string>, rows: Map<string, string>): string[] {
  const changes: string[] = []
  for (const [name, text] of rows) if (previous.get(name) !== text) changes.push(text)
  for (const name of previous.keys()) {
    if (rows.has(name)) continue
    changes.push(name === 'device-actions' ? '此前的可选动作目录已失效。' : `${name}: 已撤销`)
  }
  return changes
}

/** 只跟踪当前 Agent 的可见投影和证明它的消息。候选组装、被拒绝的步骤均不算准入。 */
export class RuntimeContext {
  turn: TurnHandle | undefined
  private base: Snapshot | undefined
  private last: Frame | undefined
  private pending: Pending | undefined
  private readonly evidence = new Set<Message>()
  private checkedGeneration: number | undefined
  private recovery = false
  constructor(private readonly agent: Agent, private readonly store: QqbotRegistryStore) {}

  private frame(): Frame {
    return { rows: runtimeRows(this.store, { id: this.agent.id }), dynamics: visibleDynamics(this.turn) }
  }

  /** 两个 required provider 在溢出重试时仍会调用。基线未丢失时保持相同的宿主快照。 */
  runtime(): string {
    this.checkHistory()
    return this.base?.runtime ?? (this.recovery ? RECOVERY : '') + renderRuntime(this.store, { id: this.agent.id })
  }

  dynamics(): string {
    this.checkHistory()
    return this.base?.dynamics ?? (this.turn ? renderModelProjection(this.turn.projection) : '')
  }

  reset(): void {
    this.base = this.last = this.pending = undefined
    this.evidence.clear()
    this.checkedGeneration = undefined
    this.recovery = false
  }

  // 普通追加不动既有消息。影子替换、消息投影或溢出重试时，重新核对当前可见性。
  private checkHistory(history?: readonly Message[]): void {
    if (!this.last) return
    const generation = this.agent.session.surface?.contentGeneration
    if (generation !== undefined && this.checkedGeneration === generation) return
    const visible = new Set(history ?? this.agent.session.deriveMessages())
    this.checkedGeneration = generation
    for (const item of this.evidence) {
      if (visible.has(item)) continue
      const previous = this.base
      this.reset()
      this.recovery = !!previous && visible.size > 0 && !previous.runtime.startsWith(RECOVERY)
      break
    }
  }

  observe(message: UserMessage): void {
    if (message.source.kind === SOURCE && this.pending?.message.id === message.id
      && JSON.stringify(this.pending.message.content) === JSON.stringify(message.content)) {
      this.last = this.pending.frame
      this.evidence.add(message)
      this.pending.evidence.forEach(item => this.evidence.add(item))
      this.pending = undefined
      return
    }
    const snapshot = snapshotOf(message)
    if (!snapshot) return
    this.reset()
    this.adopt(snapshot, message)
  }

  private adopt(snapshot: Snapshot, message: Message): boolean {
    const frame = this.frame()
    const runtime = [...frame.rows.values()].join('\n')
    if ((snapshot.runtime !== runtime && snapshot.runtime !== RECOVERY + runtime)
      || snapshot.dynamics !== (frame.dynamics ? renderModelProjection(frame.dynamics.projection) : '')) return false
    // 消息投影可能只裁掉正文，保留原 id 和 source.sections。仅元数据相同不能作为依据。
    const text = message.content.map(block => block.type === 'text' ? block.text : '').join('')
    if (!text.includes(escapeReminder(snapshot.runtime)) || !text.includes(escapeReminder(snapshot.dynamics))) {
      this.recovery = !snapshot.runtime.startsWith(RECOVERY)
      return false
    }
    this.base = snapshot
    this.last = frame
    this.evidence.add(message)
    return true
  }

  propose(messages: readonly UserMessage[]): UserMessage | undefined {
    this.pending = undefined
    const history = this.agent.session.deriveMessages()
    this.checkHistory(history)
    if (this.last && messages.some(message => snapshotOf(message))) this.reset()
    if (!this.last) {
      const index = history.findLastIndex(message => !!snapshotOf(message))
      const previous = history[index]
      if (previous && this.adopt(snapshotOf(previous)!, previous)
        && history.slice(index + 1).some(message => message.source.kind === SOURCE
          || (message.role === 'assistant' && message.content.some(block => block.type === 'tool-call' && block.name === UPDATE_TOOL)))) {
        // 冷恢复后，先前增量可能只留下一部分。即使数值恰好回到初值，也要覆盖残余通知。
        this.reset()
        this.recovery = !snapshotOf(previous)!.runtime.startsWith(RECOVERY)
      }
      return
    }
    const frame = this.frame()
    const { text, evidence } = dynamicsUpdate(this.last.dynamics, this.turn, history)
    const lines = changedRows(this.last.rows, frame.rows)
    if (text) lines.push(text)
    if (!lines.length) {
      // 唯一可以不等新消息就采纳的变化，已有已结算且仍可见的工具消息证明。
      this.last = frame
      evidence.forEach(item => this.evidence.add(item))
      return
    }
    const body = escapeReminder(lines.join('\n'))
    const message = createUserMessage({
      content: [{ type: 'text', text: `<system-reminder>\n${body}\n</system-reminder>` }],
      source: { kind: SOURCE, form: 'notice', summary: 'QQ 状态更新' },
    })
    this.pending = { frame, message, evidence }
    return message
  }
}

const contexts = new WeakMap<Agent, RuntimeContext>()
export function runtimeFor(agent: Agent): RuntimeContext | undefined { return contexts.get(agent) }

export function trackRuntime(ctx: Context, store: QqbotRegistryStore): void {
  const sessions = new Map<Agent['session'], Agent>()
  const remove = (agent: Agent) => { contexts.delete(agent); sessions.delete(agent.session) }
  ctx.on('agent/created', ({ agent }) => {
    if (typeof agent.session.deriveMessages !== 'function') return
    sessions.set(agent.session, agent)
    contexts.set(agent, new RuntimeContext(agent, store))
  })
  ctx.on('agent/disposed', ({ agent }) => remove(agent))
  ctx.effect(() => () => { for (const agent of sessions.values()) remove(agent) }, 'qqbot: runtime contexts')
  ctx.on('session/event', (session, event) => {
    const agent = sessions.get(session)
    if (!agent) return
    const state = contexts.get(agent)
    if (event.type === 'compaction/summary') state?.reset()
    if (event.type === 'user/message') state?.observe(event.data)
  })
  ctx.on('agent/pre-step', async ({ agent, signal, step }, next) => {
    const decision = await next()
    const state = contexts.get(agent)
    if (!state || decision.kind === 'reject' || signal.aborted) return decision
    // 回复结束后宿主还会空探一次队列。不能仅因设备或语音改变就额外唤醒模型。
    if (!decision.messages.length && (step === 1 || agent.session.deriveMessages().at(-1)?.role !== 'tool')) return decision
    const message = state.propose(decision.messages)
    return message ? { ...decision, messages: [...decision.messages, message] } : decision
  }, { prepend: true })
}
