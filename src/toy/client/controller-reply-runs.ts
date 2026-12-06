import type { Intent } from '../core/intent.ts'

export interface Run {
  /** 这条回复开始时本会话的选择。 */
  readonly start: Intent | null
  current: Intent | null
  lastIndex: number
}

export const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error)
export const motionError = (error: unknown): string => {
  const detail = messageOf(error)
  if (detail === 'motion 须为对象') return '动作内容不是可解析的动作结构'
  if (detail === 'motion.range 无效') return '动作范围不受支持'
  if (detail === 'motion.tier 无效') return '速度档位不受支持'
  if (detail === 'motion.action 无效') return '动作类型不受支持'
  if (detail.includes('首次启动或停止后')) return '首次启动或停止后，需要完整的范围、速度档位和动作类型'
  if (detail.includes('motion 只接受')) return '动作含有不支持的字段，或把停止与运动参数混在一起'
  return detail
}
export const runKey = (session: string, reply: string) => `${session}\u0000${reply}`
