export interface MotionPacing {
  /** 新动作段落停留的秒数。 */
  readonly seconds: number
}

export const DEFAULT_PACING: MotionPacing = Object.freeze({ seconds: 2.5 })
export const PACING_SECONDS = { min: 1, max: 120 } as const

/** 旧版本保存的 min/max/speed 没有 seconds，按默认处理。 */
export function parsePacing(value: unknown): MotionPacing {
  if (!value || typeof value !== 'object') throw new Error('设备运动时段落间隔设置无效')
  const { seconds = DEFAULT_PACING.seconds } = value as Partial<MotionPacing>
  if (!Number.isFinite(seconds) || seconds < PACING_SECONDS.min || seconds > PACING_SECONDS.max) {
    throw new Error(`设备运动时段落间隔须为 ${PACING_SECONDS.min}–${PACING_SECONDS.max} 秒`)
  }
  return { seconds }
}

/** 时钟按下一段及当前打字档位计算基础间隔。 */
export function pacingHold(typingMs: number, fresh: boolean, pacing: MotionPacing): number {
  return Math.max(300, Math.round(typingMs * 0.8), fresh ? pacing.seconds * 1000 : 0)
}
