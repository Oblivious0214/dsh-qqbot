import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ToyAction } from '../../src/toy/api-types.ts'
import { ToyHost } from '../../src/toy/index.ts'
import { ToyController } from '../../src/toy/client/controller.ts'
import { defaultSettings, parseSettings } from '../../src/toy/settings.ts'
import { FakeClock, flush, MockTransport } from './fakes.ts'

function setup(connected = false) {
  const dir = mkdtempSync(join(tmpdir(), 'toy-promotion-'))
  const host = new ToyHost(dir, () => {})
  host.settings.save({ ...defaultSettings(), authorized: true, ...connected ? { deviceConnected: true } : {} })
  const clock = new FakeClock()
  const transport = new MockTransport(clock)
  transport.setPhase('disconnected')
  const actions: ToyAction[] = []
  let fail = false
  const controller = new ToyController({ kind: 'buttplug', clock, transport: () => transport, api: {
    get: async () => host.view(), beacon() {}, post: async action => {
      actions.push(action)
      if (fail) { fail = false; throw new Error('模拟保存失败') }
      return action.action === 'promotion.open' ? host.openPromotion() : host.view(host.apply(action))
    },
  } })
  return { dir, host, controller, transport, actions, fail: () => { fail = true } }
}

describe('device promotion history', () => {
  it('claims only once across windows and host restarts even with linkage disabled', () => {
    const { dir, host } = setup()
    host.apply({ action: 'module.enable', enabled: false })
    expect(host.openPromotion().showDeviceIntro).toBe(true)
    expect(host.openPromotion().showDeviceIntro).toBe(false)
    expect(new ToyHost(dir, () => {}).openPromotion().showDeviceIntro).toBe(false)
    expect(host.settings.value.enabled).toBe(false)
  })

  it('keeps promotion until a device becomes ready, then hides it before the save completes', async () => {
    const { controller, host, transport } = setup()
    await controller.load()
    transport.setPhase('connecting')
    transport.setPhase('waiting')
    expect(controller.getSnapshot().deviceConnected).toBe(false)
    expect(host.settings.value.deviceConnected).toBeUndefined()
    transport.setPhase('ready')
    expect(controller.getSnapshot().deviceConnected).toBe(true)
    controller.disconnect()
    expect(controller.getSnapshot().deviceConnected).toBe(true)
    expect(await controller.openPromotion()).toBe(false)
    await flush()
    expect(host.settings.value.deviceConnected).toBe(true)
    controller.dispose()
  })

  it('loads persisted history and hides promotion without connecting', async () => {
    const { controller, transport, actions } = setup(true)
    await controller.load()
    expect(controller.getSnapshot().deviceConnected).toBe(true)
    expect(await controller.openPromotion()).toBe(false)
    expect(transport.state.phase).toBe('disconnected')
    expect(actions).toHaveLength(0)
    controller.dispose()
  })
})
