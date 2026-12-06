/**
 * 浏览器端的联动控制：把 dsh-qqbot 的显示时钟、用户输入、急停和运动播放器接在一起。
 * 只有本文件决定"哪个会话在驱动设备"；界面只读快照、调方法。
 *
 * - 一台设备同一时间只驱动一个会话（owner）。在另一个会话里点"接入对话"时，先让原会话退出联动。
 * - qqbot 每显示一段，按这一段的 motion 开始、改变或停止（resolveStageIntents 的规则，逐段增量算）。
 * - 联动段用下一段打字间隔的八成，只有切换有效动作才应用最少停留时间。
 * - 回复格式坏了（段落标 salvaged，或以 failed 结束）时立即停止；后续能独立解析的有效动作仍可执行。
 * - 暂停按钮和暂停快捷键：设备和文字一起停，"继续"按钮或恢复快捷键之后，设备从未知位置限速重新进入，文字接着走剩余时间。
 * - 可选安全词直接降低当前速度，下一条 AI 回复接管；急停仍用暂停按钮或快捷键。
 * - 播放器自己的停止（看门狗、断开、出错）见 player.ts。
 *
 * 状态行（qqbot:runtime 的 device）只在用户操作和连接变化时改，见 core/rules.ts。
 */

import { DEFAULT_BURST, type BurstSettings, type ToyAction, type ToySessionView, type ToySettings, type ToyView } from '../api-types.ts'
import { liveMotion, manualPosition, NO_ADJUST, type LiveAdjust } from '../core/motion.ts'
import { effectiveMotion, type MotionConfig } from '../core/config.ts'
import { matchesHotkey, type KeyLike } from '../core/hotkey.ts'
import { AUTO_ACTION, RANGE_LABELS, TIER_LABELS, reduceIntent, type Intent } from '../core/intent.ts'
import type { DeviceStatus } from '../core/rules.ts'
import { stopStatus, criticalStop, EXPIRED_DETAIL, reentryDetail, RANGE_DETAIL, REPLACED_DETAIL, REVOKE_DETAIL } from './status.ts'
import { ClaimConflict } from './api.ts'
import { MotionPlayer, realClock, type StopCause } from './player.ts'
import type { Transport } from './transport.ts'
import { historicalStage, describeAction, type Annotate, type TailPlayback } from './stage-display.ts'
import { readCriticalStops, readInterruptionHistory, writeCriticalStops, writeInterruptionHistory } from './interruption-history.ts'
import { mergeActionLibrary, mergeSettings } from './settings-merge.ts'
import type { ActionLibrary } from '../motion-library/config.ts'
import { slowerSpeed } from '../core/safety-words.ts'
import { DEFAULT_PACING, pacingHold, parsePacing, type MotionPacing } from '../core/pacing.ts'
import { rememberStop } from './controller-stop-records.ts'
import { SafetyWordInput } from './safety-word-input.ts'
import type { TransportKind, ToyActivity, BurstPhase, ControllerOptions, StopRecord, ToySnapshot } from './controller-types.ts'
import { type Run, messageOf, motionError, runKey } from './controller-reply-runs.ts'

export type { TransportKind, ControllerOptions, StopRecord, ToySnapshot } from './controller-types.ts'

/** dsh-qqbot 浏览器端服务 `qqbotSegments` 中用到的部分。按结构声明，不引用 dsh-qqbot 的代码。 */
export interface SegmentStage {
  readonly text: string
  readonly motion?: unknown
  readonly salvaged?: true
}
export type SegmentEndReason = 'complete' | 'interrupted' | 'failed' | 'closed'
export interface SegmentHooks {
  durations?(session: string, reply: string, stages: readonly SegmentStage[], index: number): number | ((typingMs: number) => number) | undefined
  started?(session: string, reply: string): void
  adjusted?(session: string, reply: string, index: number, remainingMs: number): void
  revealed?(session: string, reply: string, index: number, stage: SegmentStage, holdMs: number | undefined): void
  ended?(session: string, reply: string, reason: SegmentEndReason): void
}
export interface QqbotSegments {
  annotate?: Annotate
  register(hooks: SegmentHooks): () => void
  received?(session: string): ReadonlyMap<string, number>
  pause(session: string): () => void
}

export class ToyController {
  private settings: ToySettings | undefined
  private actionLibrary: ActionLibrary | undefined
  private loadError = ''
  private conflict = ''
  private epoch = 0
  private connectionAttempt = 0
  private controlEpoch: string | undefined
  private watching: AbortController | undefined
  private readonly watchAbort = new AbortController()
  private qqbot = false
  private segments: QqbotSegments | undefined
  private kind: TransportKind
  private transport: Transport
  private player: MotionPlayer
  private unsubscribe: () => void
  private received = new Map<string, number>()
  private transition: ToySnapshot['transition']
  private movedSinceStop = false
  private disconnecting = false
  private textReleased = false
  private takeoverPaused = false
  private revokeFailed = false
  private replacedSession: string | undefined
  private pausedSession: string | undefined
  private stoppingSession: string | undefined
  private readonly stops = readCriticalStops()
  private claimDeadline = 0
  private claim: string | undefined
  private pendingClaim: { session: string; claim: string } | undefined
  private owner: string | undefined
  private ownerView: ToySessionView | undefined
  private paused = false
  private releaseText: (() => void) | undefined
  /** 本会话最近已显示段落的选择。新回复第一段没写 motion 时沿用它。 */
  private previous: Intent | null = null
  private readonly runs = new Map<string, Run>()
  /** 本页解析结果的只读副本，不参与运动决策；保留结束后的标注。 */
  private readonly annotations = new Map<string, Map<number, { label: string | undefined; intent: Intent | undefined; continued: boolean }>>()
  private replayKey: string | undefined
  private generating: string | undefined
  private lastStage: { key: string; index: number; tail: boolean; holdMs: number | undefined; interrupted?: boolean } | undefined
  private effective: MotionConfig | undefined
  private notice = ''
  private noticeSession: string | undefined
  private syncWarning = ''
  /** 每个会话仅保留最近一次原因，标签页内刷新可回看；不进入模型或角色资料。 */
  private readonly interruptions = readInterruptionHistory()
  private activity: ToyActivity = 'waiting'
  private busy = 0
  private draftGeneration = 0
  private settingsRevision: number | undefined
  private revokePending = false
  private viewRevision: number | undefined
  private readonly retiredControlEpochs = new Set<string>()
  get settingsDraftGeneration(): number { return this.draftGeneration }
  /** 上一次报给 host 的状态和排队中的请求，保证按顺序到达。 */
  private posted: DeviceStatus | undefined
  private queue: Promise<unknown> = Promise.resolve()
  private readonly listeners = new Set<() => void>()
  private snapshot: ToySnapshot | undefined
  private extensionOwner: object | undefined
  private disposed = false
  private deviceConnected = false
  private recordingConnection = false
  private promotionOpening: Promise<boolean> | undefined
  private adjust: LiveAdjust = NO_ADJUST
  private phase: BurstPhase | undefined
  private safetyInput = new SafetyWordInput()
  private safetySpeed: number | undefined
  private readonly safetyReplies = new Set<string>()

  constructor(private readonly options: ControllerOptions) {
    this.kind = options.kind
    this.transport = options.transport(this.kind)
    this.player = this.createPlayer()
    this.unsubscribe = this.follow()
  }

  // ---- 快照 ----

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  getSnapshot = (): ToySnapshot => {
    this.snapshot ??= {
      deviceConnected: this.deviceConnected || this.settings?.deviceConnected === true,
      enabled: !this.disposed && this.settings !== undefined && this.settings.enabled !== false && this.conflict === '', conflict: this.conflict,
      settings: this.settings, loadError: this.loadError, qqbot: this.qqbot, segments: this.segments !== undefined,
      ...this.actionLibrary === undefined ? {} : { actionLibrary: this.actionLibrary },
      kind: this.kind, transport: this.transport.state, owner: this.owner, ownerView: this.ownerView,
      paused: this.paused, moving: this.player.intent !== null && !this.player.paused,
      activity: this.activity, textReleased: this.textReleased, rangeUnavailable: Boolean(this.transport.state.hardware && !this.effective),
      takeoverPaused: this.takeoverPaused, revokeFailed: this.revokeFailed, ...this.transition && { transition: this.transition }, stops: new Map(this.stops), pausedSession: this.pausedSession, replacedSession: this.replacedSession,
      notice: this.notice, noticeSession: this.noticeSession, syncWarning: this.syncWarning, busy: this.busy > 0,
      adjust: this.adjust, pacing: this.pacing, liveMotion: this.effective === undefined ? undefined : { ...liveMotion(this.player.intent, this.effective, this.adjust), speed: this.player.targetSpeed },
      phase: this.phase, mode: this.player.mode,
    }
    return this.snapshot
  }

  private notify(): void {
    this.snapshot = undefined
    for (const listener of [...this.listeners]) listener()
  }

  private say(notice: string, session: string | undefined | null = this.owner): void {
    this.notice = notice
    this.noticeSession = session ?? undefined
    this.notify()
  }

  private report(reason: string, session: string | undefined | null = this.owner): void {
    if (session != null) {
      this.interruptions.delete(session)
      this.interruptions.set(session, reason)
      if (this.interruptions.size > 200) this.interruptions.delete(this.interruptions.keys().next().value!)
      writeInterruptionHistory(this.interruptions)
    }
    this.say(reason, session)
  }

  lastInterruption(session: string): string | undefined { return this.interruptions.get(session) }

  clearNotice(): void {
    if (this.notice !== '') this.say('')
  }

  // ---- 设置 ----

  async load(): Promise<void> {
    const epoch = this.epoch
    try {
      const view = await this.options.api.get(this.owner)
      if (this.disposed || epoch !== this.epoch) return
      this.loadError = ''
      if (this.owner !== undefined) this.acceptOwner(view.session)
      if (!this.acceptView(view)) return
    } catch (error) {
      if (this.disposed || epoch !== this.epoch) return
      this.loadError = `读取设置失败：${messageOf(error)}`
    }
    this.notify()
  }

  /** 所有设置入口共用一次首次介绍请求。 */
  openPromotion(): Promise<boolean> {
    if (this.disposed || this.getSnapshot().deviceConnected) return Promise.resolve(false)
    if (this.promotionOpening !== undefined) return this.promotionOpening
    const epoch = this.epoch
    this.promotionOpening = this.post({ action: 'promotion.open' }, view => {
      if (!this.disposed && epoch === this.epoch) { this.acceptView(view); this.notify() }
    }).then(view => !this.disposed && epoch === this.epoch && !this.getSnapshot().deviceConnected && view.showDeviceIntro === true)
      .finally(() => { this.promotionOpening = undefined })
    return this.promotionOpening
  }

  /** 就绪即记录，不要求先接入对话；断开不清除。写入失败可在下次读取时重试。 */
  private rememberConnection(): void {
    if (!this.deviceConnected || this.settings === undefined || this.settings.deviceConnected || this.recordingConnection || this.disposed) return
    this.recordingConnection = true
    const epoch = this.epoch
    void this.post({ action: 'device.connected' }, view => {
      if (!this.disposed && epoch === this.epoch) { this.acceptView(view); this.notify() }
    }).catch(error => {
      if (!this.disposed && epoch === this.epoch) this.say(`保存设备连接记录失败：${messageOf(error)}`)
    }).finally(() => { this.recordingConnection = false })
  }

  private settingsBaseline() {
    if (!this.controlEpoch || this.settingsRevision === undefined) throw new Error('设置已变化，请刷新页面')
    return { expectedControlEpoch: this.controlEpoch, expectedSettingsRevision: this.settingsRevision }
  }

  async updateSettings(update: (latest: ToySettings) => ToySettings): Promise<void> {
    const epoch = this.epoch
    const base = this.settings
    if (!base) throw new Error('联动设置尚未就绪')
    const baseline = this.settingsBaseline()
    const edited = update(base)
    await this.post(() => {
      if (this.disposed || epoch !== this.epoch || !this.settings || this.controlEpoch !== baseline.expectedControlEpoch)
        throw new Error('设置已变化，请重新打开设置')
      const { enabled, authorized, deviceIntroSeen, deviceConnected, ...settings } = mergeSettings(base, edited, this.settings, true)
      return { action: 'settings.save', settings, ...this.settingsBaseline() }
    }, view => {
      if (!this.disposed && epoch === this.epoch) this.acceptView(view)
    })
    if (this.owner !== undefined && !this.disposed && epoch === this.epoch) await this.refreshOwner()
    this.notify()
  }

  async saveSettings(next: ToySettings): Promise<void> {
    const base = this.settings
    if (base === undefined) throw new Error('联动设置尚未就绪')
    await this.updateSettings(latest => mergeSettings(base, next, latest, true))
  }

  async grant(motion: ToySettings['motion'], hotkey: string, base: ToySettings): Promise<void> {
    if (base !== this.settings || this.revokePending) throw new Error('设置已变化，请重新打开设置')
    const action = { action: 'authorization.grant' as const, settings: { motion, hotkey }, ...this.settingsBaseline() }
    const epoch = this.epoch
    await this.post(() => {
      if (epoch !== this.epoch || this.disposed || this.revokePending) throw new Error('设置已变化，请重新打开设置')
      return action
    }, view => { if (!this.disposed && this.epoch === epoch) this.acceptView(view) })
    this.notify()
  }

  async revoke(): Promise<void> {
    this.revokePending = true
    this.draftGeneration++
    this.quiesce('')
    this.notify()
    const view = await this.post({ action: 'authorization.revoke' }).catch(error => {
      this.revokeFailed = true
      this.report(REVOKE_DETAIL)
      throw error
    })
    if (this.disposed) return
    this.revokePending = false
    this.revokeFailed = false
    this.acceptView(view)
    this.notify()
  }

  async saveActionLibrary(next: ActionLibrary, base = this.actionLibrary): Promise<void> {
    const epoch = this.epoch
    await this.post(() => {
      if (this.disposed || epoch !== this.epoch || this.actionLibrary === undefined || base === undefined) throw new Error('动作库尚未就绪')
      const library = mergeActionLibrary(base, next, this.actionLibrary)
      return { action: 'library.save', library: { ...library, revision: this.actionLibrary.revision } }
    }, view => {
      if (!this.disposed && epoch === this.epoch) this.acceptView(view)
    })
    this.notify()
  }

  /** 关闭先在本页同步停止，再持久化。保存失败也不会恢复连接或动作。 */
  async setEnabled(enabled: boolean): Promise<void> {
    const previous = this.settings
    if (previous === undefined || this.disposed) throw new Error('联动设置尚未就绪')
    const session = this.owner
    this.quiesce(enabled ? '联动重新启用前已停止旧动作；请手动连接设备并接入对话。' : '用户关闭联动：本页已停止发动作、断开设备并退出对话。')
    const epoch = this.epoch
    this.settings = { ...previous, enabled: false }
    this.notify()
    try {
      const view = await this.post({ action: 'module.enable', enabled })
      if (this.disposed || epoch !== this.epoch) return
      this.acceptView(view)
    } catch (error) {
      if (!this.disposed && epoch === this.epoch) {
        this.settings = previous
        this.report(`联动开关保存失败：${messageOf(error)}。本页仍保持停止和断开；请重试保存。`, session)
      }
      throw error
    }
    this.notify()
  }

  clearCache(): void { this.interruptions.clear(); writeInterruptionHistory(this.interruptions); this.notify() }
  resetForCleanup(): void { this.draftGeneration++; this.deviceConnected = false; this.quiesce('QQ Bot 数据已清理，设备已停止并断开。'); this.clearCache() }

  private quiesce(reason: string): void {
    this.epoch++
    const claim = this.claim
    const session = this.owner
    const active = session !== undefined || this.transport.state.phase !== 'disconnected'
    const previousNotice = this.notice, previousSession = this.noticeSession
    this.dropOwner('')
    this.transport.disconnect()
    if (active) this.report(reason, session)
    else this.say(previousNotice, previousSession)
    if (session !== undefined) this.options.api.beacon({ action: 'session.detach', session, claim })
  }

  private acceptView(view: ToyView): boolean {
    // A delayed GET/watch must not undo a newer accepted save. Epoch changes allow
    // host restarts to begin a fresh revision sequence, but never revisit a retired one.
    if (view.controlEpoch !== undefined && this.retiredControlEpochs.has(view.controlEpoch)) return false
    if (view.controlEpoch === this.controlEpoch && view.revision !== undefined
      && this.viewRevision !== undefined && view.revision < this.viewRevision) return false
    if (view.controlEpoch !== this.controlEpoch) {
      if (this.controlEpoch !== undefined) this.retiredControlEpochs.add(this.controlEpoch)
      this.viewRevision = undefined
    }
    if (view.revision !== undefined) this.viewRevision = view.revision
    const reset = view.controlEpoch !== undefined && this.controlEpoch !== undefined && view.controlEpoch !== this.controlEpoch
    this.settingsRevision = view.settingsRevision
    this.controlEpoch = view.controlEpoch
    this.conflict = view.conflict ?? ''
    const reason = this.conflict !== '' ? `旧独立联动插件冲突：${this.conflict} 本页已停止发送并断开。`
      : view.settings.enabled === false ? '联动总开关已关闭，本页已停止发送并断开；重新开启后需手动连接和接入。'
        : !view.settings.authorized ? '联动授权已撤回，本页已停止发送并断开；重新授权后需手动连接和接入。'
          : reset ? '后台控制状态已重置，旧动作已停止并断开。可能是宿主重启或联动曾被关闭再开启；请手动连接并接入。' : ''
    if (reason !== '' && (reset || this.owner !== undefined || this.transport.state.phase !== 'disconnected')) {
      this.quiesce(reason)
    }
    this.actionLibrary = view.actionLibrary
    if (view.claimProtocol !== 1 || this.settingsRevision === undefined || !this.controlEpoch) {
      this.quiesce('设置已变化，请刷新页面')
      this.loadError = '设置已变化，请刷新页面'
      this.accept({ ...view.settings, enabled: false, authorized: false }, view.qqbot)
    } else this.accept(view.settings, view.qqbot)
    return true
  }

  /** 跨页面长轮询。单次超时立即重新读取状态；连续两次超时或其他同步错误时停止并断开。 */
  async watch(): Promise<void> {
    const watch = this.options.api.watch
    if (watch === undefined) return
    let revision = -1
    let consecutiveTimeouts = 0
    while (!this.disposed) {
      const epoch = this.epoch
      const watching = new AbortController()
      this.watching = watching
      try {
        const claim = this.claim
        const started = Date.now()
        const view = await watch(revision, AbortSignal.any([watching.signal, this.watchAbort.signal]), this.owner, claim)
        consecutiveTimeouts = 0
        if (claim && claim === this.claim && view.session) {
          if (Date.now() >= this.claimDeadline && this.owner && !(view.session.attached && view.session.ownerId !== this.ownerView?.ownerId)) {
            this.transition = { session: this.owner, kind: 'expired' }
            this.quiesce(EXPIRED_DETAIL)
          }
          else { this.acceptOwner(view.session); this.claimDeadline = started + 50000 }
        }
        if (this.disposed) return
        if (epoch !== this.epoch) { revision = -1; continue }
        revision = view.revision ?? -1
        this.loadError = ''
        if (!this.acceptView(view)) { revision = this.viewRevision ?? -1; continue }
        this.notify()
      } catch (error) {
        if (this.disposed) return
        if (watching.signal.aborted) { revision = -1; continue }
        const timedOut = error instanceof Error && error.name === 'TimeoutError'
        consecutiveTimeouts = timedOut ? consecutiveTimeouts + 1 : 0
        if (consecutiveTimeouts === 1) { revision = -1; continue }
        const detail = timedOut ? '后台状态请求连续两次超时（约 50 秒）未返回' : messageOf(error)
        this.quiesce(`联动同步已中断：${detail}。本页已停止发送并断开；同步恢复后仍需手动连接和接入。`)
        this.loadError = `联动同步已中断：${detail}。请检查 DSH 后台连接。`
        this.notify()
        await new Promise<void>(resolve => {
          const done = () => { clearTimeout(timer); this.watchAbort.signal.removeEventListener('abort', done); resolve() }
          const timer = setTimeout(done, 1000)
          this.watchAbort.signal.addEventListener('abort', done, { once: true })
        })
        revision = -1
      }
    }
  }

  private accept(settings: ToySettings, qqbot: boolean): void {
    if (!settings.authorized) this.revokeFailed = false
    if (this.settings?.authorized && !settings.authorized) this.draftGeneration++
    this.settings = settings
    this.rememberConnection()
    this.qqbot = qqbot
    this.applyConfig()
  }

  /** D0 限制只用于本次连接的规划。 */
  private applyConfig(): void {
    if (this.settings === undefined) return
    const effective = effectiveMotion(this.settings.motion, this.transport.state.hardware)
    if (!effective) {
      if (this.effective) { this.effective = undefined; this.player.stop('error', new Error(RANGE_DETAIL)) }
      return
    }
    const changed = this.effective !== undefined && JSON.stringify(this.effective) !== JSON.stringify(effective)
    if (changed && this.player.mode !== 'ai') this.player.stop('user')
    const restarting = changed && this.player.intent !== null && !this.player.paused
    this.effective = effective
    if (this.adjust.bounds && this.transport.state.hardware &&
      Math.max(effective.minPosition, this.adjust.bounds[0]) >= Math.min(effective.maxPosition, this.adjust.bounds[1])) {
      this.pause('快调的行程不在可用范围内，这个动作没有执行。请调整快调设置。')
      this.adjust = NO_ADJUST
      this.player.setAdjust(NO_ADJUST)
    }
    this.player.configureLibrary(this.actionLibrary)
    this.player.configure(this.effective)
    if (restarting) this.report('运动参数已更新：已短暂停止旧动作，并按新的用户限制重新起步。')
  }

  // ---- 连接 ----

  /** 换连接方式，只能在断开时换。 */
  select(kind: TransportKind): void {
    if (kind === this.kind) return
    if (this.transport.state.phase !== 'disconnected') throw new Error('请先断开设备再换连接方式')
    this.unsubscribe()
    this.player.dispose()
    this.kind = kind
    this.transport = this.options.transport(kind)
    this.player = this.createPlayer()
    this.unsubscribe = this.follow()
    this.applyConfig()
    this.notify()
  }

  async connect(address?: string): Promise<void> {
    if (!this.getSnapshot().enabled) throw new Error(this.conflict || '联动已关闭')
    if (this.revokePending || this.settings?.authorized !== true) throw new Error('请先完成首次授权')
    const epoch = this.epoch
    const transport = this.transport
    const attempt = ++this.connectionAttempt
    this.clearNotice()
    try {
      await this.track(transport.connect(address))
      if (attempt !== this.connectionAttempt || transport !== this.transport) return
      if (this.disposed || epoch !== this.epoch) transport.disconnect()
      else if (this.transport.state.phase === 'ready') {
        this.deviceConnected = true
        this.rememberConnection()
        this.notify()
      }
    } catch (error) {
      if (this.disposed || epoch !== this.epoch || attempt !== this.connectionAttempt) return
      if (this.transport.state.error === '') this.say(messageOf(error))
    }
  }

  /** 主动断开也撤销接入；下次连接成功后由用户重新接入。 */
  disconnect(): void {
    this.connectionAttempt++
    this.cancelPending()
    const connecting = this.transport.state.phase === 'connecting'
    const session = this.owner
    const claim = this.claim
    this.disconnecting = true
    try { this.transport.disconnect() } finally { this.disconnecting = false }
    if (session && this.owner === session) {
      this.dropOwner('', true)
      this.options.api.beacon({ action: 'session.detach', session, claim })
    }
    this.report(connecting ? '用户取消了设备连接；需要时可重新连接。' : '用户主动断开设备，已停止继续发动作；重新连接后等待新的有效动作。', session)
  }

  private createPlayer(): MotionPlayer {
    return new MotionPlayer(this.transport, {
      replayEnded: () => { this.replayKey = undefined; this.notify() },
      mayMove: () => this.canControl(),
      motionSent: () => {
        this.movedSinceStop = true
        const session = this.owner
        const record = session && this.stops.get(session)
        if (session && record && !criticalStop(record) && record.state !== 'pending') {
          this.stops.delete(session)
          this.notify()
        }
      },
      stopObserver: () => {
        const session = this.owner ?? this.stoppingSession
        let record: StopRecord | undefined
        const generation = this.transport.state.targetGeneration ?? 0
        const ownerId = this.ownerView?.ownerId
        const kind = this.kind
        return (state, detail) => {
          if (!session || (record && this.stops.get(session) !== record)) return
          if (session === this.owner && (state === 'local' || state === 'accepted')) this.movedSinceStop = false
          if (criticalStop(this.stops.get(session))) return
          record = { session, ownerId, kind, generation, state, ...detail && { detail } }
          rememberStop(this.stops, record)
          if (criticalStop(record)) writeCriticalStops(this.stops)
          this.notify()
        }
      },
      onStop: (cause, error) => { this.stopped(cause, error) },
      stopFailureHandler: () => {
        const session = this.owner ?? this.stoppingSession
        const claim = this.claim
        return error => {
          if (this.owner && (session !== this.owner || claim !== this.claim)) return
          if (session === this.owner) this.activity = 'error'
          const record = session ? this.stops.get(session) : undefined
          if (record && criticalStop(record)) this.report(stopStatus(record)[1], session)
          else this.report(error.message, session ?? null)
        }
      },
    }, this.options.clock ?? realClock)
  }

  private follow(): () => void {
    let previous = this.transport.state
    return this.transport.subscribe(() => {
      const state = this.transport.state
      const lost = previous.phase === 'ready' && (state.phase !== 'ready' || state.targetGeneration !== previous.targetGeneration)
      const becameReady = previous.phase !== 'ready' && state.phase === 'ready'
      const oldGeneration = previous.targetGeneration ?? 0
      previous = state
      if (lost) {
        const session = this.owner, claim = this.claim
        const targetChanged = state.phase !== 'disconnected'
        if (session && !this.disconnecting) this.transition = { session, kind: targetChanged ? 'target' : 'disconnected' }
        if (session && this.movedSinceStop && !criticalStop(this.stops.get(session)) && this.stops.get(session)?.state !== 'pending') {
          this.stops.set(session, { session, ownerId: this.ownerView?.ownerId, kind: this.kind, generation: oldGeneration, state: 'lost' })
          writeCriticalStops(this.stops)
        }
        this.movedSinceStop = false
        this.dropOwner(this.disconnecting ? '' : session ? reentryDetail(targetChanged, this.pausedSession === session) : this.notice, true)
        if (session && claim) this.options.api.beacon({ action: 'session.detach', session, claim })
      }
      if (becameReady) this.deviceConnected = true
      this.rememberConnection()
      this.applyConfig()
      this.syncStatus()
      this.notify()
    })
  }

  private stopped(cause: StopCause, error: Error | undefined): void {
    this.replayKey = undefined
    const ended = this.player.endedMode
    if (cause === 'burst-end' && this.phase !== undefined) { this.burstEnded(); return }
    if (cause === 'aftercare-end' && this.phase !== undefined) {
      this.phase = undefined
      this.activity = 'aftercare-ended'
      this.report('温存已结束；等待 AI 的下一段动作。')
      return
    }
    // 设备阶段被其他原因（断开、出错、超时）中止时，阶段一起结束。
    if (this.phase !== undefined && ended !== 'ai') this.phase = undefined
    if (cause === 'timeout' && ended === 'manual') {
      this.activity = 'timeout'
      this.report('手动定位已保持 30 秒，已自动停止发送；等待 AI 的下一段动作。')
      return
    }
    // 超时不清选择：AI 不知道已经超时，下一条回复只写变化项时仍按原来的选择补全（同旧插件）。
    if (cause !== 'timeout' && cause !== 'complete') this.previous = null
    this.activity = cause === 'model' ? 'model-stop' : cause === 'timeout' ? 'timeout' : cause === 'error' || cause === 'stop-error' ? 'error' : 'waiting'
    const stage = this.lastStage === undefined ? '' : `第 ${this.lastStage.index + 1} 段`
    if (cause === 'error') this.report(error?.message ?? '')
    else if (cause === 'stop-error') this.report(`停止指令发送失败：${error?.message ?? '未提供具体原因'}。无法确认设备已停下，请检查设备端并手动停止。`)
    else if (cause === 'complete') this.report('单次动作片段已播放完成。')
    else if (cause === 'timeout') this.report(this.lastStage?.tail
      ? `${stage}为末段，已到 ${this.settings?.motion.autoStopSeconds ?? 30} 秒保护时限，已自动停止发送；等待后续有效动作。`
      : `${this.lastStage?.interrupted ? '该回复剩余段落已被新消息打断；' : ''}${stage}之后未等到下一段，超过预计间隔 ${((this.lastStage?.holdMs ?? 0) / 1000).toFixed(1)} 秒加 5 秒保护余量，已自动停止发送；等待后续有效动作。`)
    else if (cause === 'disconnected') {
      const state = this.transport.state
      this.report(state.phase === 'waiting'
        ? `设备已不可用：${state.error || state.message}。已停止继续发动作；恢复可用后等待新的有效动作。`
        : `设备连接已断开：${state.error || state.message || '连接状态已改变'}。已停止继续发动作；请手动重连。`)
    }
    this.notify()
  }

  // ---- 接入和暂停 ----

  /** 在这个会话里接入对话。别的会话在驱动设备时，先让它退出。 */
  async inspectOwner(session: string): Promise<ToySessionView | undefined> {
    const observedClaim = this.claim
    const view = await this.options.api.get(session)
    if (this.disposed || observedClaim !== this.claim) return undefined
    if (session === this.owner) this.acceptOwner(view.session)
    if (!this.acceptView(view)) return undefined
    this.notify()
    return view.session
  }

  async attach(session: string, replace?: string): Promise<void> {
    if (!this.getSnapshot().enabled) throw new Error(this.conflict || '联动已关闭')
    if (this.revokePending || !this.settings?.authorized || !this.controlEpoch) throw new Error('请先完成首次授权')
    if (this.owner === session && replace === undefined) return
    if (this.transport.state.phase !== 'ready' && replace === undefined) {
      const view = await this.options.api.get(session)
      if (view.session?.ownerId) throw new ClaimConflict(view.session)
      throw new Error('请先连接设备并等它就绪')
    }
    const leaving = this.owner !== undefined ? this.detach('设备联动已转交另一个对话，本会话已停止发送并退出联动。') : undefined
    this.cancelPending()
    const epoch = ++this.epoch
    const claim = Array.from(crypto.getRandomValues(new Uint8Array(24)), byte => byte.toString(16).padStart(2, '0')).join('')
    const expectedControlEpoch = this.controlEpoch
    const started = Date.now()
    const startPaused = replace !== undefined || this.pausedSession === session
    const status = this.transport.state.phase !== 'ready' ? 'disconnected' : startPaused ? 'paused' : 'ready'
    this.pendingClaim = { session, claim }
    const current = () => this.pendingClaim?.claim === claim && epoch === this.epoch && !this.disposed &&
      !this.revokePending && this.settings?.authorized && expectedControlEpoch === this.controlEpoch &&
      (replace !== undefined || this.transport.state.phase === 'ready')
    try {
      if (leaving) await leaving
      if (!current()) return
      const view = await this.post(() => {
        if (!current()) throw new Error('session.claim.cancelled')
        return { action: 'session.attach', session, status, claim, replace, expectedControlEpoch, expectedRevision: this.viewRevision }
      })
      if (Date.now() >= started + 50000 || !current() || !view.session?.ownerId || !this.acceptView(view) || !current()) {
        this.options.api.beacon({ action: 'session.detach', session, claim, cancelPending: true })
        return
      }
      this.pendingClaim = undefined
      if (this.pausedSession && this.pausedSession !== session) this.dropOwner('')
      this.owner = session
      this.movedSinceStop = false
      if (this.stops.delete(session)) writeCriticalStops(this.stops)
      this.transition = undefined
      this.takeoverPaused = replace !== undefined
      this.replacedSession = undefined
      this.claimDeadline = started + 50000
      this.rememberReceived(session)
      this.claim = `${claim}.${view.session.ownerId}`
      this.watching?.abort()
      this.ownerView = view.session
      this.posted = status
      if (this.pausedSession === session) this.player.pause()
      else if (replace) this.pause('')
      this.syncStatus()
      this.say('')
    } catch (error) {
      if (this.pendingClaim?.claim === claim && !(error instanceof ClaimConflict)) this.cancelPending()
      throw error
    } finally {
      if (this.pendingClaim?.claim === claim) this.pendingClaim = undefined
    }
  }

  private cancelPending(): void {
    const pending = this.pendingClaim
    this.pendingClaim = undefined
    if (pending) this.options.api.beacon({ action: 'session.detach', cancelPending: true, ...pending })
  }

  /** 退出联动：设备停下，规则从这个会话的提示词里去掉。 */
  async detach(reason = '用户退出当前对话的联动，已停止发送动作；重新接入后等待新的有效动作。'): Promise<void> {
    const session = this.owner
    const claim = this.claim
    this.cancelPending()
    if (session === undefined) { if (this.pausedSession) this.dropOwner(reason); return }
    this.dropOwner(reason)
    await this.post({ action: 'session.detach', session, claim })
  }

  /** 暂停按钮和暂停快捷键：设备和文字一起停。 */
  pause(notice = '已通过暂停按钮暂停设备和分段文字；点击“继续设备”恢复。继续后只响应新的动作。'): void {
    if (this.owner === undefined || this.paused) return
    this.paused = true
    this.pausedSession = this.owner
    // 手动定位不保留：暂停后设备停在原位，恢复时等 AI 的下一段动作。
    this.stopReplay()
    if (this.player.mode === 'manual' || this.player.mode === 'extension') this.player.stop('user')
    this.player.pause()
    this.releaseText ??= this.segments?.pause(this.owner)
    this.report(notice)
    this.syncStatus()
    this.notify()
  }

  resumeTextOnly(session: string): void {
    if (this.owner || this.pausedSession !== session) return
    this.textReleased = true
    this.releaseText?.()
    this.releaseText = undefined
    this.notify()
  }

  resume(): void {
    if (!this.paused || !this.owner || Date.now() >= this.claimDeadline || this.transport.state.phase !== 'ready' || (this.segments && !this.segments.received)) return
    if (this.transport.requiresStopAck && this.stops.get(this.owner)?.state === 'pending') return
    if (this.player.motionBlocked || !this.effective) return
    this.rememberReceived(this.owner)
    this.pausedSession = undefined
    this.textReleased = false
    this.paused = false
    this.takeoverPaused = false
    this.notice = ''
    this.releaseText?.()
    this.releaseText = undefined
    if (this.transport.state.phase === 'ready') this.player.resume()
    this.syncStatus()
    this.notify()
  }

  /** 本页不再驱动这个会话。只改本地状态，不通知 host。 */
  private rememberReceived(session: string): void {
    this.received = new Map(this.segments?.received?.(session))
  }

  private dropOwner(notice: string, lostTarget = false): void {
    const session = this.owner
    this.cancelPending()
    this.stoppingSession = session
    this.owner = undefined
    this.takeoverPaused = false
    this.claim = undefined
    this.player.stop('user', undefined, !lostTarget)
    this.stoppingSession = undefined
    this.previous = null
    this.generating = undefined
    this.received.clear()
    if (!lostTarget) {
      this.textReleased = false
      this.pausedSession = undefined
      this.releaseText?.()
      this.releaseText = undefined
      this.paused = false
    }
    this.ownerView = undefined
    this.posted = undefined
    this.syncWarning = ''
    this.runs.clear()
    this.lastStage = undefined
    this.activity = 'waiting'
    this.adjust = NO_ADJUST
    this.player.setAdjust(NO_ADJUST)
    this.phase = undefined
    this.safetyInput = new SafetyWordInput()
    if (!lostTarget) {
      this.safetySpeed = undefined
      this.safetyReplies.clear()
      this.player.setSpeedLimit(undefined)
    }
    if (notice !== '') this.report(notice, session)
    else this.say('', session)
  }

  private lostClaim(view: ToySessionView): void {
    if (view.attached) {
      this.replacedSession = this.owner
      this.quiesce(REPLACED_DETAIL)
    } else if (this.owner && Date.now() >= this.claimDeadline) {
      this.transition = { session: this.owner, kind: 'expired' }
      this.quiesce(EXPIRED_DETAIL)
    } else this.quiesce('后台确认本会话已退出联动，本页动作已停止；需要时请重新接入。')
  }

  private acceptOwner(view: ToySessionView | undefined): void {
    if (view === undefined) return
    if (!view.attached || view.ownerId !== this.ownerView?.ownerId) {
      this.lostClaim(view)
      return
    }
    this.ownerView = view
  }

  private async refreshOwner(): Promise<void> {
    const session = this.owner
    if (session === undefined) return
    const claim = this.claim
    const view = await this.options.api.get(session)
    if (claim === this.claim && this.owner === session) this.acceptOwner(view.session)
  }

  private status(): DeviceStatus {
    if (this.transport.state.phase !== 'ready') return 'disconnected'
    return this.paused ? 'paused' : 'ready'
  }

  /** 设备状态变了就报给 host（进 qqbot:runtime 的 device 行）。按顺序发，失败时重读会话。 */
  private syncStatus(): void {
    const session = this.owner
    if (session === undefined) return
    const status = this.status()
    if (status === this.posted) return
    this.posted = status
    const claim = this.claim
    void this.post({ action: 'session.status', session, status, claim }).then(
      (view) => { if (claim === this.claim && this.owner === session) { this.syncWarning = ''; this.acceptOwner(view.session); this.notify() } },
      async (error: unknown) => {
        if (claim !== this.claim || this.owner !== session) return
        this.posted = undefined
        this.syncWarning = `上次设备状态未同步到对话：${messageOf(error)}。这次上报失败本身没有触发停止。`
        this.notify()
        await this.refreshOwner().catch(() => {})
      },
    )
  }

  private post(action: ToyAction | (() => ToyAction), accept?: (view: ToyView) => void) {
    if ((!this.controlEpoch || this.settingsRevision === undefined) && typeof action !== 'function'
      && action.action !== 'authorization.revoke') return Promise.reject(new Error('设置已变化，请刷新页面'))
    const ownedClaim = typeof action !== 'function' && 'claim' in action ? action.claim : undefined
    const next = this.queue.catch(() => {}).then(() => this.options.api.post(typeof action === 'function' ? action() : action)).then(view => {
      if (ownedClaim && ownedClaim === this.claim && view.session) this.acceptOwner(view.session)
      accept?.(view)
      return view
    })
    const guarded = next.catch(error => {
      if (ownedClaim && ownedClaim === this.claim && error instanceof ClaimConflict) {
        this.lostClaim(error.owner)
      }
      throw error
    })
    this.queue = guarded
    return this.track(guarded)
  }

  private async track<T>(promise: Promise<T>): Promise<T> {
    this.busy++
    this.notify()
    try {
      return await promise
    } finally {
      this.busy--
      if (!this.disposed) this.notify()
    }
  }

  // ---- 右栏本场控制 ----

  /** 只由 QQ 会话的发送回显／用户消息观察器调用，草稿和 AI 文字不进入这里。 */
  observeInput(session: string, chat: string, submissions: string, generating = false): void {
    if (session !== this.owner) return
    if (this.generating !== (generating ? session : undefined)) {
      this.generating = generating ? session : undefined
      if (generating) this.stopReplay()
      this.notify()
    }
    if (!this.driving(session)) return
    this.safetyInput.observe(chat, submissions, (text, replies) => { this.stopReplay(); this.safetyWord(session, text, replies) })
  }

  private safetyWord(session: string, text: string, replies: readonly string[]): void {
    const options = this.settings?.safetyWords
    if (!options?.enabled || !options.words.some(word => text.toLocaleLowerCase().includes(word.toLocaleLowerCase()))) return
    if (!this.canControl() || this.player.intent === null || this.effective === undefined) return
    for (const reply of replies) this.safetyReplies.add(runKey(session, reply))
    for (const key of this.runs.keys()) this.safetyReplies.add(key)
    if (this.lastStage !== undefined) this.safetyReplies.add(this.lastStage.key)
    while (this.safetyReplies.size > 500) this.safetyReplies.delete(this.safetyReplies.keys().next().value!)
    this.safetySpeed = slowerSpeed(this.player.targetSpeed, this.effective)
    this.player.setSpeedLimit(this.safetySpeed)
    this.phase = undefined
    this.say('已降一档速度，等待 AI 的新回复接管。')
  }

  get burstSettings(): BurstSettings { return this.settings?.burst ?? DEFAULT_BURST }

  /** 能否由右栏直接驱动：已接入、设备就绪、未暂停。 */
  extensionSession(): string | undefined {
    return this.canControl() && this.phase === undefined && this.player.mode !== 'manual' ? this.owner : undefined
  }

  playExtension(session: string, points: readonly { at: number; pos: number }[], loop: boolean, source?: object): void {
    if (session !== this.extensionSession()) return
    if (!Array.isArray(points) || points.length < 2 || points.length > 512) throw new Error('扩展动作需要 2–512 个轨迹点')
    let previous = -1
    for (const { at, pos } of points) {
      if (!Number.isInteger(at) || at <= previous || at > 120000 || !Number.isFinite(pos) || pos < 0 || pos > 100) throw new Error('扩展动作轨迹无效')
      previous = at
    }
    if (points[0]!.at !== 0 || (loop && points[0]!.pos !== points.at(-1)!.pos)) throw new Error('扩展动作起点或循环端点无效')
    this.extensionOwner = source
    this.player.playExtension(points, loop)
    this.notify()
  }

  stopExtension(session: string, source?: object): void {
    if (this.owner === session && this.player.mode === 'extension' && (source === undefined || source === this.extensionOwner)) {
      this.player.stop('user')
      this.notify()
    }
  }

  private canControl(): boolean {
    return this.driving(this.owner ?? '') && this.transport.state.phase === 'ready' && !this.paused
  }

  /** 本场实际行程／速度：只改执行参数，不保存或上报给模型。 */
  setLiveMotion(patch: LiveAdjust): void {
    if (this.owner === undefined || this.effective === undefined) return
    if (patch.bounds !== undefined && (!patch.bounds.every(Number.isFinite) || patch.bounds[0] >= patch.bounds[1])) return
    if (patch.speed !== undefined && !Number.isFinite(patch.speed)) return
    if (patch.bounds && this.transport.state.hardware &&
      Math.max(this.effective.minPosition, Math.ceil(patch.bounds[0])) >= Math.min(this.effective.maxPosition, Math.floor(patch.bounds[1]))) {
      this.pause('快调的行程不在可用范围内，这个动作没有执行。请调整快调设置。')
      return
    }
    const next = { ...this.adjust, ...patch }
    const actual = liveMotion(null, this.effective, next)
    this.adjust = { ...next, ...next.bounds === undefined ? {} : { bounds: actual.bounds }, ...next.speed === undefined ? {} : { speed: actual.speed } }
    this.player.setAdjust(this.adjust)
    this.notify()
  }

  private get pacing(): MotionPacing { return this.settings?.pacing ?? DEFAULT_PACING }

  /** 保存设备运动时的段落间隔，从下一段起使用。无需接入或连接设备。 */
  async setPacing(seconds: number): Promise<void> {
    const pacing = parsePacing({ seconds })
    await this.updateSettings(latest => ({ ...latest, pacing }))
  }

  resetLiveMotion(): void {
    this.adjust = NO_ADJUST
    this.player.setAdjust(NO_ADJUST)
    this.notify()
  }

  /** 手动定位，value 为 0–100（映射到总设置行程）。打断当前 AI 动作，AI 的下一段动作照常接管。 */
  manual(value: number): void {
    if (!this.canControl() || this.phase !== undefined || !Number.isFinite(value)) return
    this.player.moveTo(manualPosition(value, this.effective!))
    if (this.player.mode !== 'manual') return
    this.activity = 'moving'
    this.notice = ''
    this.notify()
  }

  /** 高潮按钮：设备立即从高潮动作池随机选预设刺激设定秒数，同时告诉 AI 已开始高潮流程。 */
  async burst(): Promise<void> {
    if (!this.canControl()) throw new Error('请先连接设备、接入对话，并确认没有暂停')
    if (this.phase !== undefined) return
    const session = this.owner!
    this.player.burst(this.actionLibrary, this.burstSettings.seconds * 1000, this.burstSettings.speed)
    if (this.player.mode !== 'burst') return
    this.phase = { kind: 'burst' }
    this.activity = 'moving'
    this.say('')
    // 消息发不出去不影响设备流程。
    try { await this.post({ action: 'session.climax', session, claim: this.claim }) }
    catch (error) { if (this.owner === session) this.say(`设备已开始高潮，但没能通知 AI：${messageOf(error)}`) }
  }

  /** 取消高潮／结束温存：设备停在原位，不退出联动，等 AI 的下一段动作。 */
  async cancelPhase(): Promise<void> {
    const phase = this.phase
    if (phase === undefined) return
    const session = this.owner
    this.phase = undefined
    this.player.stop('user')
    this.activity = phase.kind === 'burst' ? 'burst-cancelled' : 'aftercare-cancelled'
    this.report(phase.kind === 'burst' ? '已取消高潮，不再发送动作；等待 AI 的下一段动作。' : '已结束温存，不再发送动作；等待 AI 的下一段动作。')
    // 高潮／温存消息还没开始处理时撤回；已在处理的回复照常出字，动作不会补执行。
    if (session !== undefined) await this.post({ action: 'session.climax.cancel', session, claim: this.claim }).catch(() => {})
  }

  /** 高潮刺激自然结束：按设置进入温存或停止。 */
  private burstEnded(): void {
    this.phase = undefined
    if (this.burstSettings.after === 'aftercare' && this.owner !== undefined) { this.startAftercare(); return }
    this.activity = 'burst-ended'
    this.report('高潮已结束；等待 AI 的下一段动作。')
  }

  private startAftercare(): void {
    this.player.aftercare(this.actionLibrary, this.burstSettings.aftercareSeconds * 1000)
    if (this.player.mode !== 'aftercare') { this.phase = undefined; this.notify(); return }
    this.phase = { kind: 'aftercare' }
    this.activity = 'moving'
    this.say('')
    // 消息发不出去不影响设备温存。
    const session = this.owner!
    void this.post({ action: 'session.aftercare', session, claim: this.claim })
      .catch(error => { if (this.owner === session) this.say(`设备已转入温存，但没能通知 AI：${messageOf(error)}`) })
  }

  // ---- dsh-qqbot 的显示时钟 ----

  /** 接上或断开 dsh-qqbot 的浏览器端服务。返回撤销函数；调用方插件停用时 cordis 也会自动撤销登记和暂停。 */
  connectSegments(segments: QqbotSegments): () => void {
    this.segments = segments
    if (this.pausedSession && !this.textReleased) this.releaseText = segments.pause(this.pausedSession)
    const unregister = segments.register({
      started: session => { if (session === this.owner) { this.stopReplay(); this.notify() } },
      adjusted: (session, reply, index, remaining) => {
        if (this.driving(session) && this.lastStage?.key === runKey(session, reply) && this.lastStage.index === index && !this.phase && !this.safetyReplies.has(this.lastStage.key) && this.player.mode === 'ai' && this.player.intent) {
          this.player.reveal(undefined, remaining)
        }
      },
      durations: (session, reply, stages, index) => this.durations(session, reply, stages, index),
      revealed: (session, reply, index, stage, holdMs) => { this.revealed(session, reply, index, stage, holdMs) },
      ended: (session, reply, reason) => { this.ended(session, reply, reason) },
    })
    this.notify()
    return () => {
      unregister()
      if (this.segments !== segments) return
      this.segments = undefined
      this.releaseText = undefined
      // 没有时钟就没有段落，也就不会再有动作；正在走的停下。
      this.player.stop('user')
      if (this.owner !== undefined) this.report('分段显示服务已退出，当前已停止发送动作；服务恢复后等待新的有效动作。')
      this.notify()
    }
  }

  /** 这个会话的段落动作要不要执行。 */
  private driving(session: string): boolean {
    return !this.paused && Date.now() < this.claimDeadline && this.transport.state.phase === 'ready' && !this.revokePending && this.getSnapshot().enabled && session === this.owner && this.settings?.authorized === true && this.effective !== undefined
  }

  private run(session: string, reply: string): Run {
    const key = runKey(session, reply)
    let run = this.runs.get(key)
    if (run === undefined) {
      this.annotations.delete(key)
      run = { start: this.previous, current: this.previous, lastIndex: -1 }
      this.runs.set(key, run)
    }
    return run
  }

  private durations(session: string, reply: string, stages: readonly SegmentStage[], index: number) {
    const stage = stages[index]
    if (!this.driving(session) || !stage || stage.salvaged || this.phase !== undefined || index < (this.received.get(reply) ?? 0)) return undefined
    const key = runKey(session, reply)
    if (this.safetyReplies.has(key)) return undefined
    const run = this.runs.get(key)
    const previous = run ? run.current : this.previous
    try {
      const active = stage.motion === undefined ? previous : reduceIntent(previous, stage.motion, this.player.selectedName)
      if (!active || (active === previous && this.player.isCompletedSelection(active))) return undefined
      if (index > 0 && active === previous && this.player.intent === null) return undefined
      const fresh = stage.motion !== undefined && (active !== previous || this.player.intent === null || this.player.mode !== 'ai')
      const pacing = this.pacing
      return (typingMs: number) => pacingHold(typingMs, fresh, pacing)
    } catch {
      // 动作本身不合法时，显示这一段时会停下并报告；这里只退回 qqbot 自己的间隔。
      return undefined
    }
  }

  private revealed(session: string, reply: string, index: number, stage: SegmentStage, holdMs: number | undefined): void {
    if (this.paused && session === this.owner && stage.motion && typeof stage.motion === 'object' &&
      'stop' in stage.motion && stage.motion.stop === true) {
      this.player.stop('model')
      this.previous = null
      this.runs.clear()
      this.report(`AI 在第${index + 1} 段要求停止；等待后续有效动作。`)
      return
    }
    if (!this.driving(session) || index < (this.received.get(reply) ?? 0)) return
    const key = runKey(session, reply)
    if (this.safetyReplies.has(key)) return
    if (this.player.mode === 'extension' && stage.salvaged !== true) {
      if (stage.motion && typeof stage.motion === 'object' && 'stop' in stage.motion && stage.motion.stop === true) this.stopExtension(session)
      return
    }
    this.stopReplay()
    const takeover = this.safetySpeed !== undefined
    if (takeover) {
      this.safetySpeed = undefined
      this.player.setSpeedLimit(undefined)
    }
    const run = this.run(session, reply)
    // 流式结束会为已经显示的末段补一次通知，只更新现有看门狗，不能重放动作。
    // 特别是保护停止或设备异常之后，这个通知不能重新启动原段落。
    if (index <= run.lastIndex) {
      if (index === run.lastIndex && holdMs === undefined) {
        this.player.reveal(undefined, holdMs)
        this.lastStage = { key: runKey(session, reply), index, tail: true, holdMs }
        this.notify()
      }
      return
    }
    run.lastIndex = index
    if (stage.salvaged === true) {
      this.recordAction(session, reply, index, '动作信息不可用')
      this.fail(run, `第 ${index + 1} 段回复格式有误，只能恢复文字，动作未执行`)
      return
    }
    let continued: boolean
    let intent: Intent | null | undefined
    try {
      // 与 resolveStageIntents 相同：第一段没写 motion 时沿用回复开始时的选择，其余没写的不变。
      if (stage.motion === undefined) {
        continued = this.player.mode === 'ai' && this.player.intent !== null
        intent = index === 0 ? run.start ?? undefined : undefined
      } else {
        const active = reduceIntent(run.current, stage.motion, this.player.selectedName)
        continued = active !== null && active === run.current && this.player.mode === 'ai' && (index > 0 || this.player.intent !== null)
        if (active && active !== run.current && this.player.completed) this.player.stop('user')
        intent = continued ? undefined : active
        run.current = active
      }
    } catch (error) {
      this.recordAction(session, reply, index, '动作信息无效')
      this.fail(run, `第 ${index + 1} 段的动作无效：${motionError(error)}`)
      return
    }
    const modelStop = stage.motion !== undefined && intent === null
    if (this.phase !== undefined) {
      this.recordAction(session, reply, index, modelStop ? '停止' : continued || intent === undefined ? undefined : this.actionLabel())
      this.notify()
      return
    }
    const keepReason = intent === undefined && this.player.intent === null && ['invalid', 'error', 'timeout', 'model-stop'].includes(this.activity)
    // 新回复未写动作时也交还控制；先完成校验，再切换程序动作。
    if (takeover && this.player.mode !== 'ai' && intent === undefined) intent = run.start
    if (!keepReason) {
      this.notice = ''
      this.activity = intent === null ? 'model-stop' : intent !== undefined || this.player.intent !== null ? 'moving' : 'no-motion'
    }
    if (intent === null) this.report(`AI 在第 ${index + 1} 段要求停止；等待后续有效动作。`)
    this.lastStage = { key: runKey(session, reply), index, tail: holdMs === undefined, holdMs }
    this.player.reveal(intent, holdMs)
    if (this.player.completed) this.activity = 'waiting'
    const action = intent === undefined && !continued ? null : this.player.intent
    const label = modelStop ? '停止' : continued || action === null ? undefined : describeAction(action, this.effective, this.player.selectedName, true)
    this.recordAction(session, reply, index, label, action ? { ...action, action: this.player.selectedName ?? action.action } : undefined, continued)
    if (intent !== undefined && !this.player.completed) this.previous = this.player.intent
    this.notify()
  }

  private ended(session: string, reply: string, reason: SegmentEndReason): void {
    const key = runKey(session, reply)
    const run = this.runs.get(key)
    this.runs.delete(key)
    this.notify()
    if (this.safetyReplies.has(key)) return
    if (reason === 'closed' && run !== undefined && this.driving(session) && this.player.mode === 'ai') {
      this.player.stop('user')
      return
    }
    // 只有已经开始驱动的回复才停；没显示过段落的回复没有 run。
    if (reason === 'failed' && run !== undefined && this.driving(session)) this.fail(run, `回复在第 ${run.lastIndex + 1} 段后被分段时钟判为无效或被替换，无法继续可靠执行`)
    if (reason === 'interrupted' && run !== undefined && this.driving(session)) {
      if (this.lastStage?.key === key) this.lastStage.interrupted = true
      this.report(`新消息已打断这条回复的剩余段落；${this.paused ? '设备仍处于用户暂停状态。' : this.player.intent !== null ? '当前动作不会因此立即停止，仍受现有保护倒计时限制。' : '当前没有运行中的动作。'}`)
    }
  }

  private fail(run: Run, reason: string): void {
    // 只停止出错段；下一段仍可用完整有效动作重新开始，不能继承出错前的选择。
    run.current = null
    this.player.stop('error', new Error(reason))
    if (this.paused) this.player.pause()
    this.activity = 'invalid'
    this.report(`${reason}；当前动作已停止，后续完整有效动作仍可执行。`)
    this.notify()
  }

  private recordAction(session: string, reply: string, index: number, label: string | undefined, intent?: Intent, continued = false): void {
    const key = runKey(session, reply)
    let row = this.annotations.get(key)
    if (row === undefined) { row = new Map(); this.annotations.set(key, row) }
    row.set(index, { label, intent, continued })
    if (this.annotations.size > 500) this.annotations.delete(this.annotations.keys().next().value!)
  }

  stageAction(session: string, reply: string, index: number): string | undefined {
    return this.annotations.get(runKey(session, reply))?.get(index)?.label
  }

  stageAnnotation(session: string, reply: string, stages: readonly SegmentStage[], index: number) {
    return this.annotations.get(runKey(session, reply))?.get(index) ?? historicalStage(stages, index)
  }

  stageIntent(session: string, reply: string, stages: readonly SegmentStage[], index: number): Intent | undefined {
    const record = this.annotations.get(runKey(session, reply))?.get(index)
    return record ? record.intent : historicalStage(stages, index).intent
  }

  private stopReplay(): void {
    if (this.replayKey && this.player.mode === 'ai') {
      const previous = this.previous
      this.player.stop('user')
      this.previous = previous
    }
    this.replayKey = undefined
  }

  replayState(session: string, reply: string, index: number) {
    const playing = this.player.mode === 'ai' && this.replayKey === runKey(runKey(session, reply), String(index))
    const unavailable = !this.driving(session) || !!this.phase || this.player.motionBlocked
    const busy = this.generating === session || !!this.segments?.received?.(session).size
    const seconds = this.settings?.motion.autoStopSeconds ?? 30
    const title = unavailable ? '设备未连接' : busy ? '回复进行中，稍后再试' : playing ? '停止重放'
      : seconds === 0 ? '重放并循环这段动作（不自动停止）' : `重放并循环这段动作（${seconds} 秒后自动停止）`
    return { title, playing, disabled: unavailable || busy }
  }

  replayStage(session: string, reply: string, stages: readonly SegmentStage[], index: number): void {
    const state = this.replayState(session, reply, index)
    if (state.disabled) return
    if (state.playing) { this.stopReplay(); this.notify(); return }
    const intent = this.stageIntent(session, reply, stages, index)
    if (!intent) return
    const previous = this.previous
    const recorded = this.annotations.get(runKey(session, reply))?.get(index)?.intent
    this.player.replay(intent, recorded?.action)
    if (this.player.intent !== null) {
      this.previous = previous
      this.replayKey = runKey(runKey(session, reply), String(index))
      this.lastStage = { key: runKey(session, reply), index, tail: true, holdMs: undefined }
    }
    this.notify()
  }

  private actionLabel(): string {
    const mode = this.player.mode
    if (mode === 'manual') return '手动定位'
    if (mode === 'standby') return `待机缓动 · ${this.player.presetName ?? ''}`
    if (mode === 'aftercare') return this.player.presetName === undefined ? '温存' : `温存 · ${this.player.presetName}`
    if (mode === 'burst') return this.player.presetName === undefined ? '高潮' : `高潮 · ${this.player.presetName}`
    if (this.player.intent !== null && this.effective !== undefined && (this.adjust.bounds !== undefined || this.adjust.speed !== undefined)) {
      const actual = liveMotion(this.player.intent, this.effective, this.adjust)
      return `${this.player.presetName ?? this.player.intent.action} · 行程 ${actual.bounds.join('–')} · ${actual.speed} unit/s`
    }
    return describeAction(this.player.intent, this.effective, this.player.selectedName)
  }

  /** 右侧面板只读播放器现有状态；读取不续期、不发包、不恢复运动。 */
  livePlayback(session: string): { action: string; name: string; range: string | undefined; speed: string | undefined; remainingMs: number | undefined; tail: boolean; position: number | undefined } | undefined {
    if (this.owner !== session || !this.getSnapshot().enabled) return undefined
    const target = this.player.intent === null ? undefined : this.player.displayPosition
    const config = this.effective
    const intent = this.player.mode === 'ai' ? this.player.intent : null
    const actual = intent === null || config === undefined ? undefined : liveMotion(intent, config, this.adjust)
    const chosen = this.player.presetName
    const auto = intent !== null && (intent.action === AUTO_ACTION || (chosen !== undefined && chosen.toLowerCase() !== intent.action.toLowerCase()))
    return {
      action: this.actionLabel(),
      name: intent === null ? chosen ?? this.actionLabel() : auto ? chosen === undefined ? '自动选择' : `自动选择 · ${chosen}` : chosen ?? intent.action,
      range: actual === undefined || intent === null ? undefined : `${this.adjust.bounds === undefined ? `${RANGE_LABELS[intent.range]} ` : ''}${actual.bounds.join('–')}`,
      speed: this.player.intent === null ? undefined : `${intent === null ? '' : `${TIER_LABELS[intent.tier]}速 · `}${this.player.targetSpeed} unit/s`,
      remainingMs: this.player.remainingMs(),
      tail: this.lastStage?.tail === true,
      // 显示为总设置行程内的 0–100，和手动定位滑条一致。
      position: target === undefined || config === undefined ? undefined
        : (target - config.minPosition) * 100 / (config.maxPosition - config.minPosition),
    }
  }

  tailPlayback(session: string, reply: string, index: number): TailPlayback | undefined {
    if (this.owner !== session || this.lastStage?.key !== runKey(session, reply) || this.lastStage.index !== index || !this.lastStage.tail) return undefined
    const remainingMs = this.player.remainingMs()
    return remainingMs === undefined ? undefined : { remainingMs, paused: this.player.paused, ...this.settings?.motion.standby !== undefined && this.player.mode !== 'standby' ? { standby: true } : {} }
  }

  // ---- 快捷键 ----

  /** 全局 keydown（捕获阶段）。暂停键只暂停；恢复键（用户设了才有）只恢复。返回是否处理了。 */
  hotkey(event: KeyLike): boolean {
    if (this.owner === undefined || this.settings === undefined) return false
    const resume = this.settings.resumeHotkey
    if (this.paused) {
      if (resume === undefined || !matchesHotkey(resume, event)) return false
      this.resume()
      return true
    }
    if (!matchesHotkey(this.settings.hotkey, event)) return false
    this.pause('已通过暂停快捷键暂停设备和分段文字；点击“继续设备”或使用已设置的恢复快捷键恢复。继续后只响应新的动作。')
    return true
  }

  // ---- 结束 ----

  /** 页面关闭：停下设备，告诉 host 退出联动（keepalive，不等结果）。 */
  pagehide(reason = '当前页面正在关闭或刷新，已停止继续发动作并退出联动。'): void {
    const claim = this.claim
    const session = this.owner
    this.epoch++
    this.connectionAttempt++
    this.dropOwner(reason)
    if (session !== undefined) this.options.api.beacon({ action: 'session.detach', session, claim })
    this.transport.disconnect()
  }

  dispose(): void {
    if (this.disposed) return
    this.pagehide('联动模块已卸载，已停止继续发动作、断开设备并退出联动。')
    this.epoch++
    this.disposed = true
    this.watchAbort.abort()
    this.unsubscribe()
    this.player.dispose()
    this.listeners.clear()
    this.annotations.clear()
  }
}
