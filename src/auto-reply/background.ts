/** Optional host timers for an extension explicitly enabled in one QQ session. */
export type BackgroundCloseReason = 'disposed' | 'unavailable' | 'error' | 'reset'

export interface BackgroundReplyHooks {
  delaySeconds(): number | null
  wake(send: (text: string, summary: string) => void): void
  userInput(): void
  closed(reason: BackgroundCloseReason): void
}

export interface BackgroundReplyHandle {
  reschedule(): void
  dueAt(): number | undefined
  dispose(): void
}

interface Active {
  hooks: BackgroundReplyHooks
  timer?: ReturnType<typeof setTimeout>
  due?: number
}

export class BackgroundReplies {
  private readonly sessions = new Map<string, Active>()

  constructor(private readonly port: {
    available(id: string): { allowed: boolean; busy: boolean }
    ordinaryEnabled(id: string): boolean
    send(id: string, text: string, summary: string): void
    cancelPending(id: string): void
    warn(error: unknown): void
  }) {}

  owns(id: string): boolean { return this.sessions.has(id) }

  open(id: string, hooks: BackgroundReplyHooks): BackgroundReplyHandle {
    if (!this.port.available(id).allowed) throw new Error('请在未归档的 QQ Bot 会话中开启剧情接话。')
    if (this.owns(id) || this.port.ordinaryEnabled(id)) throw new Error('本会话已开启其他自动接话，请先关闭。')
    const row: Active = { hooks }
    this.sessions.set(id, row)
    return {
      reschedule: () => { if (this.sessions.get(id) === row) this.idle(id) },
      dueAt: () => row.due,
      dispose: () => { if (this.sessions.get(id) === row) this.close(id) },
    }
  }

  busy(id: string): void {
    const row = this.sessions.get(id)
    if (!row) return
    clearTimeout(row.timer)
    delete row.timer
    delete row.due
  }

  idle(id: string): void {
    const row = this.sessions.get(id)
    if (!row) return
    this.busy(id)
    const state = this.port.available(id)
    if (!state.allowed) { this.close(id, 'unavailable'); return }
    if (state.busy) return
    try {
      const seconds = row.hooks.delaySeconds()
      if (seconds === null) return
      if (!Number.isFinite(seconds) || seconds < 5 || seconds > 3600) throw new Error('后台接话间隔超出范围。')
      row.due = Date.now() + seconds * 1000
      row.timer = setTimeout(() => {
        this.busy(id)
        if (this.sessions.get(id) !== row) return
        const now = this.port.available(id)
        if (!now.allowed) { this.close(id, 'unavailable'); return }
        if (now.busy) return
        let canSend = true
        try {
          row.hooks.wake((text, summary) => {
            if (!canSend || this.sessions.get(id) !== row) throw new Error('接话已失效。')
            canSend = false
            this.port.send(id, text, summary)
          })
        } catch (error) { this.port.warn(error); this.close(id, 'error') }
        finally { canSend = false }
      }, seconds * 1000)
      row.timer.unref?.()
    } catch (error) { this.port.warn(error); this.close(id, 'error') }
  }

  userInput(id: string): void {
    const row = this.sessions.get(id)
    if (!row) return
    this.busy(id)
    this.port.cancelPending(id)
    try { row.hooks.userInput() } catch (error) { this.port.warn(error); this.close(id, 'error') }
  }

  close(id: string, reason: BackgroundCloseReason = 'disposed'): void {
    const row = this.sessions.get(id)
    if (!row) return
    this.busy(id)
    this.sessions.delete(id)
    this.port.cancelPending(id)
    try { row.hooks.closed(reason) } catch (error) { this.port.warn(error) }
  }

  clear(reason: BackgroundCloseReason = 'disposed'): void { for (const id of this.sessions.keys()) this.close(id, reason) }
}
