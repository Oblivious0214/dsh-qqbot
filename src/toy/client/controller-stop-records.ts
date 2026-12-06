import type { StopRecord } from './controller-types.ts'
import { criticalStop } from './status.ts'

export function rememberStop(stops: Map<string, StopRecord>, record: StopRecord): void {
  const session = record.session
  stops.delete(session)
  stops.set(session, record)
  if (stops.size > 200) {
    for (const [key, older] of stops) {
      if (key !== session && !criticalStop(older) && older.state !== 'pending') { stops.delete(key); break }
    }
  }
}
