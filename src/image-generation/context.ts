import type { Agent } from '@deepseek-ai/dsh-agent'
import type { HistoryHost } from '../role-dynamics/host-history.ts'
import type { HistoryEvent } from '../role-dynamics/history.ts'
import { splitReplyOptions } from '../auto-reply/reply-options.ts'
import { parseFinishedReply, stripTimedReply } from '../vendor/dialogue-timing/protocol.js'
import { isRecord } from '../storage.ts'

export interface ImageInput {
  request: string
  sceneHint: string
  recentMessages: { role: 'user' | 'assistant'; text: string }[]
  character: { name: string; appearance: string; loraTriggers?: string }
}

export interface ImageTurn {
  session: string
  turn: number
  startSeq: number
  userMessageId: string
  userMessageSeq: number
}

function textContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.flatMap(block => isRecord(block) && block['type'] === 'text' && typeof block['text'] === 'string' ? [block['text']] : []).join('')
}

function userMessage(event: HistoryEvent) {
  if (event.type !== 'user/message' || !isRecord(event.data)) return
  const { id, source, content } = event.data
  if (typeof id === 'string' && isRecord(source) && source['kind'] === 'user') {
    return { id, text: textContent(content) }
  }
}

export async function readImageHistory(query: HistoryHost['sessionQuery'], agent: Agent) {
  const end = agent.session.seq
  const visible = new Set<number>(agent.session.surface.nodes)
  using history = await query.observeSession(agent.id, { projections: 'none' })
  if (history.header.id !== agent.id || history.cursor + 1 < end) throw new Error('暂时无法读取当前对话')
  const prefix = history.events.slice(0, end)
  return { events: prefix.slice(history.inheritedEventCount), visible, replaced: replacedByHuman(prefix) }
}

function replacedByHuman(events: readonly HistoryEvent[]) {
  const surface: number[] = []
  const replaced = new Set<number>()
  for (const event of events) {
    const op = event['surfaceOp']
    if (op === 'append') { surface.push(event.seq); continue }
    if (!isRecord(op) || op['op'] !== 'replace' || typeof op['startSeq'] !== 'number' || typeof op['endSeq'] !== 'number') continue
    const first = surface.indexOf(op['startSeq'])
    const last = surface.indexOf(op['endSeq'])
    if (first < 0 || last < first) continue
    // Sources can cite additional events. Only nodes shadowed on the ordered surface are replaced.
    const shadowed = surface.splice(first, last - first + 1, event.seq)
    if (userMessage(event) && event.sourceEventSeqs) {
      for (const seq of shadowed) if (event.sourceEventSeqs.includes(seq)) replaced.add(seq)
    }
  }
  return replaced
}

export function findImageTurn(events: readonly HistoryEvent[], owner: ImageTurn, replaced = replacedByHuman(events)) {
  const start = events.find(event => event.seq === owner.startSeq)
  const request = events.find(event => event.seq === owner.userMessageSeq)
  if (!start || start.type !== 'turn/start' || !isRecord(start.data) || start.data['turn'] !== owner.turn
    || !request || request.seq <= start.seq || userMessage(request)?.id !== owner.userMessageId) return false
  return !replaced.has(request.seq)
    && !events.some(event => event.seq > start.seq && event.seq < request.seq && event.type === 'turn/start')
}

export function captureImageInput(
  session: string, history: Pick<Awaited<ReturnType<typeof readImageHistory>>, 'events' | 'visible'>,
  sceneHint: string,
): { owner: ImageTurn; input: Omit<ImageInput, 'character'> } | undefined {
  const { events, visible } = history
  const start = events.findLastIndex(event => event.type === 'turn/start')
  const anchor = events[start]
  if (!anchor || !isRecord(anchor.data) || typeof anchor.data['turn'] !== 'number') return
  const thisTurn = events.slice(start + 1)
  if (thisTurn.some(event => event.type === 'turn/end')) return
  // The first claimed user message owns the turn. A later steering message cannot authorize an automatic turn.
  const claimed = thisTurn.find(event => event.type === 'user/message' && isRecord(event.data)
    && isRecord(event.data['source']) && event.data['source']['kind'] !== 'runtime-context')
  if (!claimed || !userMessage(claimed)) return
  const current = thisTurn.findLast(event => visible.has(event.seq) && userMessage(event) !== undefined)
  const message = current && userMessage(current)
  if (!current || !message?.text.trim() || message.text.length > 16_000) return
  const selected: { seq: number; role: 'user' | 'assistant'; text: string }[] = [
    { seq: current.seq, role: 'user', text: message.text.trim().slice(0, 600) },
  ]
  let remaining = 2400 - selected[0]!.text.length
  for (let index = events.length - 1; index >= 0 && selected.length < 6 && remaining > 0; index--) {
    const event = events[index]!
    if (event === current || !visible.has(event.seq)) continue
    const user = userMessage(event)
    let text = user?.text ?? ''
    if (!user && event.type === 'assistant/message' && isRecord(event.data) && isRecord(event.data['message'])) {
      const raw = textContent(event.data['message']['content']).replace(/\[\/qq\](?=\[qq-replies\])/gu, '[/qq]\n')
      const body = splitReplyOptions(raw, false).body
      try { text = parseFinishedReply(body)?.stages.map(stage => stage.text).join('\n') ?? stripTimedReply(body) }
      catch { text = stripTimedReply(body) }
      text = text.replace(/!?\[[^\]\r\n]*\]\([^\r\n)]*\)|\[表情:[^\]\r\n]*\]/gu, '')
    }
    text = text.trim().slice(0, Math.min(remaining, 600))
    if (!text) continue
    selected.push({ seq: event.seq, role: user ? 'user' : 'assistant', text })
    remaining -= text.length
  }
  return {
    owner: { session, turn: anchor.data['turn'], startSeq: anchor.seq, userMessageId: message.id, userMessageSeq: current.seq },
    input: { request: message.text, sceneHint, recentMessages: selected.sort((a, b) => a.seq - b.seq).map(({ role, text }) => ({ role, text })) },
  }
}
