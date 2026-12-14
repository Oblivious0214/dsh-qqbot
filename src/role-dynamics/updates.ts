/** 只比较已授权的模型投影。隐藏字段和条件名称不会进入更新文本。 */
import type { Message } from '@deepseek-ai/dsh-llm'
import type { SettledCall, TurnHandle } from './contracts.ts'
import { renderModelProjection, UPDATE_TOOL } from './model.ts'
import type { ModelProjection, StateValue } from './types.ts'

export interface VisibleDynamics {
  readonly turnToken: string
  readonly roleId: string
  readonly generation: string
  readonly projection: ModelProjection
}

export function visibleDynamics(turn: TurnHandle | undefined): VisibleDynamics | undefined {
  if (!turn || (!turn.projection.fields.length && !turn.projection.texts.length)) return
  return { turnToken: turn.token, roleId: turn.snapshot.roleId, generation: turn.snapshot.generation, projection: turn.projection }
}

/** 已结算的调用还须在当前投影里同时保留精确参数和对应的成功结果。 */
function visibleCall(history: readonly Message[], proof: SettledCall, value: StateValue): readonly Message[] | undefined {
  const index = history.findLastIndex(message => message.id === proof.assistantId)
  const assistant = history[index]
  if (assistant?.role !== 'assistant') return
  const calls = assistant.content.filter(block => block.type === 'tool-call' && block.id === proof.callId)
  const call = calls[0]
  if (calls.length !== 1 || call?.type !== 'tool-call' || call.name !== UPDATE_TOOL) return
  const result = history.findLast(message => message.id === proof.resultId)
  if (result?.role !== 'tool' || result.toolCallId !== proof.callId || result.isError !== false || history.indexOf(result) <= index) return
  const block = result.content[0]
  if (result.content.length !== 1 || block?.type !== 'text') return
  try {
    const input: unknown = JSON.parse(call.arguments)
    if (!input || typeof input !== 'object' || !('changes' in input) || !Array.isArray(input.changes)) return
    const changes = input.changes.filter(item => item?.name === proof.field)
    if (changes.length !== 1 || changes[0].value !== value || JSON.parse(block.text)?.accepted !== true) return
    return [assistant, result]
  } catch { return }
}

function sameFields(a: ModelProjection, b: ModelProjection): boolean {
  const schema = (p: ModelProjection) => p.fields.map(({ value: _, ...field }) => field)
  return JSON.stringify(schema(a)) === JSON.stringify(schema(b))
}

function stageChanges(before: readonly string[], after: readonly string[]): string[] {
  if (JSON.stringify(before) === JSON.stringify(after)) return []
  const removed = before.filter(text => !after.includes(text))
  const added = after.filter(text => !before.includes(text))
  const lines: string[] = []
  if (removed.length && removed.length === before.length) lines.push('此前的动态设定已失效。')
  else for (const text of new Set(removed)) {
    // 只引用已给模型的正文。若开头相同，取能区分仍生效条目的短片段。
    const shared = after.filter(item => before.includes(item))
    const chars = Array.from(text)
    let start = 0
    while (shared.some(item => item.includes(chars.slice(start, start + 20).join('')))) {
      if (start + 20 >= chars.length) {
        // 旧文被仍有效的正文完整包含时，泛指会误撤销，一次重列当前设定。
        return ['此前的动态设定已失效。', '新生效的动态设定：', ...after]
      }
      start += 10
    }
    const quote = (start ? '…' : '') + chars.slice(start, start + 20).join('') + (start + 20 < chars.length ? '…' : '')
    lines.push(`此前的动态设定「${quote}」已失效。`)
  }
  if (added.length) lines.push('新生效的动态设定：', ...added)
  return lines
}

export function dynamicsUpdate(
  before: VisibleDynamics | undefined, turn: TurnHandle | undefined, history: readonly Message[],
): { text: string; evidence: readonly Message[] } {
  const now = visibleDynamics(turn)
  if (!now) return { text: before ? '此前的角色状态和动态设定已失效。' : '', evidence: [] }
  if (!before || before.roleId !== now.roleId || before.generation !== now.generation
    || !sameFields(before.projection, now.projection)) {
    return { text: (before ? '此前的角色状态和动态设定已失效。\n' : '') + renderModelProjection(now.projection), evidence: [] }
  }
  const changes: [string, StateValue][] = []
  const evidence = new Set<Message>()
  for (const [index, field] of now.projection.fields.entries()) {
    const clarify = before.turnToken !== now.turnToken && turn?.corrections?.includes(field.name)
    if (before.projection.fields[index]?.value === field.value && !clarify) continue
    const proof = turn?.settled?.find(item => item.field === field.name)
    const visible = proof && visibleCall(history, proof, field.value)
    if (visible) visible.forEach(message => evidence.add(message))
    else changes.push([field.name, field.value])
  }
  const updates = stageChanges(before.projection.texts, now.projection.texts)
  if (changes.length) updates.unshift(`当前状态：${JSON.stringify(Object.fromEntries(changes))}`)
  return { text: updates.join('\n'), evidence: [...evidence] }
}
