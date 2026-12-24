import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionBindings } from '../src/bindings.ts'
import { QqbotData } from '../src/content.ts'
import { CONFIG_MAX_BYTES, CONFIG_PATH, type ConfigOptions } from '../src/config-types.ts'
import { importConfiguration, previewConfiguration } from '../src/config-import.ts'
import { parseConfigurationPackage, serializeConfigurationPackage } from '../src/config-package.ts'
import { defaults, loadSettings, promptsFor } from '../src/image-generation/settings.ts'
import { applyLibraryAction, libraryView } from '../src/library.ts'
import { openMemories, sealMemories } from '../src/memory-transfer.ts'
import { JailbreakStore } from '../src/presets.ts'
import { RoleLibrary } from '../src/roles.ts'
import * as host from '../src/index.ts'

const dirs: string[] = []
const options: ConfigOptions = { presets: true, roles: true, conflict: 'skip' }
const config = {
  format: 'dsh-qqbot-config', version: 1,
  presets: [{ name: '测试预设', head: '开头', mid: '中间', tail: '结尾' }],
  roles: [{ name: '测试角色', persona: '角色设定。', preset: '测试预设', proactivity: 'follow',
    proactivityTexts: { follow: '自定义说明。', high: '' }, motionActions: ['slide'], motionRanges: ['full'] }],
}
function data() {
  const dir = mkdtempSync(join(tmpdir(), 'qqbot-config-'))
  dirs.push(dir)
  const warn = () => {}
  return { dir, data: new QqbotData(new RoleLibrary(join(dir, 'roles'), warn), SessionBindings.at(dir, warn), JailbreakStore.at(dir, warn), warn) }
}
function apply(d: QqbotData, value: unknown = config, settings: ConfigOptions = options) {
  return importConfiguration(d, value, settings, previewConfiguration(d, value, settings).revision)
}
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) {
    if (dirname(resolve(dir)) !== resolve(tmpdir()) || !basename(dir).startsWith('qqbot-config-')) throw new Error('测试目录不符合预期')
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('portable configuration', () => {
  it('transfers encrypted role memories separately, excluding unrelated fields and session data', async () => {
    const { data: d } = data()
    apply(d)
    const id = d.roles.list()[0]!.id
    const memory = d.memories.save(id, '## 称呼与身份\n- 小禾\n## 约定与待办\n- 周日看展')
    const view = libraryView(d)
    const password = 'temporary-test-password'
    const file = await sealMemories(view.roles.map(r => ({ ...r, memory: r.memory! })), password)
    expect(JSON.stringify(file)).not.toMatch(/小禾|测试角色|temporary-test-password/)
    expect(await openMemories(file, password)).toEqual([{ name: '测试角色', memory }])
    expect(JSON.stringify(serializeConfigurationPackage(view))).not.toContain('小禾')
    await expect(openMemories(file, password + 'x')).rejects.toThrow()
    await expect(openMemories({ ...file, ciphertext: 'AAAA' + file.ciphertext.slice(4) }, password)).rejects.toThrow()
  })

  it('previews without writing, imports generated keys and resolves references by name', () => {
    const { dir, data: d } = data()
    const preview = previewConfiguration(d, config, options)
    expect(preview.entries.map(e => [e.kind, e.target, e.status])).toEqual([['preset', '测试预设', 'add'], ['role', '测试角色', 'add']])
    expect(readdirSync(dir)).toEqual([])
    expect(importConfiguration(d, config, options, preview.revision)).toEqual({ presets: 1, roles: 1, skipped: 0 })
    const role = d.roles.list()[0]!
    expect(role.id).toMatch(/^r-[0-9a-f]{8}$/)
    expect(role).toMatchObject({ proactivity: 'follow', proactivityTexts: { follow: '自定义说明。', high: '' }, motionActions: ['slide'] })
    expect(d.presets.list().find(p => p.name === '测试预设')).toMatchObject({ head: '开头', mid: '中间', tail: '结尾' })
    expect(d.presets.current().id).toBe('default')
    expect(d.presets.currentId).toBe('default')
    expect(d.bindings.defaultRole).toBeUndefined()
    expect(existsSync(join(dir, 'sessions.json'))).toBe(false)
    const reloaded = JailbreakStore.at(dir, () => {})
    expect(reloaded.current()).toEqual(d.presets.current())
  })

  it('skips repeats and preserves existing edited content, defaults, bindings and bytes', () => {
    const { dir, data: d } = data()
    apply(d)
    const role = d.roles.list()[0]!
    d.roles.save({ ...role, persona: '用户改过。' }, false)
    d.bindings.set('existing-session', role.id)
    const before = readFileSync(join(dir, 'presets.json'))
    const sessions = readFileSync(join(dir, 'sessions.json'))
    const backups = readdirSync(join(dir, 'role-transactions'))
    expect(apply(d)).toEqual({ presets: 0, roles: 0, skipped: 2 })
    expect(d.roles.list()).toHaveLength(1)
    expect(d.roles.list()[0]?.persona).toBe('用户改过。')
    expect(readFileSync(join(dir, 'presets.json'))).toEqual(before)
    expect(readFileSync(join(dir, 'sessions.json'))).toEqual(sessions)
    expect(readdirSync(join(dir, 'role-transactions'))).toEqual(backups)
  })

  it('copies conflicts and binds the copied role to the copied preset', () => {
    const { data: d } = data()
    apply(d)
    apply(d, config, { ...options, conflict: 'copy' })
    const role = d.roles.list().find(r => r.name === '测试角色（导入）')!
    expect(d.presets.list().some(p => p.name === '测试预设（导入）')).toBe(true)
    expect(d.presets.currentId).toBe('default')
    apply(d, config, { ...options, conflict: 'copy' })
    expect(d.roles.list().map(r => r.name)).toContain('测试角色（导入 2）')
  })

  it('does not overwrite a collision with an incoming name while generating copy names', () => {
    const { data: d } = data()
    apply(d)
    const incoming = { ...config, presets: [...config.presets, { name: '测试预设（导入）', head: '独立预设' }], roles: [] }
    apply(d, incoming, { ...options, conflict: 'copy' })
    expect(new Set(d.presets.list().map(p => p.name)).size).toBe(d.presets.list().length)
    expect(d.presets.list().some(p => p.head === '独立预设')).toBe(true)
  })

  it('supports categories independently and ignores old role preset dependencies', () => {
    const { data: d } = data()
    expect(apply(d, config, { ...options, presets: false })).toMatchObject({ presets: 0, roles: 1 })
    expect(d.presets.currentId).toBe('default')
    expect(apply(d, config, { ...options, roles: false })).toMatchObject({ presets: 1, roles: 0 })
    expect(apply(d, config, { ...options, presets: false })).toMatchObject({ presets: 0, roles: 0 })
    expect(d.presets.currentId).toBe('default')
    expect(apply(d, config, { ...options, roles: false, presets: false })).toEqual({ presets: 0, roles: 0, skipped: 0 })
  })

  it('fixes an unspecified role preset to the current QQ default and normalizes Windows newlines', () => {
    const { data: d } = data()
    apply(d, { format: config.format, version: 1, roles: [{ name: '独立角色', persona: '第一行\r\n第二行' }] })
    const role = d.roles.list()[0]!
    expect(role.persona).toBe('第一行\n第二行')
    expect(d.presets.snapshot()).not.toHaveProperty('roles')
  })

  it('rejects malformed, unsupported and oversized packages with no writes', () => {
    for (const value of [
      null, { ...config, version: 3 },
      { ...config, settings: { authorized: true } },
      { ...config, presets: [{ ...config.presets[0], id: '../../escape' }] },
      { ...config, roles: [config.roles[0], config.roles[0]] },
      { ...config, roles: [{ name: '太大', persona: '字'.repeat(750_000) }] },
    ]) {
      const { dir, data: d } = data()
      expect(() => previewConfiguration(d, value, options)).toThrow()
      expect(readdirSync(dir)).toEqual([])
      expect(d.roles.list()).toEqual([])
      expect(d.presets.list()).toHaveLength(1)
    }
  })

  it('rejects stale previews and changed options before making a backup', () => {
    const { dir, data: d } = data()
    const preview = previewConfiguration(d, config, options)
    expect(() => importConfiguration(d, config, { ...options, conflict: 'copy' }, preview.revision)).toThrow('重新预览')
    d.presets.save({ name: '另一个预设', head: '', mid: '', tail: '' }, true)
    expect(() => importConfiguration(d, config, options, preview.revision)).toThrow('重新预览')
    expect(existsSync(join(dir, 'role-transactions'))).toBe(false)
  })

  it('backs up the exact original preset file and records additions', () => {
    const { dir, data: d } = data()
    d.presets.save({ name: '旧预设', head: '保留', mid: '', tail: '' }, true)
    const original = readFileSync(join(dir, 'presets.json'))
    apply(d)
    const backup = join(dir, 'role-transactions', readdirSync(join(dir, 'role-transactions'))[0]!)
    const manifest = JSON.parse(readFileSync(join(backup, 'manifest.json'), 'utf8'))
    const index = manifest.paths.findIndex((entry: { path: string }) => entry.path === 'presets.json')
    expect(readFileSync(join(backup, `original-${index}`))).toEqual(original)
    expect(manifest).toMatchObject({ state: 'committed', metadata: { roles: [d.roles.list()[0]!.id] } })
  })

  it('rolls back all new roles when the final preset commit fails; retry works', () => {
    const { dir, data: d } = data()
    d.roles.save({ name: '原角色', persona: '原正文', description: '' }, true)
    const before = d.roles.list()
    const failure = vi.spyOn(d.presets, 'appendImported').mockImplementationOnce(() => { throw new Error('模拟磁盘写入失败') })
    expect(() => apply(d)).toThrow('模拟磁盘写入失败')
    expect(d.roles.list()).toEqual(before)
    expect(readdirSync(join(dir, 'roles'))).toEqual([before[0]!.id])
    expect(existsSync(join(dir, 'presets.json'))).toBe(false)
    expect(d.presets.list()).toHaveLength(1)
    failure.mockRestore()
    expect(apply(d).roles).toBe(1)
  })

  it('stops before importing when the backup location cannot be created', () => {
    const { dir, data: d } = data()
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'role-transactions'), 'occupied')
    expect(() => apply(d)).toThrow()
    expect(existsSync(join(dir, 'roles'))).toBe(false)
    expect(d.presets.list()).toHaveLength(1)
  })
})

describe('portable image settings', () => {
  const flex = 'anima-flex-v1'
  const lora = { id: 'mf_xZzRKnPOle1tbgUL', name: '测试文件', version: '1', base: 'anima',
    selectable: true, compatible: true, enabled: true, strength: 0.8, triggers: 'silver hair' }
  const image = { prompts: { optimizer: '请描述光影和构图', appearanceRefine: '提取可见外观', toolDescription: '收到明确画图请求时调用',
    toolParamDescription: '概括画面', appearanceRequired: '请先填写外观' },
  settings: { ratio: '16:9', promptStyle: 'tags', hamubox: { model: flex, resolution: '1536p', queue: 'default',
    tuning: { [flex]: { steps: 24, cfg: 5, sampler: 'euler', scheduler: 'simple' } } } } }
  const pure = { format: config.format, version: 1, image }
  const styleLora = { ...lora, id: 'mf_0000000000000002', triggers: 'ink wash', strength: 0.5 }
  const recipe = { baseModel: 'miaomiao_3d_harem', roleLora: lora, styleLoras: [styleLora], styleTags: 'soft light' }
  const roleImage = { appearance: '银色长发', hamubox: { recipes: { [flex]: recipe,
    'illustrious-flex-v1': { styleTags: 'dusk' } } } }
  const overwrite = { ...options, conflict: 'overwrite' } as const

  it('accepts image-only v1, rejects forbidden keys and applies selected global fields without changing local connection or enablement', () => {
    const { dir, data: d } = data()
    const file = join(dir, 'image-connection.json')
    const stored = defaults()
    Object.assign(stored, { enabled: true, proxy: 'http://127.0.0.1:1080', legacyPrivate: 'localhost-only', mode: 'simple' })
    stored['openai-images'].baseUrl = 'https://example.com/v1'
    stored.prompts.optimizer = '旧模板'
    const obsolete = { baseModel: 'anima_base', modelFile: {}, styleLora, styleTags: 'old global' }
    writeFileSync(file, JSON.stringify({ ...stored, hamubox: { ...stored.hamubox, tuning: { [flex]: obsolete } } }))
    const legacy = { ...pure, image: { settings: { hamubox: { tuning: { [flex]: { ...obsolete, cfg: 5 } } } } } }
    expect(parseConfigurationPackage(legacy).image?.settings?.hamubox?.tuning).toEqual({ [flex]: { cfg: 5 } })
    expect(parseConfigurationPackage(pure)).toMatchObject({ image, presets: [], roles: [] })
    const legacyRole = { name: '旧角色', persona: '灰发', image: { hamubox: { recipes: {
      [flex]: { roleLora: lora, styleLora },
    } } } }
    expect(parseConfigurationPackage({ ...pure, roles: [legacyRole] }).roles?.[0]?.image?.hamubox?.recipes[flex])
      .toEqual({ roleLora: lora, styleLoras: [styleLora] })
    for (const settings of [{ enabled: false }, { proxy: 'direct' }, { hamubox: { key: 'secret' } }, { hamubox: { tuning: { [flex]: { steps: 81 } } } }]) {
      expect(() => parseConfigurationPackage({ ...pure, image: { settings } })).toThrow()
    }
    expect(() => parseConfigurationPackage({ ...pure, image: { prompts: { toolParamDescription: 'x'.repeat(501) } } })).toThrow()
    expect(previewConfiguration(d, pure, options).image?.prompts).toHaveLength(5)
    expect(apply(d, pure, { ...options, image: false }).image).toBeUndefined()
    expect(loadSettings(file, vi.fn()).prompts.optimizer).toBe('旧模板')
    expect(apply(d, pure).image).toBe(true)
    const next = loadSettings(file, vi.fn())
    expect(next).toMatchObject({ ratio: '16:9', hamubox: { queue: 'default', resolution: '1536p' },
      enabled: true, proxy: stored.proxy, 'openai-images': { baseUrl: stored['openai-images'].baseUrl } })
    expect(promptsFor(next)).toEqual({ ...image.prompts, optimizerExtra: '' })
    const saved = JSON.parse(readFileSync(file, 'utf8'))
    expect(saved.legacyPrivate).toBe('localhost-only')
    expect(saved).not.toHaveProperty('mode')
    const output = serializeConfigurationPackage(libraryView(d), 'all', next)
    expect(output.image?.settings?.hamubox).toEqual(image.settings.hamubox)
    expect(output.image).toMatchObject(image)
    expect(JSON.stringify(output)).not.toMatch(/example\.com|1080|legacyPrivate|"queue":"priority"/)
    expect(output.image?.settings).not.toHaveProperty('enabled')
  })

  it('round-trips the optional optimizer prefix, including explicit clearing, and accepts legacy packages', () => {
    const { dir, data: d } = data()
    const file = join(dir, 'image-connection.json')
    const load = () => loadSettings(file, vi.fn())
    const exported = () => serializeConfigurationPackage(libraryView(d), 'all', load())
    const withExtra = (optimizerExtra: unknown) => ({ ...pure, image: { prompts: { optimizerExtra } } })

    expect(apply(d, pure).image).toBe(true)
    expect(exported().image?.prompts).toMatchObject({ optimizerExtra: '', optimizer: image.prompts.optimizer })
    const extra = 'x'.repeat(4000)
    expect(apply(d, withExtra(extra)).image).toBe(true)
    expect(exported().image?.prompts?.optimizerExtra).toBe(extra)
    expect(apply(d, pure).image).toBe(true)
    expect(exported().image?.prompts?.optimizerExtra).toBe(extra)

    for (const invalid of [extra + 'x', 12, null]) {
      expect(() => parseConfigurationPackage(withExtra(invalid))).toThrow('提示词为空或过长')
    }
    const clear = withExtra('')
    expect(previewConfiguration(d, clear, options).image?.prompts).toEqual(['optimizerExtra'])
    expect(apply(d, clear).image).toBe(true)
    expect(load().prompts.optimizerExtra).toBe('')
    expect(exported().image?.prompts).toMatchObject({ optimizerExtra: '', optimizer: image.prompts.optimizer })
  })

  it('binds imported image data to new IDs, overwrites by existing ID, rolls back all writes and clears image data on removal', () => {
    const { dir, data: d } = data()
    const file = join(dir, 'image-connection.json')
    apply(d, { ...config, roles: config.roles.map(role => ({ ...role, image: roleImage })) })
    const [role] = d.roles.list()
    const id = role!.id
    d.bindings.set('bound', id)
    const initial = loadSettings(file, vi.fn())
    expect(initial.appearances[id]).toBe(roleImage.appearance)
    expect(initial.hamubox.roleRecipes?.[id]).toEqual(roleImage.hamubox.recipes)
    expect(serializeConfigurationPackage(libraryView(d), 'roles', initial).roles[0]?.image).toEqual(roleImage)
    const updatedRecipe = { baseModel: 'anima_base', roleLora: lora, styleTags: 'night' }
    const update = { ...pure, presets: [{ name: '新预设', head: '描述场景' }], roles: [
      { name: role!.name, persona: '更新的角色', image: { appearance: '黑发', hamubox: { recipes: { [flex]: updatedRecipe } } } },
      { name: '新增角色', persona: '新的角色', image: roleImage },
    ] }
    const paths = [file, d.roles.fileFor(id)!, join(dir, 'presets.json')]
    const before = paths.map(path => readFileSync(path))
    const preview = previewConfiguration(d, update, overwrite)
    expect(preview.entries.map(entry => entry.status)).toEqual(['add', 'update', 'add'])
    expect(() => importConfiguration(d, update, overwrite, preview.revision, stage => {
      if (stage === 'presets') throw new Error('模拟提交中断')
    })).toThrow('模拟提交中断')
    paths.forEach((path, i) => expect(readFileSync(path)).toEqual(before[i]))
    expect(d.roles.list()).toHaveLength(1)
    expect(apply(d, update, overwrite)).toMatchObject({ roles: 1, presets: 1, updated: 1, image: true })
    expect(d.roleIdFor({ id: 'bound' })).toBe(id)
    expect(d.roles.get(id)?.persona).toBe('更新的角色')
    expect(loadSettings(file, vi.fn()).appearances[id]).toBe('黑发')
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), mode: 'simple' }))
    applyLibraryAction(d, { action: 'role.remove', id: d.roles.find('新增角色')!.id })
    expect(JSON.parse(readFileSync(file, 'utf8'))).not.toHaveProperty('mode')
    const remaining = loadSettings(file, vi.fn())
    expect(remaining.appearances).toEqual({ [id]: '黑发' })
    expect(remaining.hamubox.roleRecipes).toEqual({ [id]: { ...roleImage.hamubox.recipes, [flex]: { ...updatedRecipe, styleLoras: [styleLora] } } })
    const clearStyle = { ...update, presets: [], roles: [{ name: role!.name, persona: '更新的角色', image: { hamubox: { recipes: { [flex]: { ...updatedRecipe, styleLoras: [] } } } } }] }
    expect(apply(d, clearStyle, overwrite).updated).toBe(1)
    expect(loadSettings(file, vi.fn()).hamubox.roleRecipes?.[id]?.[flex]?.styleLoras).toEqual([])
    const empty = { ...update, presets: [], roles: [{ name: role!.name, persona: '更新的角色', image: { hamubox: { recipes: {} } } }] }
    expect(apply(d, empty, overwrite).updated).toBe(1)
    expect(loadSettings(file, vi.fn())).toMatchObject({ appearances: { [id]: '黑发' }, hamubox: { roleRecipes: {} } })
  })
})

describe('configuration route lifecycle', () => {
  it('previews, imports, validates requests and disposes with the plugin', async () => {
    type Route = { path: string; fetch: (request: Request) => Promise<Response> }
    const routes = new Map<string, Route>()
    const root = new Context()
    root.provide('connection', { fetch: { register: (route: Route) => { routes.set(route.path, route); return () => { routes.delete(route.path) } } } })
    root.provide('agents', { get: () => undefined })
    root.provide('agentPresets', { presetForSession: () => null })
    const fiber = await root.plugin(host)
    const call = (body: unknown) => routes.get(CONFIG_PATH)!.fetch(new Request(`http://localhost${CONFIG_PATH}`, {
      method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body),
    }))
    try {
      expect((await call('{')).status).toBe(400)
      expect((await call({ action: 'invalid' })).status).toBe(400)
      expect((await call({ action: 'preview', config: {}, options })).status).toBe(400)
      const large = { format: config.format, version: 1, presets: Array.from({ length: 40 }, (_, n) => ({ name: `大包 ${n}`, head: '字'.repeat(20000) })) }
      expect(Buffer.byteLength(JSON.stringify(large))).toBeGreaterThan(2 * 1024 * 1024)
      expect((await call({ action: 'preview', config: large, options })).status).toBe(200)
      expect((await call({ action: 'preview', config: { ...large, padding: 'x'.repeat(CONFIG_MAX_BYTES) }, options })).status).toBe(413)
      const response = await call({ action: 'preview', config, options })
      expect(response.status).toBe(200)
      const { preview } = await response.json() as { preview: { revision: string } }
      const imported = await call({ action: 'import', config, options, revision: preview.revision })
      expect(await imported.json()).toMatchObject({ imported: { presets: 1, roles: 1 }, library: { roles: [{ name: '测试角色' }] } })
      expect((await call({ action: 'import', config, options, revision: preview.revision })).status).toBe(409)
      expect((await call('x'.repeat(CONFIG_MAX_BYTES + 4097))).status).toBe(413)
    } finally { await fiber.dispose() }
    expect(routes.has(CONFIG_PATH)).toBe(false)
  })
})
