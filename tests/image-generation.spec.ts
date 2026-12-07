import { expect,it,describe,vi,afterEach } from 'vitest'
import { mkdirSync,mkdtempSync,rmSync,readFileSync,writeFileSync } from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import { captureImageInput,findImageTurn } from '../src/image-generation/context.ts'
import type {HistoryEvent} from '../src/role-dynamics/history.ts'
import {ImageJobs} from '../src/image-generation/jobs.ts'
import {defaults,loadSettings,promptsFor} from '../src/image-generation/settings.ts'
import { imageGuidePrompt } from '../src/image-guide.ts'
import { extractSearchQuery, pastedSearchQuery } from '../src/client/role-image-settings.tsx'
import { normalizeModelSearchQuery } from '../src/image-generation/types.ts'
import { effectivePromptStyle, optimizerTemplates } from '../src/image-generation/prompt-styles.ts'
import { APPEARANCE_REFINE_TEMPLATE, OPTIMIZER_TEMPLATE, optimizeWithHost } from '../src/image-generation/rewrite.ts'
import { apply as mountImageService } from '../src/image-generation/index.ts'
import { imageRuntimes } from '../src/image-generation/tool.ts'
import { FLEX_MODELS, IMAGE_PATH, IMAGE_SETTINGS_PATH, PROMPT_KEYS, type ImageJobView } from '../src/image-generation/types.ts'
import { applyLoras, hamuboxForJob } from '../src/image-generation/hamubox-lora.ts'
import { Maintenance } from '../src/maintenance.ts'
import { RoleLibrary } from '../src/roles.ts'
const dirs:string[]=[]
function temp(){const dir=mkdtempSync(join(tmpdir(),'qqbot-image-test-'));dirs.push(dir);return dir}
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true})})
const input={request:'画一只猫',sceneHint:'窗边的猫'}
const owner={session:'a',turn:3,startSeq:20,userMessageSeq:21,userMessageId:'user-3'}
describe('image context', () => {
  it('freezes bounded visible local dialogue and rejects a substituted or automatic turn', () => {
    const events: HistoryEvent[] = [
      { seq: 10, type: 'turn/start', data: { turn: 2 } },
      { seq: 11, type: 'user/message', surfaceOp: 'append', data: { id: 'old', source: { kind: 'user' }, content: '旧正文' } },
      { seq: 12, type: 'assistant/message', surfaceOp: 'append', data: { message: { content: [{ type: 'thinking', text: '内部推理' },
        { type: 'text', text: '[qq]{"version":1,"stages":[{"text":"可见回复","motion":{"stop":true}}]}[/qq][qq-replies]{"replies":["隐藏选项"]}[/qq-replies]' }] } } },
      { seq: 13, type: 'tool/result', surfaceOp: 'append', data: { content: '隐藏工具' } },
      { seq: 20, type: 'turn/start', data: { turn: 3 } },
      { seq: 21, type: 'user/message', surfaceOp: 'append', data: { id: 'user-3', source: { kind: 'user' }, content: input.request } },
    ]
    const visible = new Set([11, 12, 13, 21])
    const frozen = captureImageInput('a', { events, visible }, input.sceneHint)!
    expect(frozen.owner).toEqual(owner)
    expect(frozen.input).toEqual({ request: input.request, sceneHint: input.sceneHint, recentMessages: [
      { role: 'user', text: '旧正文' }, { role: 'assistant', text: '可见回复' }, { role: 'user', text: '画一只猫' },
    ] })
    expect(findImageTurn(events, owner)).toBe(true)
    const replacement = (seq: number, startSeq: number, endSeq: number, sourceEventSeqs: number[]): HistoryEvent => ({
      seq, type: 'user/message', surfaceOp: { op: 'replace', startSeq, endSeq }, sourceEventSeqs,
      data: { id: 'replacement-' + seq, source: { kind: 'user' }, content: '替换后的正文' },
    })
    const reordered = [...events, replacement(22, 11, 11, [11, 21])]
    expect(findImageTurn(reordered, owner)).toBe(true)
    expect(findImageTurn([...reordered, replacement(23, 22, 21, [22, 12, 13, 21])], owner)).toBe(false)
    events[5]!.data['id'] = 'replacement'
    expect(findImageTurn(events, owner)).toBe(false)
    events[5]!.data['source'] = { kind: 'qqbot-auto-reply' }
    expect(captureImageInput('a', { events, visible }, input.sceneHint)).toBeUndefined()
  })
})

it('preserves old settings and revisions independently of malformed fields',()=>{
  const file=join(temp(),'image-connection.json'),warn=vi.fn()
  const old={version:1,rewriteMode:'custom',text:{model:'old'},enabled:true,ratio:'2:3',proxy:'direct',generation:'old',appearances:{cat:'灰',bad:1},prompts:{optimizer:'mine'}}
  writeFileSync(file,JSON.stringify(old))
  const settings=loadSettings(file,warn)
  expect(settings).toMatchObject({...old,appearances:{cat:'灰'},backend:'hamubox'})
  expect(settings.appearances).not.toHaveProperty('bad')
  expect(promptsFor(settings).optimizerExtra).toBe('')
  expect(JSON.parse(readFileSync(file,'utf8')).text).toEqual(old.text)
  expect(loadSettings(file,warn)).toEqual(settings)
  expect(warn).toHaveBeenCalled()
})

function settingsFixture(setup?: (home: string) => void, attachments: object = {}) {
  const home = temp()
  vi.stubEnv('DSH_HOME', home)
  setup?.(home)
  const routes = new Map<string, (request: Request) => Promise<Response>>()
  const records = new Map<string, { kind: string; key: string }>()
  const maintenance = new Maintenance(home, vi.fn())
  const roles = new RoleLibrary(join(home, 'qqbot', 'roles'), vi.fn())
  const content = { roles, roleIdFor: ({ id }: { id: string }) => id, roleFor: ({ id }: { id: string }) => roles.get(id) }
  const observeSession = vi.fn()
  type Route = { model: string; provider: string }
  const agents: { id: string; model?: { current(): Route }; session: { preset: string; requestHeader(): { config: Route } | undefined } }[] = []
  const staleAgents = new Set<(typeof agents)[number]>()
  const stream = vi.fn()
  const currentSelection = vi.fn<() => Route | undefined>()
  const credentials = {
    readRecord: async (key: string) => records.get(key),
    modifyRecord: async (key: string, write: () => Promise<{ kind: string; key: string }>) => records.set(key, await write()),
    deleteRecord: async (key: string) => { records.delete(key) },
  }
  mountImageService({
    qqbot: { content, maintenance }, agents: { list: () => agents, get: (id: string) => agents.find(agent => agent.id === id && !staleAgents.has(agent)) },
    agentPresets: { presetForSession: ({ preset }: { preset: string }) => preset },
    llm: { stream, listProviders: () => [{ id: 'mock' }, { id: 'acp-codex' }] }, attachments,
    get: (key: string) => key === 'credentials' ? credentials : key === 'agentDefaultModel' ? { currentSelection }
      : key === 'sessionQuery' ? { observeSession } : undefined,
    effect: (run: () => unknown) => run(), on: vi.fn(), logger: { warn: vi.fn() },
    connection: { fetch: { register: ({ path, fetch }: { path: string; fetch: (request: Request) => Promise<Response> }) => routes.set(path, fetch) } },
  } as never)
  const post = (path: string, query: string, body?: Record<string, unknown>) =>
    routes.get(path)!(new Request(`http://localhost${path}${query}`, body ? {
      method: 'POST', headers: { 'x-qqbot-data-epoch': maintenance.view().dataEpoch }, body: JSON.stringify(body),
    } : undefined))
  const request = (body?: Record<string, unknown>) => post(IMAGE_SETTINGS_PATH, '', body)
  const runtime = imageRuntimes.get(content)!
  return { agents, staleAgents, home, request, post, stream, currentSelection, credentials, observeSession, runtime,
    available: () => runtime.available(new AbortController().signal) }
}

it('defaults missing or invalid saved HamuBox queues to priority and persists a valid selection', async () => {
  const { home, request } = settingsFixture(dir => {
    mkdirSync(join(dir, 'qqbot'))
    writeFileSync(join(dir, 'qqbot', 'image-connection.json'), JSON.stringify({ version: 1, hamubox: { model: 'anima-flex-v1' } }))
  })
  const file = join(home, 'qqbot', 'image-connection.json')
  expect((await (await request()).json()).hamubox.queue).toBe('priority')
  const warn = vi.fn()
  const invalid = join(temp(), 'image-connection.json')
  writeFileSync(invalid, JSON.stringify({ version: 1, hamubox: { queue: 'vip' } }))
  expect(loadSettings(invalid, warn).hamubox.queue).toBe('priority')
  expect(warn).toHaveBeenCalledOnce()
  const response = await request({ action: 'save', hamubox: { queue: 'default' } })
  expect(response.status).toBe(200)
  expect((await response.json()).hamubox.queue).toBe('default')
  expect((await (await request()).json()).hamubox.queue).toBe('default')
  expect(loadSettings(file, vi.fn()).hamubox.queue).toBe('default')
  expect((await request({ action: 'save', hamubox: { queue: 'vip' } })).status).toBe(400)
  expect((await (await request()).json()).hamubox.queue).toBe('default')
})

function modelOutput(text: string) {
  return async function* () {
    yield { type: 'block-end', index: 0, block: { type: 'text', text } } as const
    yield { type: 'finish', reason: { kind: 'stop' } } as const
  }
}

const [anima, illustrious] = FLEX_MODELS
it('rejects invalid sampling overrides before saving', async () => {
  const { request } = settingsFixture()
  const before = (await (await request()).json()).hamubox.tuning
  for (const invalid of [{steps:81}, {steps:1.5}, {sampler:'bad/name'}]) {
    expect((await request({action:'save',hamubox:{tuning:{'anima-flex-v1':invalid}}})).status).toBe(400)
  }
  expect((await (await request()).json()).hamubox.tuning).toEqual(before)
})

const roleLora = { id: 'mf_0123456789abcdef', name: '墨线', version: 'v1', base: 'Anima', enabled: true,
  selectable: true, compatible: true, strength: 0.8, triggers: 'ink' }

it('migrates existing role data and ignores even malformed legacy global base and style settings', () => {
  const file = join(temp(), 'image-connection.json')
  const warn = vi.fn()
  const roleLoras = {
    ['__proto__']: { [anima]: roleLora },
    cat: { [anima]: roleLora, [illustrious]: { ...roleLora, clip: 3 }, unknown: roleLora },
    dog: { [anima]: null }, bad: false,
  }
  const obsolete = { baseModel: 'invalid', modelFile: true, styleTags: ['legacy'], styleLora: 'legacy' }
  writeFileSync(file, JSON.stringify({ version: 1, hamubox: {
    ...obsolete, loras: { [anima]: [roleLora] }, roleLoras,
    roleBaseModels: { cat: { [anima]: { baseModel: 'miaomiao_3d_harem' } } },
    tuning: { [anima]: { ...obsolete, steps: 24 } },
  } }))
  const data = loadSettings(file, warn)
  expect(Object.keys(data.hamubox.roleRecipes!)).toEqual(['cat', '__proto__'])
  expect(Object.getPrototypeOf(data.hamubox.roleRecipes)).toBeNull()
  expect(data.hamubox.roleRecipes!.cat).toEqual({ [anima]: { roleLora, baseModel: 'miaomiao_3d_harem' } })
  expect(data.hamubox.tuning).toEqual({ [anima]: { steps: 24 } })
  expect(data.hamubox).not.toHaveProperty('styleTags')
  expect(data.hamubox).not.toHaveProperty('loras')
  expect(warn).toHaveBeenCalledTimes(3)
  const legacyStyleOnly = { version: 1, hamubox: { tuning: { [anima]: { styleTags: 'old style' } } } }
  writeFileSync(file, JSON.stringify(legacyStyleOnly))
  expect(loadSettings(file, warn)).toMatchObject({ hamubox: { tuning: {} } })
  expect(warn).toHaveBeenCalledTimes(3)
})

it('copies only the current workflow style and base and clears them when the source uses defaults', async () => {
  const { request } = settingsFixture(dir => {
    const roles = join(dir, 'qqbot', 'roles')
    mkdirSync(roles, { recursive: true })
    writeFileSync(join(roles, 'cat.md'), '猫')
    writeFileSync(join(roles, 'dog.md'), '狗')
  })
  const save = async (body: Record<string, unknown>) => {
    const response = await request(body)
    expect(response.status).toBe(200)
    return response.json()
  }
  const edit = (roleId: string, recipe: Record<string, unknown>, appearance?: string) =>
    save({ action: 'save-role-image', roleId, recipe, appearance })
  const applyAll = (model: string = anima) => ({ action: 'apply-role-image-to-all', roleId: 'cat', model })
  const dogLora = { ...roleLora, id: 'mf_dog0123456789012', strength: 0.4 }
  const styleLora = { ...roleLora, id: 'mf_sty0123456789012' }
  const styleTags = '@anmi, @wlop'
  const legacy = settingsFixture(home => {
    const dir = join(home, 'qqbot')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'image-connection.json'), JSON.stringify({
      version: 1, hamubox: { roleRecipes: { cat: { [anima]: { roleLora, styleLora, styleTags } } } },
    }))
  })
  expect((await (await legacy.request()).json()).hamubox.roleRecipes.cat[anima])
    .toEqual({ roleLora, styleLoras: [styleLora], styleTags })
  const styleLoras = Array.from({ length: 7 }, (_, index) => ({ ...styleLora, id: 'mf_' + String(index + 1).padStart(16, '0') }))
  await edit('cat', { model: anima, base: { baseModel: 'miaomiao_3d_harem' }, roleLora, styleLoras, styleTags }, '灰发')
  await edit('dog', { model: anima, base: { baseModel: 'anima_base' }, roleLora: dogLora }, '金发')
  await edit('dog', { model: illustrious, styleTags: 'dramatic lighting' })
  expect((await request(applyAll(illustrious))).status).toBe(400)
  for (const recipe of [{ model: 'nai-diffusion-5-full', styleLora: null }, { model: anima, base: { baseModel: 'wrong' } },
    { model: anima, styleLoras: [...styleLoras, styleLora] }, { model: anima, styleLoras: [styleLora, styleLora] },
    { model: anima, styleTags: 'a'.repeat(301) }, { model: anima, styleLora: { ...roleLora, name: 'A'.repeat(201) } }]) {
    expect((await request({ action: 'save-role-image', roleId: 'cat', appearance: '不应被写入', recipe })).status).toBe(400)
  }
  const after = await save(applyAll())
  expect(after.appearances).toEqual({ cat: '灰发', dog: '金发' })
  expect(after.hamubox.roleRecipes).toEqual({
    cat: { [anima]: { baseModel: 'miaomiao_3d_harem', roleLora, styleLoras, styleTags } },
    dog: { [anima]: { baseModel: 'miaomiao_3d_harem', roleLora: dogLora, styleLoras, styleTags }, [illustrious]: { styleTags: 'dramatic lighting' } },
  })
  await edit('cat', { model: anima, styleLoras: [], styleTags: '', base: null })
  expect((await save(applyAll())).hamubox.roleRecipes.dog).toEqual({
    [anima]: { roleLora: dogLora, styleLoras: [] }, [illustrious]: { styleTags: 'dramatic lighting' },
  })
})

it('rejects an unavailable base model before the rewrite or job launch', async () => {
  const { agents, request, observeSession, runtime, stream, home } = settingsFixture(dir => {
    const roles = join(dir, 'qqbot', 'roles')
    mkdirSync(roles, { recursive: true })
    writeFileSync(join(roles, 'cat.md'), '银发')
  })
  const route = { model: 'mock-model', provider: 'mock' }
  const agent = { id: 'cat', session: { preset: 'qqbot', seq: 2, surface: { nodes: [1] }, requestHeader: () => ({ config: route }) } }
  agents.push(agent)
  observeSession.mockResolvedValue({
    header: { id: 'cat' }, cursor: 1, inheritedEventCount: 0, [Symbol.dispose]() {},
    events: [
      { seq: 0, type: 'turn/start', data: { turn: 1 } },
      { seq: 1, type: 'user/message', surfaceOp: 'append', data: { id: 'user-1', content: '画猫', source: { kind: 'user' } } },
    ],
  })
  expect((await request({ action: 'save', enabled: true, key: 'test' })).status).toBe(200)
  const { id, name, version, base, compatible } = roleLora
  expect((await request({ action: 'save-role-image', roleId: 'cat', appearance: '银发',
    recipe: { model: anima, base: { modelFile: { id, name, version, base, compatible, selectable: false } } },
  })).status).toBe(200)
  await expect(runtime.start(agent as never, '画猫', new AbortController().signal, route)).rejects
    .toThrow('这个底模文件目前不可用，移除后才能画图。')
  expect(stream).not.toHaveBeenCalled()
  expect(() => readFileSync(join(home, 'qqbot', 'image-jobs.json'))).toThrow()
})

it('resolves style, uses clean defaults and restores any built-in as default', async () => {
  expect(optimizerTemplates.compat).toBe(OPTIMIZER_TEMPLATE)
  for (const template of Object.values(optimizerTemplates)) {
    expect(template).not.toMatch(/NSFW|保留请求的内容尺度|私密虚构|去遮挡|mosaic censoring|bar censor|\bexplicit\b/i)
  }
  const settings = defaults()
  expect(effectivePromptStyle(settings)).toBe('anima')
  for (const [model, style] of [['illustrious-flex-v1','tags'], ['nai-diffusion-5-full','hybrid']]) {
    settings.hamubox.model = model!
    expect(effectivePromptStyle(settings)).toBe(style)
  }
  settings.backend = 'novelai'
  for (const [model, style] of [['nai-diffusion-3','tags'], ['nai-diffusion-4-5-full','hybrid'], ['nai-diffusion-5-full','hybrid'], ['unknown','compat']]) {
    settings.novelai.model = model!
    expect(effectivePromptStyle(settings)).toBe(style)
  }
  settings.backend = 'comfyui'
  expect(effectivePromptStyle(settings)).toBe('compat')
  settings.promptStyle = 'tags'
  expect(promptsFor(settings).optimizer).toBe(optimizerTemplates.tags)
  settings.prompts.optimizer = 'exact custom'
  expect(promptsFor(settings).optimizer).toBe('exact custom')
  const { request } = settingsFixture()
  for (const value of Object.values(optimizerTemplates)) {
    await request({ action: 'save-prompt', key: 'optimizer', value: 'exact custom' })
    const next = await (await request({ action: 'save-prompt', key: 'optimizer', value })).json()
    expect(next.customPrompts.optimizer).toBe(false)
    expect(next.prompts.optimizer).toBe(optimizerTemplates.anima)
  }
})

it('uses the four built-in templates with distinct mock outputs and compact negative prompts', async () => {
  const scene = {
    request: '画她站在咖啡馆窗旁，手扶杯子，看向镜头。',
    sceneHint: '晨光里的咖啡馆中景',
    recentMessages: [],
    character: { name: '灰', appearance: '棕色短发，琥珀色眼睛，亚麻外套。' },
  }
  const outputs = []
  for (const system of Object.values(optimizerTemplates)) {
    const example = system.split('\n').at(-1)!
    const stream = vi.fn(modelOutput(example))
    outputs.push(await optimizeWithHost({ stream }, { model: 'mock', provider: 'mock' }, scene, new AbortController().signal, system))
    expect(stream).toHaveBeenCalledWith(expect.objectContaining({
      system, messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify(scene) }] }],
    }))
  }
  expect(new Set(outputs.map(value => value?.prompt)).size).toBe(4)
  expect(outputs[1]?.prompt).toContain('. She stands beside')
  expect(outputs[2]?.prompt).toContain('standing, holding mug')
  expect(outputs[3]?.prompt).toMatch(/^masterpiece, best quality, score_7, (?:safe, )?1girl/)
  expect(outputs.map(value => value?.negativePrompt)).toEqual([
    'bad anatomy, bad hands, blurry, watermark, text',
    'bad anatomy, bad hands, blurry, watermark, text',
    'worst quality, low quality, bad quality, lowres, bad anatomy, bad hands, extra fingers, blurry, jpeg artifacts, watermark, text, signature',
    'worst quality, low quality, score_1, score_2, score_3, blurry, jpeg artifacts, bad anatomy, bad hands, extra fingers, watermark, text',
  ])
  expect(optimizerTemplates.anima).toContain('画面属于常规清新内容时补上 safe')
})

it('prepends the optional rewrite prefix without changing automatic or custom template selection', async () => {
  const stream = vi.fn(modelOutput('{"prompt":"cat"}'))
  const settings = defaults()
  const rewrite = async (system: string) => {
    const { optimizer, optimizerExtra } = promptsFor(settings)
    await optimizeWithHost({ stream }, rewriteRoute, rewriteInput, new AbortController().signal, optimizer, optimizerExtra)
    expect(stream).toHaveBeenLastCalledWith(expect.objectContaining({ system }))
  }

  await rewrite(optimizerTemplates.anima)
  settings.prompts.optimizerExtra = ' \n\t'
  await rewrite(optimizerTemplates.anima)
  settings.prompts.optimizerExtra = '  Keep the setting consistent.\n'
  await rewrite('Keep the setting consistent.\n\n' + optimizerTemplates.anima)
  settings.hamubox.model = illustrious
  await rewrite('Keep the setting consistent.\n\n' + optimizerTemplates.tags)
  settings.prompts.optimizer = 'Use this custom template.'
  await rewrite('Keep the setting consistent.\n\nUse this custom template.')
  stream.mockImplementationOnce(modelOutput('invalid JSON'))
  await rewrite('Keep the setting consistent.\n\nUse this custom template.')
  expect(stream).toHaveBeenNthCalledWith(stream.mock.calls.length - 1,
    expect.objectContaining({ system: 'Keep the setting consistent.\n\nUse this custom template.' }))
})

const rewriteInput = { ...input, recentMessages: [], character: { name: '灰', appearance: '棕发' } }
const rewriteRoute = { model: 'mock', provider: 'mock' }

it('recovers decorated JSON and raw line breaks, ignoring extra fields', async () => {
  const stream = vi.fn(modelOutput('说明\n```json\n{"prompt":"black\r\ncat","extra":true}\n```\n结束'))
  expect(await optimizeWithHost({stream}, rewriteRoute, rewriteInput, new AbortController().signal))
    .toEqual({prompt:'black cat', negativePrompt:''})
  expect(stream).toHaveBeenCalledOnce()
})

it('retries a missing prompt once on the same signal', async () => {
  const stream = vi.fn(modelOutput('{"prompt":"cat"}')).mockImplementationOnce(modelOutput('```json\n{"negativePrompt":""}\n```'))
  const signal = new AbortController().signal
  expect(await optimizeWithHost({stream}, rewriteRoute, rewriteInput, signal)).toEqual({prompt:'cat', negativePrompt:''})
  expect(stream).toHaveBeenCalledTimes(2)
  expect(stream).toHaveBeenNthCalledWith(2, expect.objectContaining({signal, messages: [
    {role:'user',content:[{type:'text',text:expect.stringContaining('请只输出 JSON 对象')}]},
  ]}))
})

it('reports empty, timed-out, interrupted and unavailable rewrites before contacting the image backend', async () => {
  const network = vi.fn()
  const jobs = new ImageJobs(temp(), {} as never, { warn: vi.fn(), network })
  const cases = [
    [async () => undefined, '提示词改写返回了空内容'],
    [async () => { throw new DOMException('private timeout details', 'TimeoutError') }, '提示词改写超时（30 秒）'],
    [async () => { throw new Error('无法读取可用的模型') }, '提示词改写失败：无法读取可用的模型'],
    [async () => { throw new Error('提示词改写未完成') }, '提示词改写失败：提示词改写未完成'],
    [async () => { throw new Error('Bearer private credential') }, '未返回可识别的错误码'],
  ] as const
  try {
    const pending = cases.map(([run, reason], index) => {
      const { job } = jobs.create({ ...owner, startSeq: 500 + index }, '灰', 'cat', defaults(), 'rev')
      jobs.launch(job, 'mock', () => {}, { signal: new AbortController().signal, run, beforeSubmit: async () => {} })
      return { job, reason }
    })
    await vi.waitFor(() => {
      for (const { job, reason } of pending) {
        expect(jobs.view(job, 'rev')).toMatchObject({ status: 'failed', error: expect.stringContaining(reason) })
        expect(job.error).not.toMatch(/Bearer|private/)
      }
    })
    expect(network).not.toHaveBeenCalled()
  } finally { await jobs.dispose() }
})

it('reports download and attachment failures on the original recoverable task', async () => {
  const localPath = 'C:/private/attachment'
  const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)
  const fetcher = vi.fn<typeof fetch>()
  const saveImage = vi.fn().mockRejectedValue(Object.assign(new Error(localPath), { code: 'ENOSPC' }))
  const jobs = new ImageJobs(temp(), { saveImage, imageLimits: { maxImageBytes: 1024 } } as never,
    { warn: vi.fn(), network: (_proxy, run) => run(fetcher) })
  try {
    for (const [index, result, reason] of [
      [1, new Response('invalid'), '图片下载失败：服务未返回可识别的图片'],
      [2, new Response(png), '图片保存失败：请求失败（ENOSPC）'],
    ] as const) {
      fetcher.mockResolvedValueOnce(Response.json({
        id: 'original-' + index, status: 'completed', outputs: [{ url: 'https://img.hamubox.com/mock' }],
      })).mockResolvedValueOnce(result)
      const { job } = jobs.create({ ...owner, startSeq: 520 + index }, '灰', 'cat', defaults(), 'rev')
      jobs.launch(job, 'mock', () => {}, { signal: new AbortController().signal,
        run: async () => ({ prompt: '1girl', negativePrompt: '' }), beforeSubmit: async () => {} })
      await vi.waitFor(() => expect(jobs.view(job, 'rev')).toMatchObject({
        status: 'paused', canResume: true, error: expect.stringContaining(reason),
      }))
      expect(job.remoteId).toBe('original-' + index)
      expect(job.error).not.toContain(localPath)
    }
  } finally { await jobs.dispose() }
})

it('preserves 402 and 503 reasons for direct and confirmed HamuBox submissions', async () => {
  const fetcher = vi.fn<typeof fetch>()
  const jobs = new ImageJobs(temp(), { imageLimits: { maxImageBytes: 1024 } } as never,
    { warn: vi.fn(), network: (_proxy, run) => run(fetcher) })
  try {
    let startSeq = 550
    for (const model of ['anima-flex-v1', 'nai-diffusion-5-full']) {
      for (const [status, code, reason] of [[402, 'insufficient_balance', '余额不足'], [503, 'service_unavailable', '服务暂时不可用']] as const) {
        const settings = defaults()
        settings.hamubox.model = model
        fetcher.mockResolvedValueOnce(Response.json({ error: { code } }, { status }))
        const { job } = jobs.create({ ...owner, startSeq: ++startSeq }, '灰', 'cat', settings, 'rev')
        jobs.launch(job, 'mock', () => {}, { signal: new AbortController().signal,
          run: async () => ({ prompt: 'cat', negativePrompt: '' }), beforeSubmit: async () => {} })
        if (model === 'nai-diffusion-5-full') {
          await vi.waitFor(() => expect(job.phase).toBe('confirm'))
          expect(jobs.confirm(job, 'submit', 'mock', true)).toBe(true)
        }
        await vi.waitFor(() => expect(job).toMatchObject({
          phase: 'failed', error: expect.stringContaining(`HamuBox ${reason}（HTTP ${status} / ${code}）`),
        }))
      }
    }
    expect(fetcher).toHaveBeenCalledTimes(4)
  } finally { await jobs.dispose() }
})

it('keeps invalid rewrite text out of the job file and the job view', async () => {
  const dir = temp()
  const raw = '末次回复'.repeat(600)
  const stream = vi.fn(modelOutput(raw)).mockImplementationOnce(modelOutput('first'))
  const jobs = new ImageJobs(dir, {} as never, {warn:vi.fn()})
  try {
    const {job} = jobs.create(owner, '灰', 'cat', defaults(), 'revision')
    jobs.launch(job, 'mock', () => {}, {signal:new AbortController().signal,
      run:signal => optimizeWithHost({stream}, rewriteRoute, rewriteInput, signal), beforeSubmit:async () => {}})
    await vi.waitFor(() => expect(job.phase).toBe('failed'))
    expect(stream).toHaveBeenCalledTimes(2)
    expect(JSON.parse(readFileSync(join(dir,'image-jobs.json'),'utf8')).jobs[0])
      .toMatchObject({error:'提示词改写结果无效：未返回符合要求的提示词 JSON。'})
    expect(readFileSync(join(dir,'image-jobs.json'),'utf8')).not.toContain('末次回复')
    expect(jobs.view(job,'revision')).not.toHaveProperty('rewriteRaw')
  } finally { await jobs.dispose() }
})

it('retains the saved backend, unknown model and credentials when saving basic fields', async () => {
  const { request, home } = settingsFixture(home => {
    const dir = join(home, 'qqbot')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'image-connection.json'), JSON.stringify({ version: 1, backend: 'novelai', novelai: { model: 'future-model' } }))
  })
  const view = await (await request({ action: 'save', ratio: '1:1', promptStyle: 'broken',
    novelai: { model: 'future-model' }, key: 'mock-key', token: 'mock-token' })).json()
  expect(view).toMatchObject({
    backend: 'novelai', novelai: { model: 'future-model' }, promptStyle: 'auto', effectivePromptStyle: 'compat', hasKey: true, hasToken: true,
  })
  const file = join(home, 'qqbot', 'image-connection.json')
  expect(JSON.parse(readFileSync(file, 'utf8')).version).toBe(1)
  expect(loadSettings(file, vi.fn())).toMatchObject({ backend: 'novelai', novelai: { model: 'future-model' } })
  expect((await request({ action: 'save', novelai: { model: 'another-future-model' } })).status).toBe(400)
  expect((await request({ action: 'save', novelai: { model: 'nai-diffusion-3' } })).status).toBe(200)
  const oversizedModel = 'x'.repeat(201)
  writeFileSync(file, JSON.stringify({ version: 1, novelai: { model: oversizedModel } }))
  expect(loadSettings(file, vi.fn()).novelai.model).toBe(defaults().novelai.model)
})

it('extracts bounded source from both role formats and routes to the target QQ model before other QQ models', async () => {
  const { request, agents, staleAgents, stream } = settingsFixture(home => {
    const roles = join(home, 'qqbot', 'roles')
    mkdirSync(join(roles, 'target'), { recursive: true })
    const dynamics = { version: 1, enabled: true,
      fields: [{ name: '尾巴配色', type: 'text', initial: '银尾', visible: true, aiWritable: false }],
      entries: [{ name: '雨天', when: { field: '尾巴配色', op: 'eq', value: '银尾' }, text: '换雨衣' }] }
    writeFileSync(join(roles, 'target', 'ROLE.md'),
      `---\nname: 小灰\ndescription: 白龙\ndynamics: ${JSON.stringify(dynamics)}\n---\n${'背景'.repeat(1800)}\n\n## 外观\n琥珀色眼睛`)
    writeFileSync(join(roles, 'single.md'), '## 背景\n' + '背景'.repeat(10_500) + '\n\n## 外貌\n白色发饰\n\n### 发色\n银发')
  })
  const stale = { id: 'target', session: { preset: 'qqbot', requestHeader: () => ({ config: { provider: 'mock', model: 'stale' } }) } }
  agents.push(stale)
  staleAgents.add(stale)
  agents.push({ id: 'standard', model: { current: () => ({ provider: 'mock', model: 'standard' }) },
    session: { preset: 'standard', requestHeader: () => undefined } })
  agents.push({ id: 'other', session: { preset: 'qqbot', requestHeader: () => ({ config: { provider: 'mock', model: 'other' } }) } })
  agents.push({ id: 'target', model: { current: () => ({ provider: 'mock', model: 'target' }) },
    session: { preset: 'qqbot', requestHeader: () => undefined } })
  stream.mockImplementation(modelOutput('```text\n银发\n```'))
  expect(await (await request({ action: 'extract-role-appearance', roleId: 'target' })).json()).toEqual({
    roleId: 'target', appearance: '银发', truncated: false,
  })
  const first = stream.mock.calls[0]![0]
  expect(first).toMatchObject({ provider: 'mock', model: 'target', system: APPEARANCE_REFINE_TEMPLATE })
  const data = JSON.parse(first.messages[0].content[0].text)
  expect(data.roleName).toBe('小灰')
  expect(data.text.startsWith('## 外观\n琥珀色眼睛')).toBe(true)
  expect(data.text).toContain('仅供参考')
  expect(data.text).toContain('换雨衣')
  expect(data.text).toContain('银尾')
  expect(await (await request({ action: 'extract-role-appearance', roleId: 'single' })).json()).toMatchObject({ truncated: true })
  const second = stream.mock.calls[1]![0]
  expect(second.model).toBe('other')
  const boundedText = JSON.parse(second.messages[0].content[0].text).text
  expect(boundedText).toHaveLength(20_000)
  expect(boundedText).toContain('### 发色\n银发')
  expect(await (await request({ action: 'refine-appearance', roleName: '小灰', text: '银色长发' })).json()).toEqual({ appearance: '银发' })
  expect(stream.mock.lastCall?.[0].model).toBe('target')
  agents.splice(2)
  expect((await request({ action: 'extract-role-appearance', roleId: 'target' })).status).toBe(200)
  expect(stream.mock.lastCall?.[0].model).toBe('standard')
})

it('extracts and refines with the live host default when there are no sessions', async () => {
  const { request, agents, currentSelection, stream } = settingsFixture(home => {
    const roles = join(home, 'qqbot', 'roles')
    mkdirSync(roles, { recursive: true })
    writeFileSync(join(roles, 'cat.md'), '银色长发')
  })
  currentSelection.mockReturnValue({ provider: 'mock', model: 'host-default' })
  stream.mockImplementation(modelOutput('银发'))
  expect(await (await request({ action: 'extract-role-appearance', roleId: 'cat' })).json()).toEqual({
    roleId: 'cat', appearance: '银发', truncated: false,
  })
  expect(stream.mock.lastCall?.[0]).toMatchObject({ provider: 'mock', model: 'host-default' })
  agents.push({ id: 'external', session: { preset: 'standard', requestHeader: () => ({ config: { provider: 'acp-codex', model: 'gpt-6.2-sol' } }) } })
  currentSelection.mockReturnValue({ provider: 'mock', model: 'changed-default' })
  expect(await (await request({ action: 'refine-appearance', roleName: 'cat', text: '银色长发' })).json()).toEqual({ appearance: '银发' })
  expect(stream.mock.lastCall?.[0]).toMatchObject({ provider: 'mock', model: 'changed-default' })
})

it('rejects invalid source or route without exposing role text and reports invalid model results', async () => {
  const { request, agents, home, stream } = settingsFixture(home => {
    const roles = join(home, 'qqbot', 'roles')
    mkdirSync(roles, { recursive: true })
    for (const id of ['cat', 'big', 'empty']) writeFileSync(join(roles, id + '.md'), '眼睛')
  })
  const action = 'extract-role-appearance'
  for (const body of [{ action, roleId: 'cat' }, { action: 'refine-appearance', roleName: 'cat', text: '眼睛' }]) {
    const response = await request(body)
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ message: '没有可用的模型，请先在 DSH 设置里配置一个模型。' })
  }
  for (const extra of [{ text: 'test' }, { path: 'cat.md' }]) {
    expect((await request({ action, roleId: 'cat', ...extra })).status).toBe(400)
  }
  const roles = join(home, 'qqbot', 'roles')
  writeFileSync(join(roles, 'big.md'), Buffer.alloc(262_145))
  writeFileSync(join(roles, 'empty.md'), '\n')
  for (const [roleId, message] of [
    ['big', '角色设定文件超过 256 KiB，暂不支持自动提取。'],
    ['empty', '该角色暂未填写人设内容，无法提取外观。'],
    ['../cat', '找不到该角色的设定文件，请刷新角色列表后重试。'],
  ]) expect(await (await request({ action, roleId })).json()).toEqual({ message })
  expect(stream).not.toHaveBeenCalled()
  agents.push({ id: 'cat', session: { preset: 'qqbot', requestHeader: () => ({ config: { provider: 'mock', model: 'mock' } }) } })
  stream.mockImplementationOnce(modelOutput(' ')).mockImplementationOnce(() => { throw new Error('mock provider failed') })
  expect(await (await request({ action, roleId: 'cat' })).json()).toEqual({ message: '提取结果为空或超过 3000 字，请重试或手动填写。' })
  expect(await (await request({ action, roleId: 'cat' })).json()).toEqual({ message: '外观提取失败：操作异常，未返回可识别的错误码。请稍后重试或手动填写。' })
})

it('persists each prompt separately, restores defaults and exposes only configured backends', async () => {
  const { request, available, home } = settingsFixture()
  const initial = await (await request()).json()
  for (const key of PROMPT_KEYS) {
    const value = `自定义 ${key}`
    expect((await request({ action: 'save-prompt', key, value })).status).toBe(200)
    expect((await (await request()).json()).prompts[key]).toBe(value)
    const restored = await (await request({ action: 'save-prompt', key, value: null })).json()
    expect(restored.prompts[key]).toBe(initial.prompts[key])
    expect(restored.customPrompts[key]).toBe(false)
  }
  const saveExtra = (value: unknown) => request({ action: 'save-prompt', key: 'optimizerExtra', value })
  const limit = 'x'.repeat(4000)
  expect((await saveExtra(limit)).status).toBe(200)
  for (const invalid of [limit + 'x', 1]) expect((await saveExtra(invalid)).status).toBe(400)
  const file = join(home, 'qqbot', 'image-connection.json')
  expect(loadSettings(file, vi.fn()).prompts.optimizerExtra).toBe(limit)
  const cleared = await (await saveExtra('')).json()
  expect(cleared.prompts.optimizerExtra).toBe('')
  expect(cleared.customPrompts.optimizerExtra).toBe(false)
  expect(promptsFor(loadSettings(file, vi.fn())).optimizerExtra).toBe('')

  for (const [backend, credential] of [['hamubox', { key: 'mock-key' }], ['novelai', { token: 'mock-token' }]] as const) {
    expect((await request({ action: 'save', enabled: true, backend })).status).toBe(200)
    expect(await available()).toBe(false)
    expect((await request({ action: 'save', ...credential })).status).toBe(200)
    expect(await available()).toBe(true)
  }
  const workflow = { p: { class_type: 'Text', inputs: { text: 'prompt' } } }
  expect((await request({ action: 'import-workflow', workflow })).status).toBe(200)
  const incomplete = await request({ action: 'save', backend: 'comfyui', comfyui: { positive: '' } })
  expect(incomplete.status).toBe(200)
  expect(await available()).toBe(false)
  expect(loadSettings(file, vi.fn())).toMatchObject({ version: 1, enabled: true, backend: 'comfyui', comfyui: { workflow, positive: '' } })
  for (const comfyui of [{ positive: 'missing' }, { positive: 'p', negative: 'p' }]) {
    expect((await request({ action: 'save', comfyui })).status).toBe(400)
    expect(await available()).toBe(false)
  }
  expect((await request({ action: 'save', backend: 'comfyui', comfyui: { positive: 'p' } })).status).toBe(200)
  expect((await (await request()).json()).comfyui).not.toHaveProperty('workflow')
  const withLora={...workflow,l:{class_type:'LoraLoader',inputs:{strength_model:1,strength_clip:['z',0]}}}
  await request({action:'import-workflow',workflow:withLora})
  for(const loraOverrides of [{missing:{enabled:true}},{l:{enabled:true,strength_clip:1}}]){
    expect((await request({action:'save',comfyui:{loraOverrides}})).status).toBe(400)
  }
  expect((await request({action:'save',comfyui:{loraOverrides:{l:{enabled:false}}}})).status).toBe(200)
  const again=await request({action:'import-workflow',workflow:withLora})
  expect((await again.json()).comfyui.loraOverrides).toEqual({})
  await request({action:'save',comfyui:{positive:'p'}})
  expect(await available()).toBe(true)
})
it('invalidates relay credentials when saving a new endpoint',async()=>{
  const {request,available,credentials}=settingsFixture()
  const update=(baseUrl:string,relayKey='')=>request({action:'save',enabled:true,backend:'openai-images',
    'openai-images':{baseUrl,model:'photo'},relayKey})
  const first=await update('https://a.example.com','a-only')
  expect(await first.json()).toMatchObject({hasRelayKey:true})
  expect(await available()).toBe(true)
  // Simulate a partial move: the old key remains in the store after deletion fails.
  vi.spyOn(credentials,'deleteRecord').mockRejectedValueOnce(new Error('fixture'))
  expect((await update('https://b.example.com')).status).toBe(400)
  expect((await (await request()).json()).hasRelayKey).toBe(false)
  expect(await available()).toBe(false)
  const changed=await update('https://b.example.com')
  expect(await changed.json()).toMatchObject({hasRelayKey:false})
  expect(await available()).toBe(false)
  expect(await (await update('https://b.example.com','b-only')).json()).toMatchObject({hasRelayKey:true})
})

it('regenerates a rejected HamuBox image using cleaned frozen LoRA triggers, and rejects a stale revision', async () => {
  const reason = 'Request rejected (HTTP 503): generation account concurrency is exhausted'
  const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)
  const attachment = { id: 'new-image', mediaType: 'image/png' }
  const saveImage = vi.fn(async () => attachment)
  const readImage = vi.fn(async () => ({ ref: attachment, data: png }))
  const { agents, home, request, post, observeSession, runtime, stream } = settingsFixture(dir => {
    const roles = join(dir, 'qqbot', 'roles')
    mkdirSync(roles, { recursive: true })
    writeFileSync(join(roles, 'cat.md'), '银发')
  }, { imageLimits: { maxImageBytes: 1000 }, saveImage, readImage })
  const route = { model: 'mock-model', provider: 'mock' }
  const agent = { id: 'cat', session: { preset: 'qqbot', seq: 2, surface: { nodes: [1] }, requestHeader: () => ({ config: route }) } }
  agents.push(agent)
  const events = [
    { seq: 0, type: 'turn/start', data: { turn: 1 } },
    { seq: 1, type: 'user/message', surfaceOp: 'append', data: { id: 'user-1', content: '画猫', source: { kind: 'user' } } },
  ]
  observeSession.mockImplementation(async () => ({
    header: { id: 'cat' }, cursor: events.length - 1, inheritedEventCount: 0, [Symbol.dispose]() {}, events,
  }))
  const pending = Promise.withResolvers<Response>()
  const payloads: unknown[] = []
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return new Response(png, { headers: { 'content-type': 'image/png' } })
    payloads.push(JSON.parse(String(init.body)))
    if (payloads.length === 1) return new Response(reason, { status: 503 })
    if (payloads.length === 2) return pending.promise
    return Response.json({ error: { message: reason } }, { status: 503 })
  })
  vi.stubGlobal('fetch', fetcher)
  stream.mockImplementation(modelOutput('{"prompt":"cat","negativePrompt":"blur"}'))
  expect((await request({ action: 'save', enabled: true, key: 'test-key', appearances: { cat: '银发' } })).status).toBe(200)
  expect((await request({ action: 'save-prompt', key: 'optimizerExtra', value: 'Describe the ambient light.' })).status).toBe(200)
  const triggers = 'frills  推荐强度/strength:1.0，cross-hatch_2, 说明文字, 推荐强度/strength:0.9, recommended strength:0.8'
  expect((await request({ action: 'save-role-image', roleId: 'cat', recipe: { model: anima, roleLora: { ...roleLora, triggers } } })).status).toBe(200)
  const list = async (): Promise<ImageJobView[]> => (await (await post(IMAGE_PATH, '?session=cat')).json()).jobs
  const start = () => runtime.start(agent as never, '画猫', new AbortController().signal, route)
  expect(await start()).toEqual({ status: 'accepted' })
  const rejected = await vi.waitFor(async () => {
    const [job] = await list()
    expect(job).toMatchObject({ status: 'failed', error: '画图提交失败：HamuBox 上游并发号池不足（HTTP 503）', canRegenerate: true })
    expect(job).not.toHaveProperty('submittedPrompt')
    return job!
  })
  expect(payloads).toHaveLength(1)
  expect((await request({ action: 'save', hamubox: { queue: 'default' } })).status).toBe(200)
  const regenerate = (id: string) => post(IMAGE_PATH, '?session=cat', { action: 'regenerate', id })
  const replies = await Promise.all([regenerate(rejected.id), regenerate(rejected.id)])
  expect(replies.map(reply => reply.status).sort()).toEqual([200, 409])
  expect(await list()).toMatchObject([{ status: 'generating' }])
  expect(payloads).toHaveLength(2)
  expect(payloads[0]).toMatchObject({ model: anima, queue: 'priority', prompt: 'cat, frills, cross-hatch_2', negative_prompt: 'blur',
    loras: [{ id: roleLora.id, strength: roleLora.strength }] })
  expect(payloads[1]).toEqual(payloads[0])
  expect(stream).toHaveBeenCalledOnce()
  expect(stream.mock.lastCall?.[0].system).toBe('Describe the ambient light.\n\n' + optimizerTemplates.anima)
  const modelInput = JSON.parse(stream.mock.lastCall?.[0].messages[0].content[0].text)
  expect(modelInput.character.loraTriggers).toBe('frills, cross-hatch_2')
  pending.resolve(Response.json({ id: 'second', status: 'completed', outputs: [{ url: 'https://cdn.hamubox.com/image.png' }] }))
  await vi.waitFor(async () => expect(await list()).toMatchObject([{ id: rejected.id, status: 'ready', submittedPrompt: 'cat, frills, cross-hatch_2' }]))
  expect(saveImage).toHaveBeenCalledOnce()
  const loaded = new ImageJobs(join(home, 'qqbot'), {} as never, { warn: vi.fn() })
  expect(loaded.forSession('cat')[0]).toMatchObject({ phase: 'ready', submittedPrompt: 'cat, frills, cross-hatch_2',
    prompts: { prompt: 'cat', negativePrompt: 'blur' }, remoteId: 'second', attachment })
  await loaded.dispose()
  const image = await post(IMAGE_PATH, `?session=cat&image=${rejected.id}`)
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(png)

  events.push({ seq: 2, type: 'turn/start', data: { turn: 2 } },
    { seq: 3, type: 'user/message', surfaceOp: 'append', data: { id: 'user-2', content: '再画猫', source: { kind: 'user' } } })
  agent.session.seq = 4
  agent.session.surface.nodes.push(3)
  expect(await start()).toEqual({ status: 'accepted' })
  const stale = await vi.waitFor(async () => {
    const job = (await list()).find(item => item.turn === 2)
    expect(job).toMatchObject({ status: 'failed', error: rejected.error, canRegenerate: true })
    return job!
  })
  expect((await request({ action: 'save', key: 'new-key' })).status).toBe(200)
  expect((await list()).find(item => item.id === stale.id)).not.toHaveProperty('canRegenerate')
  expect((await regenerate(stale.id)).status).toBe(409)
  expect(payloads).toHaveLength(3)
  expect(payloads[2]).toMatchObject({ queue: 'default' })
})

it('keeps the loaded queue snapshot on regeneration and sends only one POST on queue denial', async () => {
  const dir = temp()
  const snapshot = { model: anima, resolution: '1024p' }
  const failed = { ...owner, backend: 'hamubox', role: '灰', phase: 'failed', ratio: '2:3', proxy: '', generation: 'rev',
    prompts: { prompt: 'cat', negativePrompt: '' } }
  writeFileSync(join(dir, 'image-jobs.json'), JSON.stringify({ version: 1, jobs: [
    { ...failed, id: 'legacy', hamubox: snapshot },
    { ...failed, id: 'priority', hamubox: { ...snapshot, queue: 'priority' } },
  ] }))
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ error: { message: 'Priority unavailable' } }, { status: 403 }))
  const jobs = new ImageJobs(dir, { imageLimits: { maxImageBytes: 100 } } as never, { warn: vi.fn(), network: (_proxy, run) => run(fetcher) })
  try {
    for (const id of ['legacy', 'priority']) {
      const job = jobs.forSession(owner.session).find(job => job.id === id)!
      expect(jobs.regenerate(job, 'mock-key', () => {})).toBe(true)
      await vi.waitFor(() => expect(jobs.view(job, 'rev')).toMatchObject({
        status: 'failed', error: '画图提交失败：HamuBox 密钥没有此项权限（HTTP 403）',
      }))
    }
    expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual(['POST', 'POST'])
    const [legacy, priority] = fetcher.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
    expect(legacy).not.toHaveProperty('queue')
    expect(priority).toEqual({ ...legacy, queue: 'priority' })
  } finally { await jobs.dispose() }
})

it('keeps a HamuBox disconnect unknown and a polling 503 recoverable by the original ID', async () => {
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') throw new TypeError('sensitive network detail', { cause: Object.assign(new Error('private host'), { code: 'ECONNRESET' }) })
    return new Response('maintenance (HTTP 503)', { status: 503 })
  })
  const dir = temp()
  const known = { ...owner, id: 'known', backend: 'hamubox', role: '灰', phase: 'paused', remoteId: 'remote', generation: 'rev', proxy: '' }
  writeFileSync(join(dir, 'image-jobs.json'), JSON.stringify({ version: 1, jobs: [known] }))
  const jobs = new ImageJobs(dir, { imageLimits: { maxImageBytes: 100 } } as never, { warn: vi.fn(), network: (_proxy, run) => run(fetcher) })
  try {
    const paused = jobs.forSession(owner.session)[0]!
    expect(jobs.launch(paused, 'mock-key', () => {})).toBe(true)
    const { job } = jobs.create({ ...owner, startSeq: 40 }, '灰', 'cat', defaults(), 'rev')
    jobs.launch(job, 'mock-key', () => {}, { signal: new AbortController().signal,
      run: async () => ({ prompt: 'cat', negativePrompt: '' }), beforeSubmit: async () => {} })
    await vi.waitFor(() => {
      expect(jobs.view(paused, 'rev')).toMatchObject({ status: 'paused', canResume: true, error: '画图暂未完成（原因：任务查询失败：HamuBox 服务暂时不可用（HTTP 503）），可继续查询。' })
      expect(jobs.view(job, 'rev')).toMatchObject({ status: 'unknown', error: expect.stringContaining('ECONNRESET') })
      expect(job.error).not.toMatch(/sensitive|private host/)
    })
    expect(jobs.view(job, 'rev').canRegenerate).toBe(true)
    expect(jobs.regenerate(job, 'mock-key', () => {})).toBe(true)
    expect(jobs.regenerate(job, 'mock-key', () => {})).toBe(false)
    expect(paused.remoteId).toBe('remote')
    await vi.waitFor(() => expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual(['GET', 'POST', 'POST']))
    expect(fetcher.mock.calls[0]).toEqual([
      'https://api.hamubox.com/v1/image/generations/remote', expect.objectContaining({ method: 'GET' }),
    ])
  } finally { await jobs.dispose() }
})

it('keeps a relay submission unknown after a gateway 502',async()=>{
  const settings=defaults()
  settings.backend='openai-images'
  Object.assign(settings['openai-images'],{baseUrl:'https://relay.example.com/v1',model:'photo'})
  const fetcher=vi.fn(async()=>new Response(null,{status:502}))
  const jobs=new ImageJobs(temp(),{imageLimits:{maxImageBytes:1000}} as never,{warn:vi.fn(),network:(_p,run)=>run(fetcher)})
  try {
    const {job}=jobs.create({session:'s',turn:1,startSeq:1,userMessageSeq:2,userMessageId:'u'},'灰','cat',settings,'revision')
    jobs.launch(job,'mock',()=>{},{signal:new AbortController().signal,run:async()=>({prompt:'cat',negativePrompt:''}),beforeSubmit:async()=>{}})
    await vi.waitFor(()=>expect(job).toMatchObject({phase:'unknown',error:expect.stringContaining('提交结果未知，请检查中转站记录（原因：中转站请求失败（HTTP 502））')}))
    expect(fetcher).toHaveBeenCalledOnce()
  } finally { await jobs.dispose() }
})

it('keeps NovelAI drafts across restart and submits only once after explicit action',async()=>{
  const dir=temp(),settings=defaults()
  settings.backend='novelai'
  const fetcher=vi.fn(async()=>{throw new TypeError('network')})
  const repo=()=>new ImageJobs(dir,{imageLimits:{maxImageBytes:1000}} as never,{warn:vi.fn(),network:(_p,run)=>run(fetcher)})
  let jobs=repo()
  const owner={session:'s',turn:1,startSeq:1,userMessageSeq:2,userMessageId:'u'}
  const {job}=jobs.create(owner,'灰','cat',settings,'revision')
  jobs.launch(job,'mock',()=>{}, {signal:new AbortController().signal,run:async()=>({prompt:'cat',negativePrompt:''}),beforeSubmit:async()=>{}})
  await vi.waitFor(()=>expect(job.phase).toBe('confirm'))
  expect(fetcher).not.toHaveBeenCalled()
  await jobs.dispose()
  jobs=repo()
  const saved=jobs.forSession('s')[0]!
  expect(jobs.create(owner,'灰','cat',settings,'revision').fresh).toBe(false)
  expect(saved.phase).toBe('confirm')
  expect(fetcher).not.toHaveBeenCalled()
  expect(jobs.confirm(saved,'submit','mock',true)).toBe(true)
  expect(jobs.confirm(saved,'submit','mock',true)).toBe(false)
  await vi.waitFor(()=>expect(saved.phase).toBe('unknown'))
  expect(fetcher).toHaveBeenCalledOnce()
  await jobs.dispose()
})

it('admits one HamuBox NAI5 POST after confirmation and recovers only by remote ID', async () => {
  for (const unknown of [false,true]) {
    const dir=temp(),settings=defaults()
    settings.hamubox.model=unknown?'nai-diffusion-5-curated':'nai-diffusion-5-full'
    const file=join(dir,'image-jobs.json')
    const fetcher=vi.fn(async (url:string, init?:RequestInit)=>{
      expect(url.startsWith('https://api.hamubox.com/v1/novelai/tasks')).toBe(true)
      if(init?.method==='POST'){
        const saved=JSON.parse(readFileSync(file,'utf8')).jobs[0]
        expect(saved.phase).toBe('submitting')
        expect(init.headers).toMatchObject({'Idempotency-Key':'qqbot-'+saved.id,authorization:'Bearer hamu'})
        const body = JSON.parse(String(init.body))
        expect(body).not.toHaveProperty('queue')
        expect(body.payload).not.toHaveProperty('queue')
        expect(body.payload.parameters).not.toHaveProperty('queue')
        expect(body).toMatchObject({model:settings.hamubox.model,operation:'generation',payload:{
          model:settings.hamubox.model,input:'cat',parameters:{params_version:4,steps:28,n_samples:1,v4_prompt:{caption:{base_caption:'cat',char_captions:[]}},
            v4_negative_prompt:{caption:{base_caption:'blur',char_captions:[]}}}}})
        if(unknown)return Response.json({error:{code:'idempotency_in_progress'}},{status:409})
        return Response.json({id:'remote',status:'queued'},{status:202})
      }
      expect(url.endsWith('/remote')).toBe(true)
      return Response.json({id:'remote',status:'failed'})
    })
    const repo=()=>new ImageJobs(dir,{imageLimits:{maxImageBytes:1000}} as never,{warn:vi.fn(),network:(_p,run)=>run(fetcher)})
    let jobs=repo()
    const {job}=jobs.create(owner,'cat','cat',settings,settings.generation)
    jobs.launch(job,'hamu',()=>{},{signal:new AbortController().signal,run:async()=>({prompt:'cat',negativePrompt:'blur'}),beforeSubmit:async()=>{}})
    await vi.waitFor(()=>expect(job.phase).toBe('confirm'))
    await jobs.dispose()
    jobs=repo()
    const draft=jobs.forSession(owner.session)[0]!
    expect(jobs.launch(draft,'hamu',()=>{})).toBe(false)
    expect(fetcher).not.toHaveBeenCalled()
    expect(jobs.confirm(draft,'submit','hamu',true)).toBe(true)
    expect(jobs.confirm(draft,'submit','hamu',true)).toBe(false)
    await vi.waitFor(()=>expect(draft.phase).toBe(unknown?'unknown':'polling'))
    await jobs.dispose()
    jobs=repo()
    const restored=jobs.forSession(owner.session)[0]!
    expect(jobs.launch(restored,'hamu',()=>{})).toBe(!unknown)
    if(!unknown)await vi.waitFor(()=>expect(restored.phase).toBe('failed'))
    expect(fetcher.mock.calls.filter(([,init])=>init?.method==='POST')).toHaveLength(1)
    await jobs.dispose()
  }
})

it('drains pending submissions before release and suppresses late writes after purge',async()=>{
  for(const purge of [false,true]){
    const dir=temp(),settings=defaults()
    const post=Promise.withResolvers<Response>()
    const fetcher=vi.fn(()=>post.promise)
    const jobs=new ImageJobs(dir,{imageLimits:{maxImageBytes:1000}} as never,{warn:vi.fn(),network:(_p,run)=>run(fetcher)})
    const owner={session:'s',turn:1,startSeq:1,userMessageSeq:2,userMessageId:'u'}
    const {job}=jobs.create(owner,'cat','cat',settings,settings.generation)
    jobs.launch(job,'mock',()=>{},{signal:new AbortController().signal,run:async()=>({prompt:'cat',negativePrompt:''}),beforeSubmit:async()=>{}})
    await vi.waitFor(()=>expect(fetcher).toHaveBeenCalledOnce())
    const file=join(dir,'image-jobs.json')
    let drained=false
    const stopping=jobs.dispose(purge).then(()=>{drained=true})
    if(purge)rmSync(file)
    await Promise.resolve()
    expect(drained).toBe(false)
    post.resolve(Response.json({id:'owned',status:'queued'}))
    await stopping
    if(purge)expect(()=>readFileSync(file)).toThrow()
    else expect(JSON.parse(readFileSync(file,'utf8')).jobs[0]).toMatchObject({phase:'paused',remoteId:'owned'})
  }
})
it('blocks the generation POST when the submission recheck fails',async()=>{
  const dir=temp(),settings=defaults(),fetcher=vi.fn()
  const jobs=new ImageJobs(dir,{imageLimits:{maxImageBytes:100}} as never,{warn:vi.fn(),network:(_p,run)=>run(fetcher)})
  const owner={session:'s',turn:1,startSeq:1,userMessageSeq:2,userMessageId:'u'}
  const {job}=jobs.create(owner,'cat','cat',settings,settings.generation)
  jobs.launch(job,'mock',()=>{},{signal:new AbortController().signal,run:async()=>({prompt:'cat',negativePrompt:''}),beforeSubmit:async()=>{throw Error('画图设置已更改')}})
  await vi.waitFor(()=>expect(job.phase).toBe('failed'))
  expect(fetcher).not.toHaveBeenCalled()
  await jobs.dispose()
})

it('migrates an old known task, keeps an unknown submission inert and recovers only the frozen backend', async () => {
  const dir = temp()
  const previous = { ...owner, id: 'known', role: 'cat', generation: 'old', proxy: '', ratio: '2:3', phase: 'polling', remoteId: 'owned' }
  const unknown = { ...previous, id: 'unknown', phase: 'submitting', remoteId: undefined }
  writeFileSync(join(dir, 'image-jobs.json'), JSON.stringify({ version: 1, jobs: [previous, unknown] }))
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({
    id: 'owned', status: 'failed', error: { code: 'mock', message: 'render queue was stopped' },
  }))
  const jobs = new ImageJobs(dir, { imageLimits: { maxImageBytes: 100 } } as never, { warn: vi.fn(), network: (_proxy, run) => run(fetcher) })
  const [known, uncertain] = jobs.forSession(owner.session)
  expect(known).toMatchObject({ phase: 'paused', backend: 'hamubox', remoteId: 'owned' })
  expect(uncertain).toMatchObject({ phase: 'unknown', backend: 'hamubox' })
  expect(jobs.launch(uncertain!, 'mock', () => {})).toBe(false)
  expect(jobs.launch(known!, 'mock', () => {})).toBe(true)
  await vi.waitFor(() => expect(known).toMatchObject({ phase: 'failed', error: '画图任务失败：服务端将任务标记为失败，未提供具体错误码' }))
  expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://api.hamubox.com/v1/image/generations/owned', expect.objectContaining({ method: 'GET' }))
  await jobs.dispose()
})

it('uses a frozen ComfyUI workflow for submission and writes only the polling address', async () => {
  const dir = temp()
  const file = join(dir, 'image-jobs.json')
  const settings = defaults()
  settings.backend = 'comfyui'
  const workflow = { p: { class_type: 'Text', inputs: { text: 'original', other: 'frozen' } } }
  settings.comfyui.workflow = workflow
  settings.comfyui.positive = 'p'
  writeFileSync(file, JSON.stringify({ version: 1, jobs: [{ ...owner, id: 'legacy', session: 'old', backend: 'comfyui',
    role: 'cat', phase: 'ready', generation: 'old', comfy: settings.comfyui }] }))

  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => init?.method === 'POST'
    ? Response.json({ prompt_id: 'owned' })
    : Response.json({ owned: { status: { completed: true } } }))
  const jobs = new ImageJobs(dir, { imageLimits: { maxImageBytes: 100 } } as never, { warn: vi.fn(), network: (_proxy, run) => run(fetcher) })
  try {
    const { job } = jobs.create(owner, 'cat', 'cat', settings, settings.comfyui.generation)
    const addresses = () => JSON.parse(readFileSync(file, 'utf8')).jobs.map((saved: { comfy: unknown }) => saved.comfy)
    expect(addresses()).toEqual([{ baseUrl: settings.comfyui.baseUrl }, { baseUrl: settings.comfyui.baseUrl }])
    workflow.p.inputs.other = 'changed after task creation'
    jobs.launch(job, '', () => {}, {
      signal: new AbortController().signal, run: async () => ({ prompt: 'cat', negativePrompt: '' }), beforeSubmit: async () => {},
    })
    await vi.waitFor(() => expect(job.error).toBe('任务查询失败：ComfyUI 工作流没有图片输出'))
    expect(job.phase).toBe('failed')
    expect(JSON.parse(fetcher.mock.calls[0]![1]!.body as string).prompt.p.inputs).toEqual({ text: 'cat', other: 'frozen' })
    expect(addresses()).toEqual([{ baseUrl: settings.comfyui.baseUrl }, { baseUrl: settings.comfyui.baseUrl }])
  } finally {
    await jobs.dispose()
  }
})

it('pauses a ComfyUI task on a history 502 and offers recovery by the original ID', async () => {
  const dir = temp()
  const generation = 'same-connection'
  const baseUrl = 'http://127.0.0.1:8188'
  writeFileSync(join(dir, 'image-jobs.json'), JSON.stringify({ version: 1, jobs: [{ ...owner, id: 'known', backend: 'comfyui',
    role: 'cat', phase: 'paused', generation, proxy: 'direct', remoteId: 'owned', comfy: { baseUrl } }] }))
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 502 }))
  const jobs = new ImageJobs(dir, { imageLimits: { maxImageBytes: 100 } } as never, { warn: vi.fn(), network: (_proxy, run) => run(fetcher) })
  try {
    const [job] = jobs.forSession(owner.session)
    expect(jobs.launch(job!, '', () => {})).toBe(true)
    await vi.waitFor(() => expect(jobs.view(job!, generation)).toMatchObject({
      status: 'paused', canResume: true, error: '画图暂未完成（原因：任务查询失败：ComfyUI 请求失败（502）），可继续查询。',
    }))
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(`${baseUrl}/history/owned`, expect.objectContaining({ redirect: 'error' }))
  } finally {
    await jobs.dispose()
  }
})

it('ignores local legacy mode values and saves the active settings without a mode', async () => {
  const configured = {
    ...defaults(),
    enabled: true,
    backend: 'novelai',
    proxy: 'direct',
    promptStyle: 'tags',
    prompts: { optimizer: '{"prompt":"custom"}' },
    hamubox: {
      model: anima, resolution: '1536p', queue: 'default', tuning: { [anima]: { steps: 32, cfg: 6 } },
    },
  }
  const { request, home, runtime, available } = settingsFixture(dir => {
    mkdirSync(join(dir, 'qqbot'))
    writeFileSync(join(dir, 'qqbot', 'image-connection.json'), JSON.stringify({ ...configured, mode: 'simple' }))
  })
  const file = join(home, 'qqbot', 'image-connection.json')
  const warn = vi.fn()
  expect(loadSettings(file, warn)).toEqual(configured)
  writeFileSync(file, JSON.stringify({ ...configured, mode: { invalid: true } }))
  expect(loadSettings(file, warn)).toEqual(configured)
  expect(warn).not.toHaveBeenCalled()
  expect(JSON.parse(readFileSync(file, 'utf8'))).toHaveProperty('mode')
  expect(await (await request()).json()).toMatchObject({
    backend: 'novelai', proxy: 'direct', promptStyle: 'tags', hamubox: configured.hamubox,
  })
  expect(runtime.prompts().optimizer).toBe(configured.prompts.optimizer)

  const saved = await request({ action: 'save', ratio: '16:9', token: 'mock-novelai' })
  expect(saved.status).toBe(200)
  expect(await saved.json()).not.toHaveProperty('mode')
  expect(await available()).toBe(true)
  expect(JSON.parse(readFileSync(file, 'utf8'))).not.toHaveProperty('mode')
  expect(loadSettings(file, warn)).toMatchObject({ backend: 'novelai', ratio: '16:9', hamubox: configured.hamubox })
})

it('builds all image guide routes safely and extracts Civitai search queries', () => {
  const hamu = imageGuidePrompt('hamubox')
  expect(hamu).toContain('https://api.hamubox.com/sign-up?aff=x7Tc')
  expect(hamu).toContain('https://api.hamubox.com/keys')
  expect(hamu).toContain('default（1x 倍率）')
  expect(imageGuidePrompt('novelai')).toContain('NovelAI 官网')
  expect(imageGuidePrompt('openai-images')).toContain('OpenAI 图片接口')
  expect(imageGuidePrompt('comfyui')).toContain('Export (API)')
  for (const route of ['hamubox', 'novelai', 'openai-images', 'comfyui'] as const) {
    expect(imageGuidePrompt(route)).toContain('服务与参数')
    expect(imageGuidePrompt(route)).toContain('角色与 LoRA')
    expect(imageGuidePrompt(route)).not.toMatch(/简单模式|自定义模式|切到“自定义”/)
  }

  expect(extractSearchQuery('https://civitai.com/models/12345/deepseek-whale-girl?modelVersionId=99')).toBe('deepseek whale girl')
  expect(extractSearchQuery('https://civitai.com/models/98765')).toBe('98765')
  expect(extractSearchQuery('  blue_hair  ')).toBe('blue_hair')
  const filename = '  dafeiyu_anima_v4.SAFETENSORS  '
  expect(normalizeModelSearchQuery(extractSearchQuery(filename))).toBe('dafeiyu_anima_v4')
  expect(normalizeModelSearchQuery(extractSearchQuery(' .safetensors '))).toBe('')
  expect(normalizeModelSearchQuery(extractSearchQuery('a.safetensors.example'))).toBe('a.safetensors.example')
  expect(pastedSearchQuery(filename)).toBeUndefined()
  expect(pastedSearchQuery('https://civitai.com/models/12345/deepseek-whale-girl')).toBe('deepseek whale girl')
})
