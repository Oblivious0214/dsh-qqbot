import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { DeviceExtensionService, type DeviceSession } from '../../src/toy/client/extension.ts'
import type { ToyAction, ToySettings, ToyView } from '../../src/toy/api-types.ts'
import type { ToyApi } from '../../src/toy/client/api.ts'
import { ToyController, type QqbotSegments, type SegmentHooks, type SegmentStage } from '../../src/toy/client/controller.ts'
import { defaultMotion } from '../../src/toy/core/config.ts'
import { hotkeyFromEvent, matchesHotkey, validHotkey, type KeyLike } from '../../src/toy/core/hotkey.ts'
import type { Intent } from '../../src/toy/core/intent.ts'
import { LAST_STAGE_STOP_MS } from '../../src/toy/core/safety.ts'
import { linkageStatus } from '../../src/toy/client/status.ts'
import { BadRequest, ToyHost } from '../../src/toy/index.ts'
import { defaultSettings } from '../../src/toy/settings.ts'
import { FakeClock, flush, MockTransport } from './fakes.ts'
// dsh-qqbot 的显示时钟源码（测试用，插件运行时不引用它）。
import { ReplyClock } from '../../src/client/reply-clock.ts'
import { parseTimedReply } from '../../src/vendor/dialogue-timing/protocol.js'

const full: Intent = { range: 'full', tier: 'low', action: '稳定节奏' }

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

/** 直接调真实的 ToyHost，和 HTTP 路由做同样的事。 */
class HostApi implements ToyApi {
  readonly host = new ToyHost(mkdtempSync(join(tmpdir(), 'toy-controller-')), () => {})
  readonly beacons: ToyAction[] = []
  async get(session?: string): Promise<ToyView> { return this.host.view(session) }
  async post(action: ToyAction): Promise<ToyView> {
    try {
      return this.host.view(this.host.apply(action))
    } catch (error) {
      throw error instanceof BadRequest ? new Error(`bad request: ${error.message}`) : error
    }
  }
  beacon(action: ToyAction): void { this.beacons.push(action); void this.post(action).catch(() => {}) }
}

class FakeSegments implements QqbotSegments {
  hooks: SegmentHooks | undefined
  received() { return new Map<string, number>() }
  pauses = 0
  register(hooks: SegmentHooks) { this.hooks = hooks; return () => { this.hooks = undefined } }
  pause() { this.pauses++; let done = false; return () => { if (!done) { done = true; this.pauses-- } } }
  /** 模拟 qqbot 时钟依次显示一条回复的段落。 */
  show(session: string, reply: string, stages: SegmentStage[], from = 0, to = stages.length) {
    const holds: (number | undefined)[] = []
    for (let i = from; i < to; i++) {
      const duration = this.hooks?.durations?.(session, reply, stages, i)
      const hold = typeof duration === 'function' ? duration(1000) : duration ?? 1000
      holds.push(hold)
      this.hooks?.revealed?.(session, reply, i, stages[i]!, i === stages.length - 1 ? undefined : hold)
    }
    return holds
  }
}

// 运动时段落节奏固定 1 秒，保护倒计时类用例沿用原时序；运动节奏单独测。
const settings = (patch: Partial<ToySettings> = {}): ToySettings => ({ ...defaultSettings(), enabled: true, display: { actions: true, countdown: true }, authorized: true, pacing: { seconds: 1 }, ...patch })

async function setup(patch: Partial<ToySettings> = {}) {
  const clock = new FakeClock()
  const transport = new MockTransport(clock)
  const api = new HostApi()
  api.host.settings.save(settings(patch))
  const controller = new ToyController({ api, kind: 'buttplug', transport: () => transport, clock })
  const segments = new FakeSegments()
  controller.connectSegments(segments)
  await controller.load()
  return { clock, transport, api, controller, segments }
}

describe('toy controller: attach and segments', () => {
  it('retries a timeout silently, clears the streak on success and disconnects on the second consecutive timeout', async () => {
    const { controller, api, transport } = await setup()
    await controller.attach('same')
    let request = deferred<ToyView>()
    const watch = vi.fn<NonNullable<ToyApi['watch']>>(() => request.promise)
    Object.assign(api, { watch })
    const watching = controller.watch()
    const timeout = new DOMException('deadline', 'TimeoutError')
    const view = api.host.view('same')
    const reply = async (result: ToyView | Error) => {
      const current = request
      request = deferred<ToyView>()
      if (result instanceof Error) current.reject(result)
      else current.resolve(result)
      await flush()
    }
    try {
      await reply(view)
      for (let i = 0; i < 2; i++) {
        expect(watch.mock.lastCall?.[0]).toBe(view.revision)
        await reply(timeout)
        expect(watch.mock.lastCall?.[0]).toBe(-1)
        expect(controller.getSnapshot()).toMatchObject({ owner: 'same', loadError: '' })
        expect(transport.state.phase).toBe('ready')
        if (i === 0) await reply(view)
      }
      await reply(timeout)
      expect(transport.state.phase).toBe('disconnected')
      expect(controller.getSnapshot().loadError).toContain('后台状态请求连续两次超时（约 50 秒）未返回')
    } finally {
      controller.dispose()
      request.resolve(view)
      await watching
    }
  })

  it('immediately disconnects on a non-timeout watch error', async () => {
    const { controller, api, transport } = await setup()
    await controller.attach('same')
    Object.assign(api, { watch: async () => { throw new Error('network failed') } })
    const watching = controller.watch()
    try {
      await flush()
      expect(transport.state.phase).toBe('disconnected')
      expect(controller.getSnapshot().loadError).toContain('联动同步已中断：network failed')
    } finally {
      controller.dispose()
      await watching
    }
  })

  it('hands a single client connection to a paused, initially disconnected page', async () => {
    const { controller: first, api, transport: old, clock } = await setup()
    await first.attach('same')
    const next = new MockTransport(clock)
    next.disconnect()
    next.connect = async () => {
      expect(old.state.phase).toBe('disconnected')
      next.setPhase('ready')
      return next.state
    }
    const second = new ToyController({ api, kind: 'buttplug', transport: () => next, clock })
    await second.load()
    const replacement = api.host.view('same').session!.ownerId!
    let deliver!: (view: ToyView) => void
    const watches = api as ToyApi
    watches.watch = (_revision, signal) => new Promise((resolve, reject) => {
      deliver = resolve
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    const watching = first.watch()
    try {
      await second.attach('same', replacement)
      second.resume()
      expect(second.getSnapshot().paused).toBe(true)
      deliver(api.host.view('same'))
      await flush()
      expect(first.getSnapshot().owner).toBeUndefined()
      await second.connect()
      first.manual(70)
      second.manual(70)
      await clock.advance(1000)
      expect([old.moves.length, next.moves.length]).toEqual([0, 0])
      second.resume()
      second.manual(70)
      await clock.advance(100)
      expect(next.moves).toHaveLength(1)
    } finally {
      first.dispose()
      second.dispose()
      await watching
    }
  })
  it('fences a pending packet when the ready target changes and never stops the replacement', async () => {
    const { controller, segments, transport, clock } = await setup()
    const move = transport.move.bind(transport)
    const completion = deferred<void>()
    transport.move = async (...args) => {
      const sent = await move(...args)
      await completion.promise
      return sent
    }
    await controller.attach('same')
    segments.show('same', 'reply', [{ text: 'a', motion: full }])
    await flush()
    expect(transport.moves).toHaveLength(1)
    const stops = transport.stops
    transport.state = { ...transport.state, targetGeneration: 2 }
    transport.setPhase('ready')
    completion.resolve()
    await clock.advance(10000)
    expect(controller.getSnapshot().owner).toBeUndefined()
    expect(transport.stops).toBe(stops)
    expect(transport.moves).toHaveLength(1)
    controller.dispose()
  })

  it('keeps accepted evidence until the next packet and preserves a critical warning on send', async () => {
    const { controller, segments, transport } = await setup()
    await controller.attach('s1')
    const play = (id: string) => segments.show('s1', id, [{ text: 'a', motion: full }])
    play('1:1')
    await flush()
    expect(transport.moves.length).toBeGreaterThan(0)
    controller.pause()
    await flush()
    controller.resume()
    expect(controller.getSnapshot().stops.get('s1')?.state).toBe('accepted')
    const count = transport.moves.length
    play('2:1')
    await flush()
    expect(transport.moves.length).toBeGreaterThan(count)
    expect(controller.getSnapshot().stops.has('s1')).toBe(false)
    // A failed barrier normally blocks playback. Seed the warning to exercise the send guard independently.
    controller['stops'].set('s1', { session: 's1', ownerId: undefined, generation: 0, kind: 'buttplug', state: 'failed' })
    const before = transport.moves.length
    controller.pause()
    await flush()
    controller.resume()
    play('3:1')
    await flush()
    expect(transport.moves.length).toBeGreaterThan(before)
    expect(controller.getSnapshot().stops.get('s1')?.state).toBe('failed')
    controller.dispose()
  })

  it('distinguishes idle and moving disconnects and releases each claim once', async () => {
    for (const manual of [true, false]) {
      const { controller, transport, segments, api } = await setup()
      for (const moving of [false, true]) {
        transport.setPhase('ready')
        await controller.attach('s1')
        if (moving) {
          segments.show('s1', '1:1', [{ text: 'a', motion: full }])
          await flush()
          expect(transport.moves.length).toBeGreaterThan(0)
        }
        const count = api.beacons.length
        if (manual) controller.disconnect()
        else transport.setPhase('disconnected')
        const snapshot = controller.getSnapshot()
        expect(snapshot.stops.get('s1')?.state).toBe(moving ? 'lost' : undefined)
        expect(snapshot.transition?.kind).toBe(manual ? undefined : 'disconnected')
        if (manual) expect(controller.lastInterruption('s1')).toContain('用户主动断开')
        else expect(linkageStatus(snapshot, 's1').label).toBe('需要重新接入')
        expect(api.beacons.slice(count)).toEqual([expect.objectContaining({ action: 'session.detach', session: 's1' })])
        await flush()
      }
      controller.dispose()
    }
  })

  it('retains stop evidence for the original session after a rejected barrier', async () => {
    const { controller, transport, clock } = await setup()
    await controller.attach('s')
    const barrier = deferred<void>()
    transport.stop = () => barrier.promise
    controller.pause()
    expect(controller.getSnapshot().stops.get('s')?.state).toBe('pending')
    controller.resume()
    controller.manual(50)
    barrier.reject(new Error('mock refusal'))
    await flush()
    controller.manual(60)
    await clock.advance(5000)
    expect(transport.moves).toHaveLength(0)
    expect(controller.getSnapshot().stops.get('s')?.state).toBe('failed')
    await controller.detach()
    controller.disconnect()
    await controller.revoke()
    expect(controller.getSnapshot().stops.get('s')).toMatchObject({ state: 'failed', detail: 'mock refusal' })
    expect(controller.getSnapshot().stops.has('other')).toBe(false)
    controller.dispose()
  })
  it('revokes pending extension handles on pause, session switch and consumer unload', async () => {
    const { controller, clock, transport } = await setup()
    const root = new Context()
    const service = await root.plugin(DeviceExtensionService, controller)
    const opened: DeviceSession[] = []
    const consumer = await root.plugin({ name: 'test-device-source', inject: ['qqbotDevice'],
      apply(ctx: Context) { ctx.qqbotDevice.listen(handle => opened.push(handle)) } })
    expect(opened).toHaveLength(0)
    await controller.attach('first')
    const old = opened.at(-1)!
    expect(old.id).toBe('first')
    controller.pause()
    expect(old.signal.aborted).toBe(true)
    controller.resume()
    await controller.attach('second')
    const points = [{ at: 0, pos: 35 }, { at: 700, pos: 65 }]
    old.play(points)
    expect(transport.moves).toHaveLength(0)
    opened.at(-1)!.play(points)
    await clock.advance(100)
    expect(transport.moves).toHaveLength(1)
    await consumer.dispose()
    expect(opened.at(-1)!.signal.aborted).toBe(true)
    expect(controller.getSnapshot().moving).toBe(false)
    await service.dispose()
    controller.dispose()
  })
  it('scopes extension playback to the attached session and enforces pause, bounds and timeout', async () => {
    const { controller, clock, transport } = await setup({ motion: { ...defaultMotion(), minPosition: 25, maxPosition: 70, autoStopSeconds: 4 } })
    const points = [{ at: 0, pos: 0 }, { at: 500, pos: 100 }, { at: 1000, pos: 0 }]
    await controller.attach('s1')
    controller.playExtension('other', points, true)
    expect(transport.moves).toHaveLength(0)
    controller.playExtension('s1', points, true)
    await clock.advance(3500)
    expect(transport.moves.length).toBeGreaterThan(1)
    expect(transport.moves.every(p => p.position >= 25 && p.position <= 70)).toBe(true)
    controller.pause()
    const n = transport.moves.length
    controller.playExtension('s1', points, true)
    controller.resume()
    await clock.advance(5000)
    expect(transport.moves).toHaveLength(n)
    controller.playExtension('s1', points, true)
    await clock.advance(5000)
    expect(controller.getSnapshot().moving).toBe(false)
    await controller.detach()
    expect(controller.extensionSession()).toBeUndefined()
    controller.dispose()
  })
  it.each([false, true])('keeps callback actions paused after model stop until explicit resume (pending move: %s)', async delayed => {
    const { controller, segments, clock, transport, api } = await setup()
    const originalMove = transport.move.bind(transport)
    const pending = deferred<void>()
    let delay = delayed
    transport.move = async (...args) => {
      const result = await originalMove(...args)
      if (delay) await pending.promise
      return result
    }
    await controller.attach('s1')
    segments.show('s1', 'r1', [{ text: '开始', motion: full }])
    await clock.advance(1500)
    controller.pause()
    const count = transport.moves.length
    segments.show('s1', 'r2', [{ text: '停止', motion: { stop: true } }])
    expect(controller.getSnapshot().paused).toBe(true)
    expect(controller.getSnapshot().activity).toBe('model-stop')
    expect(controller.getSnapshot().notice).toContain('要求停止')
    segments.show('s1', 'r3', [{ text: '重新选择', motion: full }])
    controller.setLiveMotion({ speed: 70, bounds: [35, 55] })
    api.host.settings.save({ ...api.host.settings.value, motion: { ...api.host.settings.value.motion, minPosition: 30, maxPosition: 60, maxSpeed: 100 } })
    await controller.load()
    delay = false
    pending.resolve()
    await clock.advance(10000)
    expect(transport.moves).toHaveLength(count)
    expect(controller.getSnapshot().paused).toBe(true)
    expect(segments.pauses).toBe(1)
    controller.resume()
    await flush()
    expect(transport.moves).toHaveLength(count)
    segments.show('s1', 'r4', [{ text: '继续之后', motion: full }])
    await flush()
    expect(transport.moves).toHaveLength(count + 1)
    expect(transport.moves[count]!.position).toBe(35)
    expect(segments.pauses).toBe(0)
    controller.dispose()
  })

  it('preserves model-stop status while moving and permits the same choice to restart from its entry', async () => {
    const { controller, segments, clock, transport } = await setup()
    await controller.attach('s1')
    segments.show('s1', 'r1', [{ text: '开始', motion: full }])
    await clock.advance(1500)
    segments.show('s1', 'r2', [{ text: '停止', motion: { stop: true } }])
    expect(controller.getSnapshot().activity).toBe('model-stop')
    expect(controller.getSnapshot().notice).toContain('要求停止')
    const count = transport.moves.length
    segments.show('s1', 'r3', [{ text: '重新开始', motion: full }])
    await flush()
    expect(transport.moves).toHaveLength(count + 1)
    expect(transport.moves[count]!.position).toBe(0)
    controller.dispose()
  })

  it('distinguishes connection, attachment, absent/invalid actions and protection in the sidebar', async () => {
    const { controller, segments, clock, transport } = await setup()
    // 此夹具没有登记服务，显示断言中补上已存在的 QQbot host。
    const status = (session = 's1') => linkageStatus({ ...controller.getSnapshot(), qqbot: true }, session)
    expect(status().label).toBe('未接入对话')
    transport.setPhase('waiting')
    expect(status().label).toBe('等待位移设备')
    transport.setPhase('ready')
    await controller.attach('s1')
    expect(status().label).toBe('等待动作')
    segments.show('s1', 'none', [{ text: '只有文字' }])
    expect(status().label).toBe('未收到动作')
    segments.show('s1', 'bad', [{ text: 'a', motion: { range: 'full' } }])
    expect(status().label).toBe('动作无效')
    expect(status('s2').detail).not.toContain('无效')
    segments.show('s1', 'good', [{ text: 'b', motion: full }])
    await clock.advance(1)
    expect(status().label).toBe('运行中')
    controller.pause()
    expect(status().label).toBe('已暂停')
    controller.resume()
    await clock.advance(LAST_STAGE_STOP_MS)
    expect(status().label).toBe('保护停止')
    expect(status().detail).toContain('30 秒')
    const count = transport.moves.length
    await clock.advance(LAST_STAGE_STOP_MS)
    expect(transport.moves).toHaveLength(count)
    segments.show('s1', 'stop', [{ text: '停', motion: { stop: true } }])
    expect(status().label).toBe('AI 要求停止，已停止发送')
    controller.dispose()
  })
  it('drives only the attached session, stage by stage', async () => {
    const { controller, segments, api, transport, clock } = await setup()
    segments.show('s1', '1:1', [{ text: 'a', motion: full }])
    expect(controller.getSnapshot().moving).toBe(false)

    await controller.attach('s1')
    expect(api.host.sessions.status('s1')).toBe('ready')
    expect(controller.getSnapshot().owner).toBe('s1')

    segments.show('s2', '2:1', [{ text: 'other', motion: full }])
    expect(controller.getSnapshot().moving).toBe(false)

    segments.show('s1', '2:1', [{ text: 'a', motion: full }, { text: 'b' }, { text: 'c', motion: { tier: 'medium' } }])
    await clock.advance(50)
    expect(transport.moves.length).toBeGreaterThan(0)
    // 第三段只写了变化项，补全成 full + medium + steady。
    expect((controller as unknown as { player: { intent: Intent } }).player.intent).toEqual({ ...full, tier: 'medium' })
  })

  it('continues the previous selection when a new reply starts without motion, and stops on stop', async () => {
    const { controller, segments } = await setup()
    await controller.attach('s1')
    const player = () => (controller as unknown as { player: { intent: Intent | null } }).player
    segments.show('s1', '1:1', [{ text: 'a', motion: full }])
    segments.show('s1', '2:1', [{ text: 'b' }, { text: 'c', motion: { stop: true } }], 0, 1)
    expect(player().intent).toEqual(full)
    segments.show('s1', '2:1', [{ text: 'b' }, { text: 'c', motion: { stop: true } }], 1)
    expect(player().intent).toBeNull()
    // 停止之后，新回复第一段不写 motion 时不再沿用。
    segments.show('s1', '3:1', [{ text: 'd' }])
    expect(player().intent).toBeNull()
  })

  it('holds new motion for the full tempo, continuation only for reading time, and leaves idle replies to qqbot', async () => {
    const { controller, segments } = await setup({ pacing: { seconds: 9 } })
    await controller.attach('s1')
    expect(segments.show('s1', '1:1', [{ text: '聊天' }, { text: '还是聊天' }])).toEqual([1000, 1000])
    expect(controller.stageAnnotation('s1', '1:1', [], 0)).toEqual({ continued: false, intent: undefined, label: undefined })
    expect(segments.show('s1', '2:1', [{ text: 'a', motion: full }, { text: 'b' }, { text: '字'.repeat(30) }, { text: '字'.repeat(90) }, { text: 'c', motion: { stop: true } }, { text: 'd' }]))
      .toEqual([9000, 800, 800, 800, 1000, 1000])
    expect(controller.stageAnnotation('s1', '2:1', [], 1)).toMatchObject({ continued: true, intent: full, label: undefined })
    expect(controller.stageAnnotation('s1', '2:1', [], 4)).toEqual({ continued: false, intent: undefined, label: '停止' })
    expect(controller.stageAnnotation('s1', '2:1', [], 5)).toEqual({ continued: false, intent: undefined, label: undefined })
    // 新回复第一段没写 motion 时沿用上一条的动作，按接续段计时。
    segments.show('s1', '3:1', [{ text: 'a', motion: full }])
    expect(segments.show('s1', '4:1', [{ text: '继续' }, { text: '再继续', motion: { tier: 'medium' } }])).toEqual([800, 9000])
    expect(controller.stageAnnotation('s1', '4:1', [], 0)).toMatchObject({ continued: true, intent: full, label: undefined })
    expect(segments.show('s1', '5:1', [{ text: '重复', motion: { ...full, tier: 'medium' } }])).toEqual([800])
    expect(controller.stageAnnotation('s1', '5:1', [], 0)).toMatchObject({ continued: true, label: undefined })
    segments.show('s1', '6:1', [{ text: '动作无效', motion: { tier: 'unknown' } }, { text: '格式损坏', salvaged: true }])
    expect(controller.stageAnnotation('s1', '6:1', [], 0)).toEqual({ continued: false, intent: undefined, label: '动作信息无效' })
    expect(controller.stageAnnotation('s1', '6:1', [], 1)).toEqual({ continued: false, intent: undefined, label: '动作信息不可用' })
    controller.dispose()
  })

  it('uses the 2.5 second interval by default and treats old min/max settings as default', async () => {
    for (const pacing of [undefined, { min: 5, max: 20, speed: 143 } as never]) {
      const { controller, segments } = await setup({ pacing })
      await controller.attach('s1')
      expect(segments.show('s1', '1:1', [{ text: '短', motion: full }, { text: '短' }])).toEqual([2500, 800])
      controller.dispose()
    }
  })

  it('deduplicates auto and its selected name, then switches and obeys repeated stops', async () => {
    const { controller, segments, transport } = await setup()
    await controller.attach('s1')
    const auto = { ...full, action: 'auto' }
    const stages = [{ text: 'a', motion: auto }, { text: 'b', motion: auto }]
    const player = (controller as unknown as { player: import('../../src/toy/client/player.ts').MotionPlayer }).player
    const reveal = vi.spyOn(player, 'reveal')
    expect(segments.show('s1', 'r', stages)).toEqual([1000, 800])
    expect(reveal.mock.calls[1]?.[0]).toBeUndefined()
    const chosen = controller.stageIntent('s1', 'r', stages, 1)!
    expect(chosen.action).not.toBe('auto')
    expect(controller.stageAction('s1', 'r', 1)).toBeUndefined()
    stages.push({ text: 'c', motion: chosen }, { text: 'd', motion: { ...chosen, tier: 'medium' } })
    expect(segments.show('s1', 'r', stages, 2)).toEqual([800, 1000])
    expect(reveal.mock.calls[2]?.[0]).toBeUndefined()
    expect(reveal.mock.calls[3]?.[0]).toMatchObject({ tier: 'medium' })
    expect(controller.stageAction('s1', 'r', 2)).toBeUndefined()
    expect(controller.stageAction('s1', 'r', 3)).toBeDefined()
    const stops = transport.stops
    segments.show('s1', 'stop', [{ text: '停', motion: { stop: true } }, { text: '停', motion: { stop: true } }])
    expect(transport.stops).toBeGreaterThan(stops)
    expect(controller.stageIntent('s1', 'stop', [], 0)).toBeUndefined()
    transport.disconnect()
    expect(segments.show('s1', 'offline', stages)).toEqual([1000, 1000, 1000, 1000])
    controller.dispose()
  })

  it.each([0, 30])('replays a tail with auto-stop %i, yields to input, replies and emergency stop', async seconds => {
    const { controller, clock, segments, transport } = await setup({ motion: { ...defaultMotion(), autoStopSeconds: seconds } })
    const stages = [{ text: 'a', motion: { ...full, action: 'auto' } }, { text: 'b' }]
    const play = (i = 0) => controller.replayStage('s1', 'r', stages, i)
    const state = (i = 0) => controller.replayState('s1', 'r', i)
    expect(state()).toMatchObject({ title: '设备未连接', disabled: true })
    expect(controller.stageIntent('s1', 'r', stages, 1)?.action).toBe('auto')
    await controller.attach('s1')
    segments.show('s1', 'r', stages)
    const selected = controller.stageIntent('s1', 'r', stages, 1)
    expect(selected?.action).not.toBe('auto')
    expect(state().title).toBe(seconds ? '重放并循环这段动作（30 秒后自动停止）' : '重放并循环这段动作（不自动停止）')
    play()
    expect(state().title).toBe('停止重放')
    play(1)
    expect(state().playing).toBe(false)
    expect(state(1).playing).toBe(true)
    expect(controller.livePlayback('s1')?.name).toBe(selected?.action)
    await clock.advance(31000)
    expect(state(1).playing).toBe(seconds === 0)
    if (seconds === 0) play(1)
    expect(controller.getSnapshot().moving).toBe(false)
    expect(state(1).playing).toBe(false)
    play()
    controller.pause()
    const pausedPackets = transport.moves.length
    await clock.advance(3000)
    expect(transport.moves).toHaveLength(pausedPackets)
    expect(state().playing).toBe(false)
    controller.resume()
    play()
    controller.observeInput('s1', '{"users":[],"replies":[],"partial":null}', '[]', true)
    expect(state()).toMatchObject({ disabled: true, playing: false, title: '回复进行中，稍后再试' })
    controller.observeInput('s1', '{"users":[],"replies":[],"partial":null}', '[]', false)
    play()
    segments.hooks!.started!('s1', 'next')
    expect(state().playing).toBe(false)
    expect(transport.stops).toBeGreaterThan(0)
    controller.dispose()
  })

  it('keeps moving when the model writes a duration inside motion', async () => {
    const { controller, segments, clock } = await setup()
    await controller.attach('s1')
    for (const [reply, extra] of [['1:1', { cycles: 4 }], ['2:1', { seconds: 20 }]] as const) {
      const text = `[qq]${JSON.stringify({ version: 1, stages: [{ text: 'a', motion: { ...full, ...extra } }, { text: 'b' }] })}[/qq]`
      const stages = parseTimedReply(text)!.stages
      expect(stages[0]).toEqual({ text: 'a', motion: full })
      expect(segments.show('s1', reply, stages, 0, 1)[0]).toBe(reply === '1:1' ? 1000 : 800)
      await clock.advance(1)
      expect(controller.getSnapshot().moving).toBe(true)
      expect(controller.getSnapshot().notice).toBe('')
    }
    controller.dispose()
  })

  it('stops on an invalid motion and executes a later valid action in the same reply', async () => {
    const { controller, segments, clock, transport } = await setup()
    await controller.attach('s1')
    const stages = [{ text: 'a', motion: { range: 'full' } }, { text: 'b', motion: full }]
    segments.show('s1', '1:1', stages, 0, 1)
    expect(controller.getSnapshot().moving).toBe(false)
    expect(controller.getSnapshot().notice).toContain('动作无效')
    segments.show('s1', '1:1', stages, 1)
    await clock.advance(1)
    expect(controller.getSnapshot().moving).toBe(true)
    expect(controller.getSnapshot().notice).toBe('')
    expect(transport.moves.length).toBeGreaterThan(0)
    controller.dispose()
  })

  it('stops when a reply turns out malformed: salvaged stages or a failed end', async () => {
    const { controller, segments } = await setup()
    await controller.attach('s1')
    segments.show('s1', '1:1', [{ text: 'a', motion: full }, { text: 'b', salvaged: true }])
    expect(controller.getSnapshot().moving).toBe(false)
    expect(controller.getSnapshot().notice).toContain('格式有误')

    segments.show('s1', '2:1', [{ text: 'c', motion: full }])
    expect(controller.getSnapshot().moving).toBe(true)
    segments.hooks?.ended?.('s1', '2:1', 'failed')
    expect(controller.getSnapshot().moving).toBe(false)

    // 完整结束、被打断不停；没显示过段落的回复以 failed 结束也不停。
    segments.show('s1', '3:1', [{ text: 'd', motion: full }])
    segments.hooks?.ended?.('s1', '3:1', 'complete')
    segments.hooks?.ended?.('s1', '4:1', 'failed')
    expect(controller.getSnapshot().moving).toBe(true)
  })

  it('stops when the qqbot segment clock goes away', async () => {
    const clock = new FakeClock()
    const transport = new MockTransport(clock)
    const api = new HostApi()
    api.host.settings.save(settings())
    const controller = new ToyController({ api, kind: 'buttplug', transport: () => transport, clock })
    const segments = new FakeSegments()
    const disconnect = controller.connectSegments(segments)
    await controller.load()
    await controller.attach('s1')
    segments.show('s1', '1:1', [{ text: 'a', motion: full }])
    expect(controller.getSnapshot().moving).toBe(true)
    disconnect()
    expect(controller.getSnapshot().moving).toBe(false)
    expect(controller.getSnapshot().segments).toBe(false)
  })

  it('lets one device drive one session: attaching elsewhere detaches the first', async () => {
    const { controller, api } = await setup()
    await controller.attach('s1')
    await controller.attach('s2')
    expect(api.host.sessions.status('s1')).toBeUndefined()
    expect(api.host.sessions.status('s2')).toBe('ready')
  })

  it('plans within both ranges and stops if their integer intersection becomes unusable', async () => {
    const { controller, transport, segments, clock, api } = await setup()
    transport.state = { ...transport.state, hardware: { minPosition: 20, maxPosition: 80, maxSpeed: 100 } }
    transport.setPhase('ready')
    await controller.attach('s1')
    segments.show('s1', '1:1', [{ text: 'a', motion: full }])
    await clock.advance(500)
    expect(transport.moves.length).toBeGreaterThan(0)
    for (const packet of transport.moves) {
      expect(packet.position).toBeGreaterThanOrEqual(20)
      expect(packet.position).toBeLessThanOrEqual(80)
      expect(packet.limits.maxSpeed).toBeLessThanOrEqual(100)
    }
    expect(api.host.settings.value.motion.maxPosition).toBe(100)
    const count = transport.moves.length
    for (const maxPosition of [20, 19]) {
      await controller.saveSettings(settings({ motion: { ...defaultMotion(), maxPosition } }))
      segments.show('s1', 'next', [{ text: 'b', motion: full }])
      await clock.advance(1000)
      expect(transport.moves.length).toBe(count)
    }
    controller.dispose()
  })
})

describe('toy controller: attach notice', () => {
  it('attaches without a redundant success notice and has no session level override', async () => {
    const { controller, api } = await setup()
    await controller.attach('s1')
    expect(controller.getSnapshot().notice).toBe('')
    expect(controller.getSnapshot().ownerView).toMatchObject({ proactivity: 0 })
    expect(controller.getSnapshot().ownerView).not.toHaveProperty('chosen')
    expect(api.host.sessions.rules('s1')).not.toContain('自主性：')
  })
})

describe('precise interruption reasons', () => {
  it('identifies a reply interrupted by new input without falsely claiming an immediate device stop', async () => {
    const { controller, clock } = await setup()
    const reply = new ReplyClock({ delay: () => 1000, onChange() {}, onError(error) { throw error }, timers: clock })
    controller.connectSegments(reply)
    await controller.attach('s1')
    reply.feed('s1', 'r', [{ text: 'a', motion: full }, { text: 'b' }], true, true)
    await clock.advance(0)
    reply.interrupt('s1')
    expect(controller.getSnapshot().moving).toBe(true)
    expect(linkageStatus({ ...controller.getSnapshot(), qqbot: true }, 's1').detail).toContain('不会因此立即停止')
    await clock.advance(6000)
    expect(controller.getSnapshot().moving).toBe(false)
    expect(controller.lastInterruption('s1')).toContain('剩余段落已被新消息打断')
    expect(controller.lastInterruption('s1')).toContain('已自动停止')
    controller.dispose()
    reply.dispose()
  })

  it('distinguishes button, hotkey, model stop, manual disconnect, transfer and detach', async () => {
    const { controller, segments } = await setup({ hotkey: 'Ctrl+KeyM' })
    await controller.attach('s1')
    controller.pause()
    expect(controller.lastInterruption('s1')).toContain('暂停按钮')
    controller.resume()
    controller.hotkey({ code: 'KeyM', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false })
    expect(controller.lastInterruption('s1')).toContain('暂停快捷键')
    controller.resume()
    segments.show('s1', 'stop', [{ text: 'a', motion: full }, { text: 'b', motion: { stop: true } }])
    expect(controller.lastInterruption('s1')).toContain('AI 在第 2 段要求停止')
    await controller.attach('s2')
    expect(controller.lastInterruption('s1')).toContain('转交另一个对话')
    expect(controller.lastInterruption('s2')).toBeUndefined()
    await controller.detach()
    expect(controller.lastInterruption('s2')).toContain('用户退出')
    expect(linkageStatus({ ...controller.getSnapshot(), qqbot: true }, 's1').detail).not.toContain('用户退出')
    await controller.attach('s2')
    controller.disconnect()
    expect(controller.lastInterruption('s2')).toContain('用户主动断开')
    controller.dispose()
  })

  it('reports clock removal, explicit shutdown, page exit and plugin disposal', async () => {
    for (const mode of ['clock', 'switch', 'page', 'dispose'] as const) {
      const { controller, segments } = await setup()
      const remove = controller.connectSegments(segments)
      await controller.attach('s1')
      segments.show('s1', 'r', [{ text: 'a', motion: full }])
      if (mode === 'clock') remove()
      else if (mode === 'switch') await controller.setEnabled(false)
      else if (mode === 'page') controller.pagehide()
      else controller.dispose()
      expect(controller.lastInterruption('s1')).toContain({ clock: '分段显示服务已退出', switch: '用户关闭联动', page: '页面正在关闭或刷新', dispose: '联动模块已卸载' }[mode])
      expect(controller.getSnapshot().moving).toBe(false)
      controller.dispose()
    }
  })
})

describe('toy controller: stopping', () => {
  const intentOf = (controller: ToyController) => (controller as unknown as { player: { intent: Intent | null } }).player.intent

  it('pauses text and device together, and resumes both', async () => {
    const { controller, segments, api, transport, clock } = await setup()
    await controller.attach('s1')
    segments.show('s1', '1:1', [{ text: 'a', motion: full }])
    await clock.advance(10)
    controller.pause()
    await flush()
    expect(segments.pauses).toBe(1)
    expect(api.host.sessions.status('s1')).toBe('paused')
    expect(controller.getSnapshot().moving).toBe(false)
    const sent = transport.moves.length
    await clock.advance(5000)
    expect(transport.moves.length).toBe(sent)
    controller.resume()
    await flush()
    expect(segments.pauses).toBe(0)
    expect(api.host.sessions.status('s1')).toBe('ready')
    expect(controller.getSnapshot().moving).toBe(true)
  })

  it('pauses on the Ctrl+M hotkey once set, also inside text fields; it never resumes', async () => {
    const { controller } = await setup({ hotkey: 'Ctrl+KeyM' })
    const key = (patch: Partial<KeyLike> = {}): KeyLike => ({ code: 'KeyM', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, ...patch })
    await controller.attach('s1')
    expect(controller.hotkey(key({ ctrlKey: false }))).toBe(false)
    expect(controller.hotkey(key({ target: { closest: () => ({}) } }))).toBe(true)
    expect(controller.getSnapshot().paused).toBe(true)
    expect(controller.hotkey(key())).toBe(false)
    expect(controller.getSnapshot().paused).toBe(true)
  })

  it('resumes on the optional resume hotkey', async () => {
    const { controller } = await setup({ hotkey: 'Ctrl+KeyM', resumeHotkey: 'Ctrl+Alt+KeyM' })
    const key = (patch: Partial<KeyLike> = {}): KeyLike => ({ code: 'KeyM', ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, ...patch })
    await controller.attach('s1')
    expect(controller.hotkey(key({ altKey: true }))).toBe(false) // 没暂停时恢复键不做事
    expect(controller.hotkey(key())).toBe(true)
    expect(controller.hotkey(key({ altKey: true }))).toBe(true)
    expect(controller.getSnapshot().paused).toBe(false)
  })

  it('ignores every key by default, with no pause hotkey; the pause button still works', async () => {
    const { controller } = await setup()
    await controller.attach('s1')
    for (const code of ['KeyM', 'Space', 'Backspace']) {
      expect(controller.hotkey({ code, ctrlKey: true, altKey: false, shiftKey: false, metaKey: false })).toBe(false)
      expect(controller.hotkey({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false })).toBe(false)
    }
    expect(controller.getSnapshot().paused).toBe(false)
    controller.pause()
    expect(controller.getSnapshot().paused).toBe(true)
  })

  it('pauses on plain space only outside text fields', async () => {
    const { controller } = await setup({ hotkey: 'Space' })
    const key = (patch: Partial<KeyLike> = {}): KeyLike => ({ code: 'Space', ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...patch })
    expect(controller.hotkey(key())).toBe(false) // 没有接入的会话
    await controller.attach('s1')
    const input = { closest: (selector: string) => selector.includes('textarea') ? {} : null }
    expect(controller.hotkey(key({ target: input }))).toBe(false)
    expect(controller.hotkey(key({ repeat: true }))).toBe(false)
    expect(controller.hotkey(key({ target: { closest: () => null } }))).toBe(true)
    expect(controller.getSnapshot().paused).toBe(true)
    expect(controller.hotkey(key())).toBe(false)
    expect(controller.getSnapshot().paused).toBe(true)
  })

  it('releases the owner on loss and requires attach plus resume after a paused disconnect', async () => {
    const { controller, segments, api, transport } = await setup()
    await controller.attach('s1')
    segments.show('s1', '1:1', [{ text: 'a', motion: full }])
    controller.pause()
    transport.setPhase('disconnected')
    await flush()
    expect(controller.getSnapshot().moving).toBe(false)
    expect(api.host.sessions.status('s1')).toBeUndefined()
    expect(controller.getSnapshot().paused).toBe(true)
    transport.setPhase('ready')
    await flush()
    expect(api.host.sessions.status('s1')).toBeUndefined()
    await controller.attach('s1')
    expect(controller.getSnapshot().paused).toBe(true)
    controller.resume()
    // 断开清掉了选择：新回复第一段不写 motion 时不会自己动起来。
    segments.show('s1', '2:1', [{ text: 'b' }])
    expect(controller.getSnapshot().moving).toBe(false)
  })

  it('times out like the player does and keeps the selection for the next reply', async () => {
    const { controller, segments, clock } = await setup()
    await controller.attach('s1')
    segments.show('s1', '1:1', [{ text: 'a', motion: full }])
    await clock.advance(LAST_STAGE_STOP_MS + 10)
    expect(controller.getSnapshot().moving).toBe(false)
    expect(controller.getSnapshot().notice).toContain('自动停止')
    segments.show('s1', '2:1', [{ text: 'b', motion: { tier: 'medium' } }])
    expect(intentOf(controller)).toEqual({ ...full, tier: 'medium' })
  })

  it('exits when authorization is revoked, and on page hide', async () => {
    const { controller, api, transport } = await setup()
    await controller.attach('s1')
    await controller.revoke()
    expect(controller.getSnapshot().owner).toBeUndefined()
    expect(api.host.sessions.status('s1')).toBeUndefined()

    await controller.grant(settings().motion, settings().hotkey, controller.getSnapshot().settings!)
    expect(transport.state.phase).toBe('disconnected')
    transport.setPhase('ready') // 撤回授权也断开；再次授权不会自动恢复连接。
    await controller.attach('s2')
    controller.pagehide()
    await flush()
    expect(api.beacons).toContainEqual(expect.objectContaining({ action: 'session.detach', session: 's2' }))
    expect(api.host.sessions.status('s2')).toBeUndefined()
  })
})

describe('built-in linkage switch', () => {
  it('stops synchronously, releases paused text, persists off and never resumes on enable', async () => {
    const { controller, api, transport, segments, clock } = await setup()
    await controller.attach('s1')
    segments.show('s1', 'reply', [{ text: 'a', motion: full }])
    controller.pause()
    expect(segments.pauses).toBe(1)
    const off = controller.setEnabled(false)
    expect(controller.getSnapshot()).toMatchObject({ enabled: false, moving: false, paused: false, owner: undefined })
    expect(segments.pauses).toBe(0)
    expect(transport.state.phase).toBe('disconnected')
    const moves = transport.moves.length
    segments.show('s1', 'reply2', [{ text: 'b', motion: full }])
    await clock.advance(5000)
    await off
    expect(transport.moves).toHaveLength(moves)
    expect(api.host.sessions.status('s1')).toBeUndefined()
    await expect(controller.connect()).rejects.toThrow('联动已关闭')
    await expect(controller.attach('s1')).rejects.toThrow('联动已关闭')
    await controller.setEnabled(true)
    expect(controller.getSnapshot()).toMatchObject({ enabled: true, moving: false, owner: undefined })
    expect(transport.state.phase).toBe('disconnected')
    controller.dispose()
  })

  it('does not revive an attach or connection that finishes after disabling', async () => {
    const { controller, api, transport } = await setup()
    const original = api.post.bind(api)
    const pending = deferred<ToyView>()
    api.post = action => action.action === 'session.attach' ? pending.promise : original(action)
    const attach = controller.attach('s1')
    await flush()
    const off = controller.setEnabled(false)
    pending.resolve({ settings: settings(), qqbot: true, session: { attached: true, rules: 'stale', proactivity: 0 } })
    await Promise.all([attach, off])
    expect(controller.getSnapshot().owner).toBeUndefined()
    await controller.setEnabled(true)
    const connecting = deferred<typeof transport.state>()
    transport.connect = () => connecting.promise
    const connect = controller.connect()
    await controller.setEnabled(false)
    transport.setPhase('ready')
    connecting.resolve(transport.state)
    await connect
    expect(transport.state.phase).toBe('disconnected')
    expect(controller.getSnapshot().enabled).toBe(false)
    controller.dispose()
  })

  it('keeps the device stopped if saving the off switch fails', async () => {
    const { controller, api, transport, segments } = await setup()
    await controller.attach('s1')
    segments.show('s1', 'reply', [{ text: 'a', motion: full }])
    const original = api.post.bind(api)
    api.post = action => action.action === 'module.enable' ? Promise.reject(new Error('disk full')) : original(action)
    await expect(controller.setEnabled(false)).rejects.toThrow('disk full')
    expect(controller.getSnapshot()).toMatchObject({ owner: undefined, moving: false })
    expect(transport.state.phase).toBe('disconnected')
    controller.dispose()
  })
})

describe('hotkey', () => {
  const key = (code: string, mods: Partial<KeyLike> = {}): KeyLike => ({ code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods })
  it('accepts space or a combination with Ctrl, Alt or Meta', () => {
    expect(validHotkey('Space')).toBe(true)
    expect(validHotkey('Ctrl+Shift+KeyS')).toBe(true)
    expect(validHotkey('Shift+KeyS')).toBe(false)
    expect(validHotkey('KeyS')).toBe(false)
    expect(validHotkey('Escape')).toBe(false)
    expect(validHotkey('')).toBe(false)
    expect(hotkeyFromEvent(key('KeyS', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+KeyS')
    expect(hotkeyFromEvent(key('KeyS'))).toBeUndefined()
  })
  it('lets a combination fire inside text fields', () => {
    const field = { closest: () => ({}) }
    expect(matchesHotkey('Ctrl+KeyQ', key('KeyQ', { ctrlKey: true, target: field }))).toBe(true)
    expect(matchesHotkey('Space', key('Space', { target: field }))).toBe(false)
    expect(matchesHotkey('Space', key('Space', { target: { isContentEditable: true } }))).toBe(false)
  })
  it('has no pause hotkey by default; Ctrl+M may be set; the resume hotkey is optional and must differ', () => {
    const host = new ToyHost(mkdtempSync(join(tmpdir(), 'toy-hotkey-')), () => {})
    expect(host.settings.value.hotkey).toBe('')
    const { hotkey: _, ...withoutHotkey } = settings()
    expect(host.settings.save(withoutHotkey).hotkey).toBe('')
    expect(host.settings.save({ ...settings(), hotkey: 'Ctrl+KeyM' }).hotkey).toBe('Ctrl+KeyM')
    expect(() => host.settings.save({ ...settings(), hotkey: 'Ctrl+KeyX' })).toThrow('暂停快捷键无效')
    expect(host.settings.save({ ...settings(), resumeHotkey: '' }).resumeHotkey).toBeUndefined()
    expect(host.settings.save({ ...settings(), resumeHotkey: 'Ctrl+KeyR' }).resumeHotkey).toBe('Ctrl+KeyR')
    expect(() => host.settings.save({ ...settings(), hotkey: 'Ctrl+KeyM', resumeHotkey: 'Ctrl+KeyM' })).toThrow('不能和暂停快捷键相同')
    expect(() => host.settings.save({ ...settings(), resumeHotkey: 'Ctrl+KeyV' })).toThrow('恢复快捷键无效')
  })
})

describe('with the real dsh-qqbot reply clock', () => {
  async function real(patch: Partial<ToySettings> = {}) {
    const clock = new FakeClock()
    const transport = new MockTransport(clock)
    const api = new HostApi()
    api.host.settings.save(settings(patch))
    const controller = new ToyController({ api, kind: 'buttplug', transport: () => transport, clock })
    const reply = new ReplyClock({ delay: () => 1000, onChange: () => {}, onError: (error) => { throw error }, timers: clock })
    // 结构类型：dsh-qqbot 的 ReplyClock 直接满足本插件声明的 QqbotSegments。
    const segments: QqbotSegments = reply
    controller.connectSegments(segments)
    await controller.load()
    await controller.attach('s1')
    return { clock, transport, controller, reply }
  }
  const intentOf = (controller: ToyController) => (controller as unknown as { player: { intent: Intent | null } }).player.intent

  it('continues after a bad action in the same reply while respecting pause and protection', async () => {
    const { clock, controller, reply, transport } = await real()
    reply.feed('s1', 'recovery', [
      { text: '正常', motion: full },
      { text: '错误', motion: { tier: 'unknown' } },
      { text: '重新开始', motion: full },
    ], true, true)
    await clock.advance(1000)
    expect(intentOf(controller)).toBeNull()
    controller.pause()
    const count = transport.moves.length
    await clock.advance(10000)
    expect(reply.count('s1', 'recovery')).toBe(2)
    expect(transport.moves).toHaveLength(count)
    controller.resume()
    await clock.advance(1000)
    expect(reply.count('s1', 'recovery')).toBe(3)
    expect(intentOf(controller)).toBeNull()
    expect(transport.moves).toHaveLength(count)
    reply.feed('s1', 'new', [{ text: '新', motion: full }], true, true)
    await clock.advance(0)
    expect(intentOf(controller)).toEqual(full)
    expect(transport.moves.length).toBeGreaterThan(count)
    await clock.advance(LAST_STAGE_STOP_MS)
    expect(intentOf(controller)).toBeNull()
    const stopped = transport.moves.length
    await clock.advance(10000)
    expect(transport.moves).toHaveLength(stopped)
    controller.dispose()
    reply.dispose()
  })

  it('skips only buffered stages and accepts the next action in the same stream', async () => {
    const { clock, controller, reply, transport } = await real()
    controller.pause()
    const old = { text: '暂停期间', motion: full }
    reply.feed('s1', 'stream', [old], false, true)
    controller.resume()
    await clock.advance(2000)
    expect(transport.moves).toHaveLength(0)
    reply.feed('s1', 'stream', [old, { text: '继续之后', motion: full }], true, true)
    await clock.advance(2000)
    expect(transport.moves.length).toBeGreaterThan(0)
    controller.dispose()
    reply.dispose()
  })

  it('follows streamed stages, motion pacing and pause', async () => {
    const { clock, controller, reply } = await real({ pacing: { seconds: 6 } })
    const first = { text: 'a', motion: full }
    reply.feed('s1', '1:1', [first], false, true)
    await clock.advance(0)
    expect(intentOf(controller)).toEqual(full)
    const hold = 6000
    reply.feed('s1', '1:1', [first, { text: 'b', motion: { tier: 'medium' } }], true, true)
    controller.pause()
    await clock.advance(hold + 1000)
    expect(reply.count('s1', '1:1')).toBe(1)
    controller.resume()
    await clock.advance(hold - 1)
    expect(reply.count('s1', '1:1')).toBe(1)
    await clock.advance(1)
    expect(reply.count('s1', '1:1')).toBe(2)
    expect(intentOf(controller)).toEqual(full)
  })
})
