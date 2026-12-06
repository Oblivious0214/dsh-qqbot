import { describe, expect, it } from 'vitest'
import { DEFAULT_PACING, pacingHold, parsePacing } from '../../src/toy/core/pacing.ts'

import { typingDelay } from '../../src/pacing.ts'

describe('motion pacing', () => {
  it('scales each typing speed, its jitter and cap, with a 300 ms lower bound', () => {
    for (const [speed, cap] of [['fast', 2240], ['normal', 3200], ['slow', 4480]] as const) {
      expect(pacingHold(typingDelay('字'.repeat(500), speed), false, DEFAULT_PACING)).toBe(cap)
      for (const jitter of [0, 0.5, 1]) {
        const base = typingDelay('四个汉字', speed, () => jitter)
        expect(pacingHold(base, false, DEFAULT_PACING)).toBe(Math.max(300, Math.round(base * 0.8)))
      }
    }
    expect(pacingHold(300, false, DEFAULT_PACING)).toBe(300)
    expect(pacingHold(300, true, DEFAULT_PACING)).toBe(2500)
    expect(pacingHold(4000, true, DEFAULT_PACING)).toBe(3200)
  })

  it('preserves explicit seconds and defaults older settings to 2.5 seconds', () => {
    expect(parsePacing({ min: 5, max: 20 })).toEqual({ seconds: 2.5 })
    for (const seconds of [1, 2.5, 5, 120]) expect(parsePacing({ seconds })).toEqual({ seconds })
    for (const seconds of [0, 121, NaN, null, '8']) expect(() => parsePacing({ seconds })).toThrow()
  })
})
