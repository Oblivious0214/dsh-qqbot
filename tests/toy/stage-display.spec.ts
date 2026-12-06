import { describe, expect, it, vi } from 'vitest'
import { countdownLabel, describeAction, historicalAction } from '../../src/toy/client/stage-display.ts'
import { defaultSettings, parseSettings } from '../../src/toy/settings.ts'
import { defaultMotion } from '../../src/toy/core/config.ts'

import { createElement, type ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { installStageBadges } from '../../src/toy/client/stage-badge.tsx'
import type { ToyController } from '../../src/toy/client/controller.ts'
import { historicalStage, type SegmentAnnotationProps } from '../../src/toy/client/stage-display.ts'

vi.mock('react', async original => ({
  ...await original<typeof import('react')>(),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}))
vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({ IconRefreshOutlineRegular: () => null }))

describe('read-only stage labels', () => {
  it('shows replay buttons only with action labels at playable action boundaries', () => {
    let settings = defaultSettings()
    expect(settings.display).toEqual({ actions: true, countdown: false })
    const stages = [
      { text: '闲聊' }, { text: '开始', motion: { range: 'full', tier: 'low', action: 'auto' } },
      { text: '继续' }, { text: '重复', motion: { range: 'full', tier: 'low', action: 'auto' } },
      { text: '换', motion: { tier: 'high' } }, { text: '停', motion: { stop: true } }, { text: '闲聊' },
      { text: '动作无效', motion: { tier: 'high' } }, { text: '格式损坏', salvaged: true },
    ]
    const controller = {
      getSnapshot: () => ({ enabled: true, settings }), subscribe: () => () => {},
      tailPlayback: () => undefined,
      stageAnnotation: (_s: string, _r: string, all: typeof stages, i: number) => historicalStage(all, i),
      replayState: () => ({ title: '重放并循环这段动作（30 秒后自动停止）', playing: false, disabled: false }),
    } as unknown as ToyController
    let Badge!: ComponentType<SegmentAnnotationProps>
    const dispose = installStageBadges({ register: () => () => {}, pause: () => () => {},
      annotate: component => { Badge = component; return () => {} },
    }, controller)
    const render = (index: number) => renderToStaticMarkup(createElement(Badge, { session: 's', reply: 'r', stages, index,
      playback: () => ({ index: 0, status: 'running', remainingMs: 1000 }) }))
    for (const [index, label] of [[1, '全程 · 慢速'], [4, '全程 · 快速']] as const) {
      expect(render(index)).toContain(label)
      expect(render(index)).toContain('<button')
    }
    for (const index of [0, 2, 3, 6]) expect(render(index)).toBe('')
    for (const [index, label] of [[5, '停止'], [7, '动作信息不完整或无效'], [8, '动作信息不可用']] as const) {
      expect(render(index)).toContain(label)
      expect(render(index)).not.toContain('<button')
    }
    settings = { ...settings, display: { actions: true, countdown: true } }
    expect(render(0)).toContain('data-label="剩余 1.0 秒"')
    expect(render(0)).not.toMatch(/<button|无动作|停止/)
    settings = { ...settings, display: { actions: false, countdown: true } }
    expect(render(0)).toContain('data-label="剩余 1.0 秒"')
    for (const index of stages.keys()) expect(render(index)).not.toMatch(/<button|全程|停止/)
    settings = { ...settings, display: { actions: false, countdown: false } }
    for (const index of stages.keys()) expect(render(index)).toBe('')
    dispose()
  })
  it('shows the written name, marks auto and pool fallbacks, without inventing old coordinates', () => {
    const intent = { range: 'upper', tier: 'high', action: '滑动' } as const
    expect(describeAction(intent, defaultMotion())).toBe('龟头 70–100 · 快速 · 滑动')
    expect(describeAction(intent, defaultMotion(), '滑动')).toBe('龟头 70–100 · 快速 · 滑动')
    // 写的名称不在该档动作池里时，按 auto 抽到别的动作。
    expect(describeAction(intent, defaultMotion(), '稳定节奏')).toBe('龟头 70–100 · 快速 · 自动选择 · 稳定节奏')
    expect(describeAction({ ...intent, action: 'auto' }, defaultMotion(), '稳定节奏', true)).toBe('龟头 70–100 · 快速 · 稳定节奏')
    expect(describeAction({ ...intent, action: 'auto' }, defaultMotion(), undefined, true)).toBe('龟头 70–100 · 快速')
    expect(describeAction({ ...intent, action: 'auto' })).toBe('龟头 · 快速 · 自动选择')
    const stages = [{ text: 'a', motion: intent }, { text: 'b', motion: { tier: 'low' } }, { text: 'c' }, { text: 'd', motion: { stop: true } }]
    expect(historicalAction(stages, 2)).toBeUndefined()
    expect(historicalAction([{ text: 'a', motion: intent }, { text: 'b', motion: intent }], 1)).toBeUndefined()
    expect(historicalAction(stages, 3)).toBe('停止')
    expect(historicalAction([{ text: 'a', motion: { tier: 'high' } }], 0)).toContain('不完整')
    expect(historicalAction([{ text: 'a' }], 0)).toBeUndefined()
    expect(historicalAction([{ text: 'a', salvaged: true }], 0)).toBe('动作信息不可用')
  })
  it('distinguishes paragraph timing from the last action safety timeout', () => {
    expect(countdownLabel(0, undefined)).toBeUndefined()
    expect(countdownLabel(0, { index: 0, status: 'history', remainingMs: 0 })).toBeUndefined()
    expect(countdownLabel(0, { index: 0, status: 'paused', remainingMs: 1234 })).toBe('已暂停 · 剩余 1.3 秒')
    expect(countdownLabel(0, { index: 0, status: 'running', remainingMs: 0 })).toBe('等待下一段')
    expect(countdownLabel(0, { index: 0, status: 'complete', remainingMs: 0 }, { remainingMs: 5000, paused: true })).toBe('已暂停 · 5.0 秒后自动停止')
    expect(countdownLabel(0, { index: 0, status: 'interrupted', remainingMs: 0 }, { remainingMs: 5000, paused: false })).toBe('已取消')
    expect(countdownLabel(0, { index: 0, status: 'failed', remainingMs: 0 })).toBe('未完成')
    expect(countdownLabel(0, { index: 1, status: 'running', remainingMs: 500 })).toBeUndefined()
    expect(countdownLabel(0, { index: 0, status: 'complete', remainingMs: 0 })).toBeUndefined()
  })
  it('persists independent preferences without altering motion or authorization', () => {
    const initial = defaultSettings()
    const next = parseSettings({ ...initial, display: { actions: false, countdown: true } })
    expect(next).toEqual({ ...initial, display: { actions: false, countdown: true } })
    expect(parseSettings(initial)).toEqual(initial)
    expect(() => parseSettings({ ...initial, display: { actions: 'false', countdown: true } })).toThrow('气泡显示')
  })
})
