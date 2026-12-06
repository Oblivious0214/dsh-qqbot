import { existsSync, readdirSync, rmdirSync, unlinkSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { QqbotService } from '../src/index.ts'
import { Maintenance } from '../src/maintenance.ts'
import * as maintenanceModule from '../src/maintenance.ts'
import { MAINTENANCE_PATH } from '../src/maintenance-types.ts'
import { LIBRARY_PATH } from '../src/library-types.ts'
import { dshHome, readJson, writeJson } from '../src/storage.ts'
import * as library from '../src/library.ts'
import * as voice from '../src/voice.ts'
import * as toy from '../src/toy/index.ts'
import { STATE_PATH } from '../src/toy/api-types.ts'
import { VOICE_PATH } from '../src/voice-types.ts'
import { MaintenanceClient } from '../src/client/maintenance.ts'

type Route = { path: string; fetch(request: Request): Promise<Response> }
const roots: Context[] = []
afterEach(async () => { for (const root of roots.splice(0)) await root.fiber.dispose(); vi.unstubAllGlobals(); vi.useRealTimers() })
async function fixture() {
  const root = new Context(); roots.push(root)
  const routes = new Map<string, Route>()
  const records = new Map<string, unknown>([['other/key', { kind: 'api-key', key: 'preserve' }], ['dsh-qqbot/tts-e-orphan', { kind: 'api-key', key: 'secret' }]])
  root.provide('connection', { fetch: { register: (route: Route) => { routes.set(route.path, route); return () => routes.delete(route.path) } } })
  root.provide('credentials', {
    listRecords: async () => [...records.keys()].map(key => ({ key, kind: 'api-key' })),
    readRecord: async (key: string) => records.get(key),
    modifyRecord: async (key: string, update: (value: unknown) => Promise<unknown>) => { records.set(key, await update(records.get(key))) },
    deleteRecord: async (key: string) => { records.delete(key) },
  })
  await root.plugin(QqbotService)
  await root.plugin(library)
  await root.plugin(voice)
  await root.plugin(toy)
  await root.plugin(maintenanceModule)
  const service = root.qqbot
  const call = (path: string, action?: unknown, epoch?: string) => routes.get(path)!.fetch(new Request(`http://localhost${path}`,
    action === undefined ? {} : { method: 'POST', headers: { 'x-qqbot-data-epoch': epoch ?? service.maintenance.view().dataEpoch }, body: JSON.stringify(action) }))
  const grant = async () => {
    const { controlEpoch, settingsRevision, settings } = await (await call(STATE_PATH)).json()
    const result = await call(STATE_PATH, { action: 'authorization.grant', expectedControlEpoch: controlEpoch,
      expectedSettingsRevision: settingsRevision, settings: { motion: settings.motion, hotkey: settings.hotkey } })
    expect(result.status, await result.text()).toBe(200)
  }
  return { root, records, routes, service, call, grant }
}

describe('QQ Bot 数据维护', () => {
  it('缓存清理保留全部配置、语音凭据和设备授权，清空临时提示词副本', async () => {
    const { service, records, call, grant } = await fixture()
    const role = service.content.roles.save({ name: '保留角色', description: '', persona: '保留正文' }, true)
    service.content.bindings.setDefaultRole(role.id)
    const agent = {}; service.lastPrompt.set(agent, '旧前缀')
    await grant()
    const before = readFileSync(join(dshHome(), 'toy-buttplug/settings.json'))
    const revision = service.maintenance.view()
    const response = await call(MAINTENANCE_PATH, { action: 'cache' })
    expect(response.status, await response.text()).toBe(200)
    expect(service.content.roles.get(role.id)?.persona).toBe('保留正文')
    expect(service.lastPrompt.get(agent)).toBeUndefined()
    expect(service.maintenance.view().cacheEpoch).not.toBe(revision.cacheEpoch)
    expect(service.maintenance.view().dataEpoch).toBe(revision.dataEpoch)
    expect(readFileSync(join(dshHome(), 'toy-buttplug/settings.json'))).toEqual(before)
    expect(records.has('dsh-qqbot/tts-e-orphan')).toBe(true)
  })

  it('全部清理删除自有资料和孤立凭据，当前服务立即恢复初始状态，保留宿主文件', async () => {
    const { service, records, call, grant } = await fixture()
    const imageKeys=['image-generation','image-novelai','image-text'].map(name=>'dsh-qqbot/tts-'+name)
    for(const key of imageKeys) records.set(key,{kind:'api-key',key:'mock'})
    const role = service.content.roles.save({ name: '删除角色', description: '', persona: '删除正文' }, true)
    service.content.bindings.set('old-session', role.id)
    service.content.memories.save(role.id, '## 关系\n旧关系')
    service.ui.saveSettings({ ...service.ui.settings, fontSize: 20 })
    const uiFile = join(dshHome(), 'qqbot/ui.json')
    const host = join(dshHome(), 'sessions/native-chat.json')
    mkdirSync(join(dshHome(), 'sessions'), { recursive: true }); writeFileSync(host, '原生聊天')
    await call(VOICE_PATH, { action: 'engine.save', create: true, engine: { name: '旧连接', kind: 'openai', config: { baseUrl: 'http://127.0.0.1:1234/v1', model: 'tts' } } })
    await grant()
    const epoch = (await (await call(STATE_PATH)).json()).controlEpoch
    const response = await call(MAINTENANCE_PATH, { action: 'all' })
    expect(response.status, await response.text()).toBe(200)
    expect(service.content.roles.get(role.id)).toBeUndefined()
    expect(service.content.roles.list().map(role => role.name)).toEqual(['大肥鱼'])
    expect(service.content.bindings.get('old-session')).toBeUndefined()
    expect(service.content.memories.text(role.id)).toBe('')
    expect(service.voice.engines).toEqual([])
    expect(existsSync(uiFile)).toBe(false)
    expect(records.has('dsh-qqbot/tts-e-orphan')).toBe(false)
    expect(imageKeys.filter(key=>records.has(key))).toEqual([])
    expect(records.get('other/key')).toEqual({ kind: 'api-key', key: 'preserve' })
    expect(readFileSync(host, 'utf8')).toBe('原生聊天')
    const state = await (await call(STATE_PATH)).json()
    expect(state.settings.authorized).toBe(false)
    expect(state.controlEpoch).not.toBe(epoch)
    expect(new Maintenance(dshHome(), () => {}).view().dataEpoch).toBe(service.maintenance.view().dataEpoch)
  })

  it.each(['current'])('%s: 正在生成原生回复时拒绝全部清理，缓存仍可清理', async host => {
    const { root, call } = await fixture()
    root.provide('agents', { list: () => [{ status: 'running', session: {}, ctx: root }] })
    root.provide('agentPresets', host === 'current' ? { presetForSession: () => 'qqbot' }
      : { composedPreset: (ctx: Context) => { expect(ctx).toBe(root); return 'qqbot' } })
    const response = await call(MAINTENANCE_PATH, { action: 'all' })
    expect(response.status).toBe(409)
    expect(await response.text()).toContain('请先停止回复')
    expect((await call(MAINTENANCE_PATH, { action: 'cache' })).status).toBe(200)
  })

  it('保存和清理互斥，清理过程中拒绝新的保存与重复清理', async () => {
    const maintenance = new Maintenance(dshHome(), () => {})
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    const write = maintenance.route(async () => { await pending; return new Response() })(new Request('http://localhost', { method: 'POST', headers: { 'x-qqbot-data-epoch': maintenance.view().dataEpoch } }))
    await expect(maintenance.clear('all')).rejects.toThrow('正在处理')
    release(); await write
    let finish!: () => void
    maintenance.register({ credentials: () => new Promise<void>(resolve => { finish = resolve }) })
    const clear = maintenance.clear('all')
    const blocked = await maintenance.route(async () => new Response())(new Request('http://localhost', { method: 'POST' }))
    expect(blocked.status).toBe(409)
    await expect(maintenance.clear('cache')).rejects.toThrow('正在处理')
    finish(); await clear
  })

  it('凭据清理失败时保留磁盘资料并返回失败', async () => {
    const { service, call } = await fixture()
    const role = service.content.roles.save({ name: '失败时保留', description: '', persona: '正文' }, true)
    const before = (await (await call(STATE_PATH)).json()).actionLibrary
    const imported = { id: 'motion-30', name: '清理失败保留轨迹', description: '保留', source: 'custom', kind: 'segment', playback: 'once',
      points: [{ at: 0, pos: 0 }, { at: 100, pos: 50 }] }
    await call(STATE_PATH, { action: 'library.save', library: { ...before, library: { ...before.library, clips: [...before.library.clips, imported] } } })
    const libraryFile = join(dshHome(), 'toy-buttplug/motion-library.json')
    const libraryBefore = readFileSync(libraryFile, 'utf8')
    service.maintenance.register({ credentials: async () => { throw new Error('测试凭据不可写') } })
    const response = await call(MAINTENANCE_PATH, { action: 'all' })
    expect(response.status).toBe(409)
    expect(service.content.roles.get(role.id)?.name).toBe('失败时保留')
    expect(readFileSync(libraryFile, 'utf8')).toBe(libraryBefore)
    expect((await (await call(STATE_PATH)).json()).actionLibrary.library.clips.at(-1)).toEqual(imported)
    expect(service.maintenance.active).toBe(false)
  })

  it('拒绝清理被替换为目录联接的数据根目录', async () => {
    const home = join(dshHome(), 'link-case'), external = join(dshHome(), 'outside')
    mkdirSync(home, { recursive: true }); mkdirSync(external, { recursive: true })
    writeFileSync(join(external, 'keep.txt'), '保留')
    symlinkSync(external, join(home, 'qqbot'), 'junction')
    await expect(new Maintenance(home, () => {}).clear('all')).rejects.toThrow('联接')
    expect(readFileSync(join(external, 'keep.txt'), 'utf8')).toBe('保留')
  })
})

describe('浏览器清理同步', () => {
  it('缓存清理不删本地偏好，全部清理跨页面删除自有键，保留其他存储', async () => {
    vi.useFakeTimers()
    const data = new Map([['dsh-toy-buttplug:connection', '旧地址'], ['other', '保留']])
    vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value), removeItem: (key: string) => data.delete(key) })
    let view = { cacheEpoch: 'initial', dataEpoch: '' }
    vi.stubGlobal('fetch', vi.fn(async (_url, init: RequestInit) => {
      if (init.method === 'POST') { const { action } = JSON.parse(init.body as string); view = { cacheEpoch: action, dataEpoch: action === 'all' ? 'reset-one' : '' } }
      return Response.json(view)
    }))
    const first = new MaintenanceClient(), second = new MaintenanceClient()
    const a = vi.fn(), b = vi.fn(); first.register(a); second.register(b)
    const stopA = first.start(), stopB = second.start()
    try {
      await vi.advanceTimersByTimeAsync(0)
      await first.clear('cache')
      expect(a).toHaveBeenCalledWith(false)
      expect(data.get('dsh-toy-buttplug:connection')).toBe('旧地址')
      await first.clear('all')
      await vi.advanceTimersByTimeAsync(2100)
      expect(a).toHaveBeenCalledWith(true); expect(b).toHaveBeenCalledWith(true)
      expect(data.has('dsh-toy-buttplug:connection')).toBe(false)
      expect(data.get('other')).toBe('保留')
      expect(first.getDataVersion()).toBe(1); expect(second.getDataVersion()).toBe(1)
    } finally { stopA(); stopB() }
  })
  it('清理标记受阻时保留角色目录，恢复后可重试同一保存', async () => {
    const isolated = join(dshHome(), 'marker-case')
    vi.stubEnv('DSH_HOME', isolated)
    const testMarker = join(isolated, 'qqbot', 'cleanup-state.json')
    mkdirSync(testMarker, { recursive: true })
    const { service, call } = await fixture()
    const before = service.content.roles.contents()
    const action = { action: 'role.save', create: true, role: { name: '重试', description: '', persona: '正文' } }
    const denied = await call(LIBRARY_PATH, action, '')
    expect(denied.status).toBe(409)
    expect((await denied.json()).message).toContain(testMarker)
    expect(service.content.roles.contents()).toEqual(before)
    rmdirSync(testMarker)
    expect((await call(LIBRARY_PATH, action, '')).status).toBe(200)
  })

  it('隔离清理标记后，旧代次不能保存；重启仍恢复未完成的新代次', async () => {
    const home = join(dshHome(), 'marker-recovery')
    const marker = join(home, 'qqbot', 'cleanup-state.json')
    mkdirSync(join(home, 'qqbot'), { recursive: true })
    writeFileSync(marker, '{broken')
    const open = () => new Maintenance(home, () => {})
    const saved = vi.fn(async () => new Response())
    const post = (service: Maintenance, epoch?: string) => service.route(saved)(new Request('http://localhost',
      { method: 'POST', headers: epoch === undefined ? {} : { 'x-qqbot-data-epoch': epoch } }))
    const interrupted = new Maintenance(home, () => {
      if (!existsSync(marker)) mkdirSync(marker)
    })
    const failed = await post(interrupted, '')
    expect(failed.status).toBe(409)
    expect((await failed.json()).message).toContain(marker)
    rmdirSync(marker)
    expect((await post(open(), '')).status).toBe(409)
    expect(readFileSync(marker + '.corrupt', 'utf8')).toBe('{broken')
    const first = open().view().dataEpoch
    expect(first).toBeTruthy()
    // Simulate process loss after unlink and before the replacement rename.
    unlinkSync(marker)
    expect((await post(open(), first)).status).toBe(409)
    expect((await post(open())).status).toBe(409)
    expect(saved).not.toHaveBeenCalled()
    expect((await post(open(), open().view().dataEpoch)).status).toBe(200)
  })

  it('连续隔离保留原字节，读错后拦截陈旧写入', () => {
    const file = join(dshHome(), 'qqbot', 'storage-test.json')
    const warn = vi.fn()
    expect(readJson(file, warn)).toBeUndefined()
    for (const value of ['{old', '{new']) {
      writeFileSync(file, value)
      expect(readJson(file, warn)).toBeUndefined()
    }
    const names = readdirSync(join(dshHome(), 'qqbot')).filter(name => name.startsWith('storage-test.json.corrupt')).sort()
    expect(names.map(name => readFileSync(join(dshHome(), 'qqbot', name), 'utf8'))).toEqual(['{old', '{new'])
    mkdirSync(file)
    expect(() => readJson(file, warn)).toThrow('read')
    rmdirSync(file)
    writeFileSync(file, '{"disk":true}')
    expect(() => writeJson(file, {})).toThrow('read')
    expect(readJson(file, warn)).toEqual({ disk: true })
    writeJson(file, { ok: true })
    expect(readJson(file, warn)).toEqual({ ok: true })
  })

})
