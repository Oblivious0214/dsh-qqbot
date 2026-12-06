import { Service, type Context } from '@deepseek-ai/cordis'
import type { ToyController } from './controller.ts'
import type { MotionPoint } from '../motion-library/script.ts'

export interface DeviceSession {
  readonly id: string
  readonly signal: AbortSignal
  play(points: readonly MotionPoint[], loop?: boolean): void
  stop(): void
  pause(): void
}

declare module '@deepseek-ai/cordis' {
  interface Context { qqbotDevice: DeviceExtensionService }
}

/** An extension receives a revocable handle only while the user has attached a ready device. */
export class DeviceExtensionService extends Service {
  constructor(ctx: Context, private readonly controller: ToyController) { super(ctx, 'qqbotDevice') }

  inspect(session: string) {
    const state = this.controller.getSnapshot()
    if (state.owner !== session || !state.enabled) return undefined
    const live = this.controller.livePlayback(session)
    return { linked: state.transport.phase === 'ready', paused: state.paused, kind: state.kind,
      position: live?.position, action: state.mode === 'extension' ? '扩展轨迹' : live?.action,
      speed: live?.speed, range: state.liveMotion?.bounds }
  }

  listen(open: (session: DeviceSession) => void): () => void {
    const controller = this.controller
    return this.ctx.effect(() => {
      let current: { id: string; abort: AbortController } | undefined
      const close = () => {
        const old = current
        current = undefined
        if (old === undefined) return
        old.abort.abort()
        controller.stopExtension(old.id, old.abort)
      }
      const update = () => {
        const id = controller.extensionSession()
        if (id === current?.id) return
        close()
        if (id === undefined || current !== undefined) return
        const abort = new AbortController()
        current = { id, abort }
        open({
          id, signal: abort.signal,
          play: (points, loop = false) => { if (!abort.signal.aborted) controller.playExtension(id, points, loop, abort) },
          stop: () => { if (!abort.signal.aborted) controller.stopExtension(id, abort) },
          pause: () => { if (!abort.signal.aborted) controller.pause('设备已暂停，请在 QQ Bot 联动页手动继续。') },
        })
      }
      const unsubscribe = controller.subscribe(update)
      update()
      return () => { unsubscribe(); close() }
    }, 'qqbot: device extension')
  }
}
