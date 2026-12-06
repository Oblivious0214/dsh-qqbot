import type { StopRecord } from './controller-types.ts'
import { criticalStop } from './status.ts'

/** 当前标签页的原因缓存：只存会话键与提示，不存聊天或动作参数，不参与控制。 */
const KEY = 'dsh-qqbot:toy-interruptions'
const MAX_ENTRIES = 200
const MAX_REASON = 2000

export function readInterruptionHistory(): Map<string, string> {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(value)) return new Map()
    return new Map(value.slice(-MAX_ENTRIES).filter((row): row is [string, string] =>
      Array.isArray(row) && row.length === 2 && typeof row[0] === 'string' && row[0].length > 0 && row[0].length <= 512
      && typeof row[1] === 'string' && row[1].length > 0 && row[1].length <= MAX_REASON))
  } catch { return new Map() }
}

export function writeInterruptionHistory(history: ReadonlyMap<string, string>): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...history].slice(-MAX_ENTRIES).map(([session, reason]) => [session, reason.slice(0, MAX_REASON)])))
  } catch { /* 禁用浏览器存储或空间不足时仍保留本页内存提示，不能影响停止。 */ }
}

const STOP_KEY = 'dsh-qqbot:toy-critical-stops'

export function readCriticalStops(): Map<string, StopRecord> {
  const records = new Map<string, StopRecord>()
  try {
    const rows: unknown = JSON.parse(sessionStorage.getItem(STOP_KEY) ?? '[]')
    if (Array.isArray(rows)) for (const row of rows) {
      if (row && typeof row.session === 'string' && typeof row.generation === 'number'
        && (row.kind === 'bluetooth' || row.kind === 'buttplug') && criticalStop(row)
        && (row.state === 'lost' || typeof row.detail === 'string')) records.set(row.session, { ...row, ownerId: undefined })
    }
  } catch { /* 浏览器存储不可用时仍显示本页记录。 */ }
  return records
}

export function writeCriticalStops(records: ReadonlyMap<string, StopRecord>): void {
  try {
    const rows = [...records.values()].filter(criticalStop).map(({ session, generation, kind, state, detail }) =>
      ({ session, generation, kind, state, detail }))
    sessionStorage.setItem(STOP_KEY, JSON.stringify(rows))
  } catch { /* 不影响内存中的证据与设备控制。 */ }
}
