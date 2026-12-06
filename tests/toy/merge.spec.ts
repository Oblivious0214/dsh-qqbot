import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as qqbot from '../../src/index.ts'
import { assembleParts, renderRuntime } from '../../src/prompt.ts'
import { STATE_PATH, type ToyView } from '../../src/toy/api-types.ts'
import { ToyHost, standaloneToyActive } from '../../src/toy/index.ts'
import { defaultSettings, SettingsStore } from '../../src/toy/settings.ts'
import * as storage from '../../src/toy/storage.ts'

type Route = { path: string; fetch(request: Request): Promise<Response> }
const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup() })

async function mount(legacy = false) {
  const root = new Context()
  const routes = new Map<string, Route>()
  const entry = { options: { name: 'dsh-toy-buttplug' }, disabled: !legacy }
  root.provide('loader', { entries: () => [entry] })
  root.provide('connection', { fetch: { register(route: Route) {
    if (routes.has(route.path)) throw new Error(`重复路由 ${route.path}`)
    routes.set(route.path, route)
    return () => { routes.delete(route.path) }
  } } })
  const fiber = await root.plugin(qqbot)
  cleanups.push(() => fiber.dispose())
  const call = async (body?: unknown) => {
    const response = await routes.get(STATE_PATH)!.fetch(new Request(`http://localhost${STATE_PATH}?session=s1`,
      body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }))
    return { status: response.status, view: await response.json() as ToyView }
  }
  const prompt = () => assembleParts(root.qqbot.content, root.qqbot.store, { id: 's1' })
  return { root, routes, entry, fiber, call, prompt }
}

describe('single package linkage', () => {
  it('defaults to visible actions and hidden countdown and writes a migration version on first save', () => {
    const dir = mkdtempSync(join(process.env['DSH_HOME']!, 'display-default-'))
    const file = join(dir, 'settings.json')
    const host = new ToyHost(dir, () => {})
    const defaults = { enabled: true, authorized: false, display: { actions: true, countdown: false } }
    expect(host.settings.value).toMatchObject(defaults)
    expect(existsSync(file)).toBe(false)
    host.apply({ action: 'module.enable', enabled: false })
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ ...defaults, enabled: false, migrationVersion: 1 })
    expect(new ToyHost(dir, () => {}).settings.value.enabled).toBe(false)
    host.reset()
    expect(host.settings.value).toMatchObject(defaults)
  })

  it.each([{ actions: false, countdown: true }, { actions: false, countdown: false }])('preserves independent annotation choices through enable transitions and reload: %j', display => {
    const dir = mkdtempSync(join(process.env['DSH_HOME']!, 'display-enable-'))
    const host = new ToyHost(dir, () => {})
    host.apply({ action: 'module.enable', enabled: true })
    expect(host.settings.value.display).toEqual({ actions: true, countdown: false })
    host.settings.save({ ...host.settings.value, display })
    host.settings.save({ ...host.settings.value, hotkey: 'Ctrl+KeyM' })
    host.apply({ action: 'module.enable', enabled: true })
    expect(host.settings.value.display).toEqual(display)
    expect(new ToyHost(dir, () => {}).settings.value.display).toEqual(display)
    host.apply({ action: 'module.enable', enabled: false })
    expect(host.settings.value.display).toEqual(display)
    host.apply({ action: 'module.enable', enabled: true })
    expect(new ToyHost(dir, () => {}).settings.value.display).toEqual(display)
    expect(host.settings.value.authorized).toBe(false)
    expect(host.view('s1').session?.attached).toBe(false)
  })

  it('migrates enabled and authorized files once, including absent and partial display settings', () => {
    for (const display of [{ actions: false, countdown: true }, { actions: true, countdown: true }, { countdown: true }, undefined]) {
      const dir = mkdtempSync(join(process.env['DSH_HOME']!, 'display-migrate-'))
      const file = join(dir, 'settings.json')
      const persisted = () => JSON.parse(readFileSync(file, 'utf8'))
      writeFileSync(file, JSON.stringify({ ...defaultSettings(), enabled: true, authorized: true, display }))
      const host = new ToyHost(dir, () => {})
      const migrated = { actions: true, countdown: display?.countdown ?? false }
      expect(host.settings.value.display).toEqual(migrated)
      expect(persisted()).toMatchObject({ migrationVersion: 1, display: migrated })

      const { motion, behavior, hotkey } = host.settings.value
      const { controlEpoch, settingsRevision } = host.view()
      const hidden = { ...migrated, actions: false }
      host.apply({ action: 'settings.save', settings: { motion, behavior, hotkey, display: hidden },
        expectedControlEpoch: controlEpoch, expectedSettingsRevision: settingsRevision })
      expect(persisted()).toMatchObject({ migrationVersion: 1, display: hidden })
      expect(new ToyHost(dir, () => {}).settings.value.display).toEqual(hidden)
    }
  })

  it('marks other legacy files as migrated without changing the display preference on later enable or grant', () => {
    const hidden = { actions: false, countdown: true }
    for (const [enabled, authorized, display] of [
      [false, true, hidden], [true, false, hidden], [false, false, undefined], [undefined, true, hidden],
    ] as const) {
      const dir = mkdtempSync(join(process.env['DSH_HOME']!, 'display-preserve-'))
      const file = join(dir, 'settings.json')
      const persisted = () => JSON.parse(readFileSync(file, 'utf8'))
      writeFileSync(file, JSON.stringify({ ...defaultSettings(), enabled, authorized, display }))
      const host = new ToyHost(dir, () => {})
      expect(host.settings.value.display).toEqual(display)
      expect(persisted()).toMatchObject({ migrationVersion: 1 })

      host.apply({ action: 'module.enable', enabled: true })
      host.apply({ action: 'authorization.revoke' })
      const { controlEpoch, settingsRevision } = host.view()
      const { motion, hotkey } = host.settings.value
      host.apply({ action: 'authorization.grant', settings: { motion, hotkey },
        expectedControlEpoch: controlEpoch, expectedSettingsRevision: settingsRevision })
      expect(persisted()).toMatchObject({ enabled: true, authorized: true, migrationVersion: 1 })
      expect(new ToyHost(dir, () => {}).settings.value.display).toEqual(display)
    }
  })

  it('keeps a readable legacy file in place and retries when the migration write fails', () => {
    const dir = mkdtempSync(join(process.env['DSH_HOME']!, 'display-retry-'))
    const file = join(dir, 'settings.json')
    const old = JSON.stringify({ ...defaultSettings(), enabled: true, authorized: true, display: { actions: false, countdown: true } })
    writeFileSync(file, old)
    const warn = vi.fn()
    const writer = vi.spyOn(storage, 'writeJson').mockImplementationOnce(() => { throw new Error('模拟写盘失败') })
    try {
      const store = SettingsStore.at(dir, warn)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('模拟写盘失败'))
      expect(readFileSync(file, 'utf8')).toBe(old)
      expect(readdirSync(dir)).toEqual(['settings.json'])
      expect(store.value.authorized).toBe(false)
      expect(() => store.save(defaultSettings())).toThrow('联动设置尚未就绪')
      expect(store.retryRead()).toBe(true)
      expect(store.value).toMatchObject({ authorized: true, display: { actions: true, countdown: true } })
      expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ migrationVersion: 1, display: { actions: true, countdown: true } })
    } finally {
      writer.mockRestore()
    }
  })

  it('mounts with QQbot, preserves settings, disables independently and disposes with its parent', async () => {
    const dir = join(process.env['DSH_HOME']!, 'toy-buttplug')
    mkdirSync(dir, { recursive: true })
    const { enabled: _, ...oldSettings } = { ...defaultSettings(), authorized: true, behavior: '用户现有规则', hotkey: 'Ctrl+KeyM' }
    writeFileSync(join(dir, 'settings.json'), JSON.stringify(oldSettings))
    const { root, routes, fiber, call, prompt } = await mount()
    expect((await call()).view.settings).toMatchObject({ enabled: true, authorized: true, behavior: '用户现有规则' })
    expect(JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'))).toMatchObject({ ...oldSettings, enabled: true, migrationVersion: 1 })
    expect(prompt().some(p => p.name === 'qqbot:ext:toy')).toBe(false)
    await call({ action: 'session.attach', claim: 'test-claim', expectedRevision: (await call()).view.revision, expectedControlEpoch: (await call()).view.controlEpoch, session: 's1', status: 'ready' })
    expect(prompt().find(p => p.name === 'qqbot:ext:toy')?.text).toContain('用户现有规则')
    expect(renderRuntime(root.qqbot.store, { id: 's1' })).toContain('device:')
    const roleContent = root.qqbot.content
    await call({ action: 'module.enable', enabled: false })
    expect(root.qqbot.content).toBe(roleContent)
    expect(root.qqbot.store.snapshot().extensions).toEqual([])
    expect(renderRuntime(root.qqbot.store, { id: 's1' })).not.toContain('device:')
    expect((await call({ action: 'session.attach', claim: 'test-claim', expectedRevision: (await call()).view.revision, expectedControlEpoch: (await call()).view.controlEpoch, session: 's1', status: 'ready' })).status).toBe(409)
    await call({ action: 'settings.save', settings: { ...oldSettings, enabled: true } })
    expect((await call()).view.settings.enabled).toBe(false)
    await call({ action: 'module.enable', enabled: true })
    expect((await call()).view.session?.attached).toBe(false)
    expect(prompt().some(p => p.name === 'qqbot:ext:toy')).toBe(false)
    await fiber.dispose()
    expect(routes.has(STATE_PATH)).toBe(false)
    expect(root.get('qqbot')).toBeUndefined()
  })

  it('blocks the built-in module when an enabled standalone package is present', async () => {
    const { root, call, prompt, entry } = await mount(true)
    await call({ action: 'module.enable', enabled: true })
    expect((await call()).view.conflict).toContain('旧的独立联动插件')
    expect(root.qqbot.store.snapshot().extensions).toEqual([])
    expect((await call({ action: 'session.attach', claim: 'test-claim', expectedRevision: (await call()).view.revision, expectedControlEpoch: (await call()).view.controlEpoch, session: 's1', status: 'ready' })).status).toBe(409)
    expect(prompt().some(p => p.name === 'qqbot:ext:toy')).toBe(false)
    // 由用户在插件管理停用旧包；内置模块只读，不自行改配置。
    entry.disabled = true
    expect((await call()).view.conflict).toBeUndefined()
    expect(root.qqbot.store.snapshot().extensions.map(p => p.name)).toEqual(['toy'])
  })
})
