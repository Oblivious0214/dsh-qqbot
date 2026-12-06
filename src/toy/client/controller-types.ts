import type { ToySessionView, ToySettings } from '../api-types.ts'
import type { LiveAdjust, LiveMotion } from '../core/motion.ts'
import type { ToyApi } from './api.ts'
import type { Clock, ProgramKind, StopEvidence } from './player.ts'
import type { Transport, TransportState } from './transport.ts'
import type { ActionLibrary } from '../motion-library/config.ts'
import type { MotionPacing } from '../core/pacing.ts'

export type TransportKind = Transport['kind']
/** 浏览器本页的执行结果；不写入提示词或持久化设置。 */
export type ToyActivity = 'waiting' | 'no-motion' | 'model-stop' | 'moving' | 'invalid' | 'timeout' | 'error' | 'burst-ended' | 'aftercare-ended' | 'burst-cancelled' | 'aftercare-cancelled'

/** 右栏高潮／温存阶段，由程序驱动设备；期间 AI 回复只出字，不执行动作。 */
export interface BurstPhase {
  readonly kind: 'burst' | 'aftercare'
}

export interface ControllerOptions {
  readonly api: ToyApi
  readonly transport: (kind: TransportKind) => Transport
  readonly kind: TransportKind
  readonly clock?: Clock
}

export interface StopRecord {
  session: string
  generation: number
  ownerId: string | undefined
  kind: TransportKind
  detail?: string
  state: StopEvidence
}

export interface ToySnapshot {
  readonly transition?: { session: string; kind: 'expired' | 'disconnected' | 'target' }
  readonly textReleased?: boolean
  readonly rangeUnavailable?: boolean
  readonly takeoverPaused?: boolean
  readonly revokeFailed?: boolean
  readonly stops: ReadonlyMap<string, StopRecord>
  readonly replacedSession: string | undefined
  readonly pausedSession: string | undefined
  readonly deviceConnected: boolean
  readonly actionLibrary?: ActionLibrary
  readonly enabled: boolean
  readonly conflict: string
  /** host 设置；还没读到时为 undefined。 */
  readonly settings: ToySettings | undefined
  readonly loadError: string
  /** dsh-qqbot 的 host 端在场。 */
  readonly qqbot: boolean
  /** dsh-qqbot 的浏览器端时钟在场。没有它时段落动作不会执行。 */
  readonly segments: boolean
  readonly kind: TransportKind
  readonly transport: TransportState
  /** 正在驱动设备的会话。 */
  readonly owner: string | undefined
  readonly ownerView: ToySessionView | undefined
  readonly paused: boolean
  /** 设备正在按某个选择运动（暂停时为 false）。 */
  readonly moving: boolean
  readonly activity: ToyActivity
  /** 最近一条给用户看的说明，例如"等不到下一段动作，已自动停止"。 */
  readonly notice: string
  readonly noticeSession: string | undefined
  readonly syncWarning: string
  readonly busy: boolean
  /** 本场实际参数，切换接入会话或刷新页面后清空。 */
  readonly adjust: LiveAdjust
  /** 设备运动时的段落间隔，设置页和右栏共用。 */
  readonly pacing: MotionPacing
  readonly liveMotion: LiveMotion | undefined
  readonly phase: BurstPhase | undefined
  /** 播放器当前由谁驱动。 */
  readonly mode: ProgramKind | 'ai'
}
