import { describe, it, expect, vi, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ZipWriter, Uint8ArrayWriter, Uint8ArrayReader } from '@zip.js/zip.js'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { novelImage } from '../src/image-generation/novelai.ts'
import { submitComfy,pollComfy,parseWorkflow } from '../src/image-generation/comfyui.ts'
import { imageResponseReason } from '../src/image-generation/network.ts'
import { relayImage } from '../src/image-generation/relay.ts'
import { searchLoras, applyLoras, hamuboxForJob, fetchModelThumb } from '../src/image-generation/hamubox-lora.ts'
import { readHamuBox, resultUrl, submitHamuBox } from '../src/image-generation/hamubox.ts'
import { optimizeWithHost, OPTIMIZER_TEMPLATE } from '../src/image-generation/rewrite.ts'
import { ImageJobs } from '../src/image-generation/jobs.ts'
import { FLEX_MODELS, type HamuLora } from '../src/image-generation/types.ts'
import { initializeDefaultConfiguration } from '../src/defaults.ts'
import { SessionBindings } from '../src/bindings.ts'
import { writeJson } from '../src/storage.ts'
import { loadSettings, defaults } from '../src/image-generation/settings.ts'
import type { ImageInput } from '../src/image-generation/context.ts'
import { APPEARANCE_REQUIRED_MESSAGE, apply as mountImageTool, IMAGE_TOOL, refreshImageTools, imageRuntimes, toolDeclaration, type ImageRuntime } from '../src/image-generation/tool.ts'
import { installImageGeneration, TurnImages } from '../src/client/image-tail.tsx'
import { UiState } from '../src/client/ui-state.ts'

const hooks = vi.hoisted(() => ({ effects: [] as (() => void)[] }))
vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useEffect: (effect: () => void) => { hooks.effects.push(effect) },
  useState: (value: unknown) => [value, vi.fn()],
  useRef: (current: unknown) => ({ current }),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
  useMemo: (create: () => unknown) => create(),
}))
const dirs: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  hooks.effects.length = 0
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK3sAAAAASUVORK5CYII=', 'base64')
const input: ImageInput = { request: '画一只猫', sceneHint: '窗边的猫', recentMessages: [{ role: 'user', text: '画一只猫' }],
  character: { name: '测试角色', appearance: '灰色外套' } }
const signal = () => AbortSignal.timeout(3000)

const connection = { baseUrl: 'http://localhost:8188', model: 'nai-diffusion-4-full', size: '1024x1024', proxy: '' }

it('RC1 按 Agent 同步更新工具，Native 读取本步快照，PTC 只声明本地绑定', async () => {
  let enabled = false
  const content = {}
  const tools = new Map<string, { name: string; execute: Function }>()
  const agent = { ctx: { tools: { register(tool: { name: string; execute: Function }) {
    tools.set(tool.name, tool)
    return () => tools.delete(tool.name)
  } } } }
  const agents = { list: () => [agent] }
  const agentPresets = { composedPreset: () => 'qqbot' }
  const cleanup: (() => void)[] = []
  const start = vi.fn()
  imageRuntimes.set(content, {
    prompts: () => ({} as ReturnType<ImageRuntime['prompts']>), visible: () => enabled, available: async () => enabled, start,
  })
  mountImageTool({
    tools: {}, agents, agentPresets, qqbot: { content }, on: vi.fn(), effect: (run: () => () => void) => cleanup.push(run()),
    get: (name: string) => name === 'agents' ? agents : agentPresets,
  } as never)
  const declaration = (declarations: unknown[]) => toolDeclaration({ agent, scope: agent, toolStep: { agent, declarations } } as never)
  expect(tools.size).toBe(0)
  enabled = true
  refreshImageTools(content)
  const tool = tools.get(IMAGE_TOOL)!
  expect(declaration([tool])).toContain(IMAGE_TOOL)
  expect(declaration([])).toBe('')
  expect(declaration([{ name: 'run_code' }])).toContain(IMAGE_TOOL)
  enabled = false
  refreshImageTools(content)
  expect(tools.size).toBe(0)
  expect(declaration([{ name: 'run_code' }])).toBe('')
  await expect(tool.execute({ prompt: '猫' }, { agent, signal: signal() })).rejects.toThrow()
  expect(start).not.toHaveBeenCalled()
  cleanup.reverse().forEach(stop => stop())
  imageRuntimes.delete(content)
})

it('keeps the standard preset tool registry, prompt and turn tail free of image generation', () => {
  const register = vi.fn()
  const standard = { ctx: { tools: { register } }, session: {} }
  const agents = { list: () => [standard] }
  const agentPresets = { composedPreset: () => 'standard' }
  mountImageTool({
    tools: { resolve: vi.fn() }, agents, agentPresets, on: vi.fn(), effect: vi.fn(),
    get: (name: string) => name === 'agents' ? agents : name === 'agentPresets' ? agentPresets : undefined,
  } as never)
  expect(register).not.toHaveBeenCalled()
  expect(toolDeclaration({ agent: standard, toolSet: { view: () => new Map() } } as never)).not.toContain(IMAGE_TOOL)
  const slot = vi.fn()
  const retain = vi.fn()
  installImageGeneration({
    slots: { inject: (_name: string, mount: () => void) => mount(), register: slot },
    sessions: { retain }, effect: vi.fn(),
  } as never, { isQqbot: () => false, subscribe: () => () => {} })
  const tail = slot.mock.calls[0]![1]
  expect(tail({ sessionId: 'standard', turn: { turn: 1, start: { seq: 0 } } })).toBeNull()
  expect(retain).not.toHaveBeenCalled()
})

function renderTree(node: unknown): string {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(renderTree).join('')
  const element = node as { type: unknown; props?: Record<string, unknown> }
  if (typeof element.type === 'function') return renderTree((element.type as (p: unknown) => unknown)(element.props))
  if (typeof element.type === 'string') {
    const props = element.props ?? {}
    const attrs = Object.entries(props)
      .filter(([key, value]) => key !== 'children' && value !== undefined && value !== false && typeof value !== 'function' && typeof value !== 'object')
      .map(([key, value]) => ` ${key === 'className' ? 'class' : key}="${String(value)}"`)
      .join('')
    return `<${element.type}${attrs}>${renderTree(props['children'])}</${element.type}>`
  }
  return renderTree(element.props?.['children'])
}

it('projects ratio per backend, hides placeholders until dialogue finishes, and renders QQ image bubbles without duplicating closing turns', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'qqbot-view-test-'))
  dirs.push(dir)
  const owner = { session: 'qq', turn: 1, startSeq: 0, userMessageSeq: 1, userMessageId: 'u1' }
  const hamu = defaults(); hamu.ratio = '16:9'
  const comfy = defaults(); comfy.backend = 'comfyui'; comfy.ratio = '16:9'
  const jobsRepo = new ImageJobs(dir, { imageLimits: { maxImageBytes: 100 } } as never, { warn: vi.fn() })
  expect(jobsRepo.view(jobsRepo.create(owner, '猫猫', 'cat', hamu, hamu.generation).job, hamu.generation).ratio).toBe('16:9')
  const owner2 = { session: 'qq2', turn: 1, startSeq: 0, userMessageSeq: 1, userMessageId: 'u2' }
  expect(jobsRepo.view(jobsRepo.create(owner2, '猫猫', 'cat', comfy, comfy.comfyui.generation).job, comfy.comfyui.generation)).not.toHaveProperty('ratio')
  await jobsRepo.dispose()

  const row = { id: 'job-1', turn: 1, startSeq: 0, role: '猫猫', ratio: '2:3' }
  const fetchMock = vi.fn(async () => Response.json({ jobs: [{ ...row, status: 'generating' }] }))
  vi.stubGlobal('fetch', fetchMock)
  const slot = vi.fn()
  const ui = new UiState()
  vi.spyOn(ui, 'roleAt').mockReturnValue(null)
  const store = installImageGeneration({
    slots: { inject: (_name: string, mount: () => void) => mount(), register: slot },
    sessions: { retain: () => ({ ready: Promise.resolve(), release: vi.fn(), binding: { eventSource: { subscribe: () => () => {}, getSnapshot: () => ({}) } } }) },
    effect: vi.fn(),
  } as never, { isQqbot: id => id === 'qq', subscribe: () => () => {} }, ui)
  const tail = slot.mock.calls[0]![1] as (props: unknown) => unknown

  expect(renderTree(TurnImages({ store, sessionId: 'qq', turn: 1, startSeq: 0, seq: 2, visible: false }))).toBe('')
  const state = store.get('qq')!
  const stop = state.subscribe(() => {})
  try {
    await vi.waitFor(() => expect(state.getSnapshot()).toHaveLength(1))
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(renderTree(TurnImages({ store, sessionId: 'qq', turn: 1, startSeq: 0, seq: 2, visible: false }))).toBe('')

    const visibleHtml = renderTree(TurnImages({ store, sessionId: 'qq', turn: 1, startSeq: 0, seq: 2, visible: true }))
    expect(visibleHtml).toContain('data-qqbot-image-bubble=""')
    expect(visibleHtml).toContain('qqbot-image-placeholder')
    expect(visibleHtml).toContain('图片生成中…')
    expect(visibleHtml).not.toContain('正在生成图片…')

    expect(tail({ sessionId: 'qq', seq: 2, turn: { turn: 1, start: { seq: 0 }, data: { get: () => ({ closing: { finalNode: { seq: 2 } } }) } } })).toBeNull()
    const fallbackHtml = renderTree(tail({ sessionId: 'qq', seq: 2, turn: { turn: 1, start: { seq: 0 }, data: { get: () => ({ closing: null }) } } }))
    expect(fallbackHtml).toContain('data-qqbot-reply=""')
    expect(fallbackHtml).toContain('data-qqbot-image-bubble=""')

    const renderBubble = () => renderTree(TurnImages({ store, sessionId: 'qq', turn: 1, startSeq: 0, seq: 2, visible: true, ui }))
    const update = async (job: object) => {
      fetchMock.mockResolvedValueOnce(Response.json({ jobs: [{ ...row, ...job }] }))
      const previous = state.getSnapshot()
      state.refresh()
      await vi.waitFor(() => expect(state.getSnapshot()).not.toBe(previous))
    }
    await update({ status: 'failed', error: 'generation account concurrency is exhausted', canRegenerate: true })
    expect(renderBubble()).toContain('generation account concurrency is exhausted')
    expect(renderBubble()).toContain('重试')
    await update({ status: 'ready', submittedPrompt: 'cat, ink' })
    expect(renderBubble()).not.toContain('复制提示词')
    ui.adopt({ settings: { ...ui.settings, hideImagePromptCopy: false }, avatars: {} })
    expect(renderBubble()).toContain('复制提示词')
    expect(renderTree(tail({ sessionId: 'qq', seq: 2, turn: { turn: 1, start: { seq: 0 }, data: { get: () => ({ closing: null }) } } })))
      .toContain('复制提示词')
    await update({ status: 'ready' })
    expect(renderBubble()).not.toContain('复制提示词')
  } finally {
    stop()
  }
})

describe('NovelAI official JSON and ZIP contracts', () => {
  it('maps prompt and negative prompt to v4 fields and receives JSON', async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ images: [{ image: png.toString('base64') }] }, { status: 201 }))
    expect((await novelImage(connection.model,[832,1216], 'cat', 'blur', 'token', signal(), 1024, fetcher)).data).toEqual(png)
    const init = fetcher.mock.calls[0]![1]
    expect(init.headers.accept).toBe('application/json')
    expect(JSON.parse(init.body).parameters).toMatchObject({ width:832,height:1216,n_samples: 1, v4_prompt: { caption: { base_caption: 'cat' } }, v4_negative_prompt: { caption: { base_caption: 'blur' } } })
  })
  it('reads ZIP image bytes without extracting a path', async () => {
    const zip = new ZipWriter(new Uint8ArrayWriter(), { useWebWorkers: false })
    await zip.add('image.png', new Uint8ArrayReader(png))
    const bytes = await zip.close()
    const fetcher = vi.fn().mockResolvedValue(new Response(bytes, { status: 201, headers: { 'content-type': 'application/zip' } }))
    expect(Buffer.from((await novelImage(connection.model,[832,1216], 'cat', '', 'token', signal(), 1024, fetcher)).data)).toEqual(png)
  })
})
describe('ComfyUI ownership and recovery', () => {
  const comfy = { workflow: { p: { class_type: 'CLIPTextEncode', inputs: { text: 'original', clip: ['1', 0] } }, n: { class_type: 'CLIPTextEncode', inputs: { text: 'negative', noise_seed: -1 } } }, positive: 'p', negative: 'n' }
  it('changes only selected text inputs, saves task id and fetches output', async () => {
    expect(()=>parseWorkflow({nodes:[],links:[]})).toThrow('界面格式')
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ prompt_id: 'own' }))
      .mockResolvedValueOnce(Response.json({ own: { outputs: { node: { images: [{ filename: 'one.png', subfolder: '', type: 'output' }] } } } }))
      .mockResolvedValueOnce(new Response(png))
    const workflow={...comfy.workflow,l:{class_type:'LoraLoader',inputs:{strength_model:1,strength_clip:['2',0]}},
      m:{class_type:'LoraLoaderModelOnly',inputs:{strength_model:1}}}
    const id=await submitComfy({...connection,...comfy,workflow,loraOverrides:{l:{enabled:true,strength_model:0.7},m:{enabled:false}},randomSeed:true},'cat','blur',signal(),fetcher)
    expect(id).toBe('own')
    const submitted=JSON.parse(fetcher.mock.calls[0]![1].body).prompt
    expect(submitted.l.inputs).toEqual({strength_model:0.7,strength_clip:['2',0]})
    expect(submitted.m.inputs).toEqual({strength_model:0})
    expect(workflow.m.inputs.strength_model).toBe(1)
    expect((await pollComfy(connection.baseUrl,id,signal(),1024,fetcher,()=>{})).data).toEqual(png)
    expect(JSON.parse(fetcher.mock.calls[0]![1].body).prompt.p.inputs).toEqual({ text: 'cat', clip: ['1', 0] })
    expect(JSON.parse(fetcher.mock.calls[0]![1].body).prompt.n.inputs.noise_seed).toBeGreaterThanOrEqual(0)
    expect(comfy.workflow.n.inputs.noise_seed).toBe(-1)
    expect(comfy.workflow.p.inputs.text).toBe('original')
    expect(fetcher.mock.calls.every(c => !c[0].includes('interrupt'))).toBe(true)
  })
  it('recovery queries the known task without POST', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ saved: { outputs: { n: { images: [{ filename: 'x.png' }] } } } })).mockResolvedValueOnce(new Response(png))
    await pollComfy(connection.baseUrl,'saved',signal(),1024,fetcher,vi.fn())
    expect(fetcher.mock.calls.every(c => c[1]?.method !== 'POST')).toBe(true)
  })
  it('abort never interrupts someone else in a shared queue', async () => {
    const controller = new AbortController(); controller.abort()
    const fetcher = vi.fn()
    await expect(pollComfy(connection.baseUrl,'saved',controller.signal,1024,fetcher,vi.fn())).rejects.toThrow()
    expect(fetcher).not.toHaveBeenCalled()
  })
})

it('captures the triggering request route once and dispatches one prepared rewrite using only visible text', async () => {
  const stream = vi.fn(async function* (_options: GenerateOptions): AsyncGenerator<StreamChunk> {
    yield { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'private reasoning' } }
    yield { type: 'block-end', index: 1, block: { type: 'text', text: '  ```json\r\n{"prompt":"cat",' } }
    yield { type: 'block-end', index: 2, block: { type: 'text', text: '"negativePrompt":"blur"}\r\n```  ' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })
  const direct = vi.fn()
  const prepareCall = vi.fn<NonNullable<Parameters<typeof optimizeWithHost>[0]['prepareCall']>>()
    .mockImplementation(async (config, _signal, configure) => ({
      config: { ...config, ...configure?.({ maxTokens: config.maxTokens! }, {
        id: 'trigger-model', provider: 'trigger-provider', name: 'Mock',
        reasoning: { efforts: [{ id: 'off' as never, name: 'Off' }] },
      }) },
      stream,
    }))
  const config = { provider: 'trigger-provider', model: 'trigger-model' }
  const requestHeader = vi.fn(() => ({ config }))
  const start = vi.fn<ImageRuntime['start']>().mockImplementation(async (_agent, _prompt, abort, route) => {
    config.model = 'next-model'
    expect(await optimizeWithHost({ prepareCall, stream: direct }, route, input, abort))
      .toEqual({ prompt: 'cat', negativePrompt: 'blur' })
    return { status: 'accepted' }
  })
  const active = new Set<string>()
  const dispose = vi.fn(() => active.delete(IMAGE_TOOL))
  const register = vi.fn((_definition: { execute: Function; description: string }) => {
    expect(active.has(IMAGE_TOOL)).toBe(false)
    active.add(IMAGE_TOOL)
    return dispose
  })
  const cleanup: (() => void)[] = []
  const prompts = { optimizer: '', appearanceRefine: '', appearanceRequired: '动态缺外观', toolDescription: '说明', toolParamDescription: '参数' }
  const content = {}
  const agent = { ctx: { tools: { register } }, session: { requestHeader } }
  const agents = { list: () => [agent] }
  const agentPresets = { composedPreset: () => 'qqbot' }
  imageRuntimes.set(content, { prompts: () => prompts, visible: () => true, available: async () => true, start })
  mountImageTool({
    tools: { resolve: vi.fn() }, agents, agentPresets, qqbot: { content }, on: vi.fn(), effect: (run: () => () => void) => cleanup.push(run()),
    get: (name: string) => name === 'agents' ? agents : name === 'agentPresets' ? agentPresets : undefined,
  } as never)
  const abort = signal()
  prompts.toolDescription = '新工具说明'
  refreshImageTools(content)
  expect(dispose).toHaveBeenCalledOnce()
  const definition = register.mock.lastCall![0]
  expect(definition.description).toBe('新工具说明')
  expect(await definition.execute({ prompt: 'cat' }, { agent, signal: abort })).toEqual({ status: 'accepted' })
  expect(requestHeader).toHaveBeenCalledOnce()
  expect(prepareCall).toHaveBeenCalledOnce()
  expect(stream).toHaveBeenCalledExactlyOnceWith({
    provider: 'trigger-provider', model: 'trigger-model', maxTokens: 4096, reasoningEffort: 'off',
    system: OPTIMIZER_TEMPLATE, messages: [{ role: 'user', content: [{ type: 'text', text: JSON.stringify(input) }] }], signal: abort,
  })
  expect(direct).not.toHaveBeenCalled()

  const absent = { status: 'appearance_required' as const, message: prompts.appearanceRequired }
  start.mockResolvedValue(absent)
  const deferContext = vi.fn()
  expect(await definition.execute({ prompt: 'cat' }, { agent, signal: abort, deferContext })).toEqual(absent)
  expect(deferContext).not.toHaveBeenCalled()
  await definition.execute({ prompt: 'cat' }, { agent, signal: abort, parent: {}, deferContext })
  expect(deferContext).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    content: [{ type: 'text', text: absent.message }],
  }))
  cleanup.reverse().forEach(stop => stop())
  expect(active.size).toBe(0)
  imageRuntimes.delete(content)
})

it('maps relay requests and reads bounded base64 or host-allowed images without forwarding credentials',async()=>{
  const config={baseUrl:'https://relay.example.com',model:'photo',size:null,downloadHost:'cdn.example.com',proxy:'direct'}
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({data:[{b64_json:png.toString('base64')}]}))
  expect((await relayImage(config,'cat','relay-only',signal(),128,fetcher)).data).toEqual(png)
  expect(fetcher.mock.calls[0]![0]).toBe('https://relay.example.com/v1/images/generations')
  expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toEqual({model:'photo',prompt:'cat',n:1})
  fetcher.mockResolvedValueOnce(Response.json({data:[{url:'https://cdn.example.com/file'}]})).mockResolvedValueOnce(new Response(png))
  await relayImage({...config,baseUrl:config.baseUrl+'/v1',size:[512,768]},'cat','key',signal(),128,fetcher)
  expect(fetcher.mock.calls[1]![0]).toBe(fetcher.mock.calls[0]![0])
  expect(JSON.parse(fetcher.mock.calls[1]![1].body).size).toBe('512x768')
  expect(fetcher.mock.calls[2]![1]).toMatchObject({method:'GET',redirect:'error',credentials:'omit'})
  expect(fetcher.mock.calls[2]![1].headers).toBeUndefined()
  fetcher.mockResolvedValueOnce(new Response(null,{status:502}))
  await expect(relayImage(config,'cat','key',signal(),128,fetcher)).rejects.toMatchObject({terminal:false,message:'中转站请求失败（HTTP 502）'})
  fetcher.mockResolvedValueOnce(Response.json({data:[{url:'https://cdn.example.com/file'}]})).mockResolvedValueOnce(new Response(null,{status:404}))
  await expect(relayImage(config,'cat','key',signal(),128,fetcher)).rejects.toMatchObject({terminal:true,message:'图片下载失败（404）'})
  for(const row of [{url:'https://other.example.com/file'},{url:'https://127.0.0.1/file'},{b64_json:'!!!'},{b64_json:'A'.repeat(512)}]){
    fetcher.mockResolvedValueOnce(Response.json({data:[row]}))
    await expect(relayImage(config,'cat','key',signal(),128,fetcher)).rejects.toThrow()
  }
  for(const response of [new Response(null,{status:302}),new Response(png,{headers:{'content-type':'image/jpeg'}}),new Response(new Uint8Array(256))]){
    fetcher.mockResolvedValueOnce(Response.json({data:[{url:'https://cdn.example.com/a'}]})).mockResolvedValueOnce(response)
    await expect(relayImage(config,'cat','key',signal(),128,fetcher)).rejects.toThrow()
  }
  const calls=fetcher.mock.calls.length
  await expect(relayImage({...config,model:'nai-diffusion-5-full'},'cat','key',signal(),128,fetcher)).rejects.toThrow('NovelAI 模型')
  expect(fetcher).toHaveBeenCalledTimes(calls)
})

it('recognizes legacy image diagnostics without allowing arbitrary error text', () => {
  expect(imageResponseReason(new Error('生图服务请求失败（503）'))).toBe('画图服务请求失败（503）')
  expect(imageResponseReason(new Error('生图设置已更改'))).toBe('画图设置已更改')
  expect(imageResponseReason(new Error('画图设置已更改'))).toBe('画图设置已更改')
  expect(imageResponseReason(new Error('生图设置已更改: private details'))).toBeUndefined()
})

describe('HamuBox async image contract', () => {
  it('normalizes directory queries and omits q from requests without a keyword', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ data: [] }))
    for (const word of ['', '   ', ' .safetensors ', '  dafeiyu_anima_v4.SAFETENSORS  ', '  blue_hair  ', 'a.safetensors.safetensors']) {
      await searchLoras('anima-flex-v1', word, 1, 'test', signal(), fetcher)
    }
    expect(fetcher.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('q')))
      .toEqual([null, null, null, 'dafeiyu_anima_v4', 'blue_hair', 'a.safetensors'])
  })
  it('reports catalog failures without disclosing response text or credentials', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const search = (type = 'lora') => searchLoras('anima-flex-v1', '', 1, 'test-key', signal(), fetcher, type)
    fetcher.mockResolvedValueOnce(Response.json({ error: { code: 'catalog_busy' } }, { status: 503 }))
    await expect(search()).rejects.toMatchObject({ message: 'HamuBox 模型目录暂时繁忙（HTTP 503 / catalog_busy），请稍后重试。' })
    fetcher.mockResolvedValueOnce(Response.json({ code: 'catalog_unavailable' }, { status: 503 }))
    await expect(search()).rejects.toMatchObject({ message: 'HamuBox 模型目录暂不可用（HTTP 503 / catalog_unavailable），请稍后重试。' })
    fetcher.mockResolvedValueOnce(Response.json({ error: { code: 'invalid_request', message: 'test-key secret' } }, { status: 400 }))
    await expect(search('diffusion_model')).rejects.toMatchObject({ message: '暂时无法读取 HamuBox 底模列表（HTTP 400，invalid_request）。' })
    for (const body of [JSON.stringify({ code: 'test-key' }), JSON.stringify({ code: 'sk-secret' }), '<html>test-key</html>', 'x'.repeat(4097)]) {
      fetcher.mockResolvedValueOnce(new Response(body, { status: 500 }))
      await expect(search()).rejects.toMatchObject({ message: '暂时无法读取 HamuBox LoRA 列表（HTTP 500）。' })
    }
  })
  it('preserves timeout, abort and authorization outcomes alongside safe network diagnostics', async () => {
    const fetcher = vi.fn<typeof fetch>()
    const controller = new AbortController()
    const search = () => searchLoras('anima-flex-v1', '', 1, 'test-key', controller.signal, fetcher)
    fetcher.mockRejectedValueOnce(new TypeError('test-key', { cause: Object.assign(new Error('private'), { code: 'ECONNRESET' }) }))
    await expect(search()).rejects.toMatchObject({ message: '无法连接 HamuBox，请检查网络或代理设置（ECONNRESET）。' })
    fetcher.mockRejectedValueOnce(new DOMException('private', 'TimeoutError'))
    await expect(search()).rejects.toMatchObject({ message: 'HamuBox LoRA 搜索超时，请重试。' })
    for (const status of [401, 403]) {
      fetcher.mockResolvedValueOnce(new Response(null, { status }))
      await expect(search()).rejects.toMatchObject({ message: 'HamuBox API Key 无效或无权限。' })
    }
    fetcher.mockResolvedValueOnce(new Response(null, { status: 429 }))
    await expect(search()).rejects.toMatchObject({ message: 'HamuBox LoRA 搜索过于频繁，请稍后重试。' })
    controller.abort()
    fetcher.mockRejectedValueOnce(new TypeError('cancelled'))
    await expect(search()).rejects.toBe(controller.signal.reason)
  })
  it('looks up a pasted file ID first and falls back to a tagged search on a miss or type mismatch', async () => {
    const id = 'mf_0123456789abcdef'
    const origin = 'https://api.hamubox.com'
    const path = `/data/workflow-model-files/${id}/thumb`
    const row = { id, source: 'cloud', type: 'lora', name: 'Ink', selectable: true, thumbnail_url: origin + path }
    const fetcher = vi.fn<typeof fetch>()
    fetcher.mockResolvedValueOnce(Response.json(row))
    const find = () => searchLoras('anima-flex-v1', `See ${origin}${path}`, 1, 'test', signal(), fetcher, 'lora', ['style'])
    expect(await find()).toMatchObject({ items: [{ id, thumbnailUrl: `/api/qqbot/image-settings/thumb?id=${id}` }], more: false })
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(origin + '/v1/workflow/model-files/' + id,
      expect.objectContaining({ headers: { authorization: 'Bearer test' }, redirect: 'error' }))
    for (const miss of [new Response(null, { status: 404 }), Response.json({ ...row, type: 'checkpoint' })]) {
      fetcher.mockResolvedValueOnce(miss).mockResolvedValueOnce(Response.json({ data: [{ ...row, thumbnail_url: 'http://127.0.0.1/private' }] }))
      expect((await find()).items[0]).not.toHaveProperty('thumbnailUrl')
      expect(new URL(String(fetcher.mock.lastCall?.[0])).searchParams.getAll('tags')).toEqual(['style'])
    }
  })
  it('serves only bounded raster thumbnails from the fixed HamuBox path', async () => {
    const id = 'mf_0123456789abcdef'
    const fetcher = vi.fn<typeof fetch>()
    const thumb = (input: string) => fetchModelThumb(input, 'test', signal(), fetcher)
    expect((await thumb('http://127.0.0.1/')).status).toBe(404)
    expect(fetcher).not.toHaveBeenCalled()
    fetcher.mockResolvedValueOnce(new Response(Uint8Array.from([137,80,78,71,13,10,26,10])))
    const response = await thumb(id)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('cache-control')).toBe('private, max-age=300')
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(`https://api.hamubox.com/data/workflow-model-files/${id}/thumb`,
      expect.objectContaining({ headers: { authorization: 'Bearer test' }, redirect: 'error' }))
    fetcher.mockResolvedValueOnce(new Response('<svg/>')).mockResolvedValueOnce(new Response(new Uint8Array(2 * 1024 * 1024 + 1)))
    await expect(thumb(id)).rejects.toThrow('服务未返回可识别的图片')
    await expect(thumb(id)).rejects.toThrow('图片响应过大')
  })
  it('projects paged LoRAs and applies only enabled triggers to the final positive prompt', async () => {
    const id='mf_0123456789abcdef'
    const fetcher=vi.fn(async()=>Response.json({data:[{id,source:'cloud',type:'lora',name:'Ink',selectable:true,description:'private',trigger_words:['cat','ink']}],has_more:true}))
    for(const page of [1,2]){
      const res=await searchLoras('anima-flex-v1','Ink',page,'test',signal(),fetcher)
      expect(res.more).toBe(true)
      const row=res.items[0]!
      expect(row).not.toHaveProperty('description')
      const config={model:'anima-flex-v1',resolution:'1024p' as const,loras:{'anima-flex-v1':[row]}}
      expect(applyLoras('dog',config)).toEqual({prompt:'dog, cat, ink',loras:[{id,strength:1}]})
      const placed={...config,loras:{'anima-flex-v1':[{...row,triggers:'ink_girl, ink hair, ink dress'}]}}
      expect(applyLoras('score_7, 1girl, solo, smile. She waves',placed).prompt).toBe('score_7, 1girl, solo, ink_girl, ink hair, ink dress, smile. She waves')
      expect(applyLoras('1girl, ink hair, nurse',placed).prompt).toBe('1girl, ink_girl, ink hair, nurse')
      row.selectable=false
      await expect(submitHamuBox({prompt:'cat',negativePrompt:''},'1:1','test',signal(),fetcher,config)).rejects.toMatchObject({terminal:true,message:'这个 LoRA 目前不可用，移除后才能画图。'})
      expect(fetcher.mock.calls).toHaveLength(page)
      row.enabled=false
      expect(applyLoras('cat',config)).toEqual({prompt:'cat'})
      for(const items of [Array(9).fill(row),[{...row,id:'bad'}],[{...row,strength:Infinity}]]){
        expect(()=>applyLoras('cat',{...config,loras:{'anima-flex-v1':items}})).toThrow()
      }
    }
  })
  it('seeds the first whale submission and preserves explicit removals after restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qqbot-whale-test-'))
    dirs.push(dir)
    const warn = vi.fn()
    initializeDefaultConfiguration(dir, warn)
    const role = SessionBindings.at(dir, warn).defaultRole!
    const file = join(dir, 'image-connection.json')
    const settings = loadSettings(file, warn)
    const fetcher = vi.fn().mockResolvedValue(Response.json({id:'job',status:'queued'}))
    await submitHamuBox({prompt:'1girl',negativePrompt:''},'1:1','mock',signal(),fetcher,hamuboxForJob(settings.hamubox,role))
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toMatchObject({
      base_model:'anima_base',model_file_id:'mf_Gnn6BvgT4UGVNa3O',model_allow_incompatible:true,loras:[{id:'mf_xZzRKnPOle1tbgUL',strength:0.8}],
    })
    settings.hamubox.tuning = {}
    delete settings.hamubox.roleRecipes
    delete settings.appearances[role]
    writeJson(file,settings)
    expect(initializeDefaultConfiguration(dir,warn)).toBe(false)
    const saved = loadSettings(file,warn)
    expect(saved.hamubox.tuning).toEqual({})
    expect(saved.hamubox.roleRecipes).toBeUndefined()
    expect(saved.appearances[role]).toBeUndefined()
  })
  it('submits the frozen Flex tuning and orders character and style tags once', async () => {
    const model = 'anima-flex-v1'
    const file = {id:'mf_0123456789abcdef',name:'A',version:'v1',base:'Anima',compatible:false,selectable:true}
    const tuning = {steps:31,cfg:5.5,sampler:'er_sde',scheduler:'simple'}
    const recipe = { modelFile:file, styleTags:'@style, @STYLE', roleLora:{...file,enabled:true,strength:1,triggers:'character'} }
    const settings = {model,resolution:'1024p' as const,queue:'priority' as const,tuning:{[model]:tuning},
      roleRecipes:{cat:{[model]:recipe}}}
    const snapshot = hamuboxForJob(settings,'cat')
    tuning.steps = 22
    const fetcher = vi.fn().mockResolvedValue(Response.json({id:'job',status:'queued'}))
    await submitHamuBox({prompt:'1girl, @style, character, smile',negativePrompt:''},'1:1','mock',signal(),fetcher,snapshot)
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toMatchObject({model_file_id:file.id,
      model_allow_incompatible:true,steps:31,cfg:5.5,sampler:'er_sde',scheduler:'simple',prompt:'1girl, character, @style, smile'})
  })
  it('combines per-model style and role LoRAs once, keeping only active bindings and their triggers', () => {
    const model = 'anima-flex-v1'
    const role = { id: 'mf_0000000000000001', name: 'role', version: '', base: '', enabled: true,
      selectable: true, compatible: true, strength: 0.8, triggers: 'character, shared' }
    const style = { ...role, id: 'mf_0000000000000002', strength: 0.6, triggers: 'SHARED, ink' }
    const settings = defaults().hamubox
    settings.roleRecipes = { cat: { [model]: {
      baseModel: 'miaomiao_3d_harem', roleLora: role, styleLoras: [style], styleTags: '@anmi, @wlop, INK',
    } } }
    const submit = () => applyLoras('1girl, INK, Character, smile', hamuboxForJob(settings, 'cat'))
    expect(submit()).toEqual({ base_model: 'miaomiao_3d_harem', prompt: '1girl, character, shared, ink, @anmi, @wlop, smile', loras: [
      { id: role.id, strength: 0.8 }, { id: style.id, strength: 0.6 },
    ] })
    style.id = role.id
    expect(submit()).toEqual({ base_model: 'miaomiao_3d_harem', prompt: '1girl, character, @anmi, @wlop, INK, smile', loras: [{ id: role.id, strength: 0.8 }] })
    role.selectable = false
    style.enabled = false
    expect(submit()).toEqual({ base_model: 'miaomiao_3d_harem', prompt: '1girl, @anmi, @wlop, INK, Character, smile' })
  })
  it('fills style triggers without restoring unpicked role triggers', () => {
    const model = 'anima-flex-v1'
    const roleLora: HamuLora = { id: 'mf_0000000000000001', name: 'role', version: '', base: '', enabled: true,
      selectable: true, compatible: true, strength: 0.8, triggers: 'whale_maid, chibi, bob cut, long hair' }
    const styleLora = { ...roleLora, id: 'mf_0000000000000002', triggers: 'ink, cross-hatching (strength:0.8)' }
    const settings = defaults().hamubox
    settings.roleRecipes = { cat: { [model]: { roleLora, styleLoras: [styleLora], styleTags: '@wlop, INK' } } }
    const snapshot = hamuboxForJob(settings, 'cat')
    for (const characterTags of ['whale_maid, long hair', 'long hair']) {
      expect(applyLoras(`1girl, solo, ink, ${characterTags}, smile`, snapshot).prompt)
        .toBe('1girl, solo, whale_maid, long hair, ink, cross-hatching, @wlop, smile')
    }
  })
  it('submits seven ordered styles and one role, preserves artist tags and rejects a ninth LoRA', async () => {
    const model = 'anima-flex-v1'
    const make = (index: number, triggers: string): HamuLora => ({
      id: 'mf_' + String(index).padStart(16, '0'), name: 'LoRA ' + index, version: '', base: '',
      enabled: true, selectable: true, compatible: true, strength: 0.8, triggers,
    })
    const roleLora = make(1, 'character, shared')
    const styleLoras = Array.from({ length: 7 }, (_, index) => make(index + 2, 'SHARED, style' + index))
    const settings = defaults().hamubox
    settings.roleRecipes = { cat: { [model]: { roleLora, styleLoras, styleTags: '@anmi, @wlop, @ANMI' } } }
    const snapshot = hamuboxForJob(settings, 'cat')
    const fetcher = vi.fn().mockResolvedValue(Response.json({ id: 'ok', status: 'queued' }))
    const rewrite = { prompt: '1girl, solo, STYLE0, @ANMI, smiling', negativePrompt: '' }
    await submitHamuBox(rewrite, '1:1', 'mock', signal(), fetcher, snapshot)
    const payload = JSON.parse(fetcher.mock.calls[0]![1].body)
    expect(payload.loras.map(({ id }: { id: string }) => id)).toEqual([roleLora, ...styleLoras].map(row => row.id))
    expect(payload.prompt).toBe('1girl, solo, character, shared, style0, style1, style2, style3, style4, style5, style6, @anmi, @wlop, smiling')
    expect(applyLoras('1girl, smiling', { model, resolution: '1024p', tuning: { [model]: { styleTags: '@anmi' } } }).prompt)
      .toBe('1girl, @anmi, smiling')
    snapshot.loras![model]!.push(make(9, 'overflow'))
    await expect(submitHamuBox(rewrite, '1:1', 'mock', signal(), fetcher, snapshot)).rejects.toThrow('最多选 8 个')
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
  it('sends the frozen queue, resolution and role binding for each Flex model', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qqbot-role-lora-test-'))
    dirs.push(dir)
    const jobs = new ImageJobs(dir, {} as never, { warn: vi.fn() })
    const settings = defaults()
    settings.hamubox.tuning = {}
    const models = FLEX_MODELS
    const roles = ['cat', 'dog']
    const lora = (n: number): HamuLora => ({
      id: 'mf_' + String(n).padStart(16, '0'), name: 'Ink ' + n, version: '', base: '',
      enabled: true, selectable: true, compatible: true, strength: 1, triggers: 'ink_' + n,
    })
    settings.hamubox.roleRecipes = Object.fromEntries(roles.map((role, r) =>
      [role, Object.fromEntries(models.map((model, m) => [model, { roleLora: lora(r * models.length + m + 1) }]))]))
    const capture = (roleId: string, turn: number) => jobs.create(
      { session: 'test', turn, startSeq: turn * 10, userMessageSeq: turn * 10 + 1, userMessageId: String(turn) },
      roleId, roleId, settings, settings.generation,
    ).job.hamubox!
    const frozen = roles.flatMap((role, r) => models.map((model, m) => {
      settings.hamubox.model = model
      if (role === 'dog') {
        settings.hamubox.queue = 'default'
        settings.hamubox.resolution = '1536p'
      }
      return capture(role, r * models.length + m + 1)
    }))
    settings.hamubox.roleRecipes.cat![models[0]!]!.roleLora!.triggers = 'edited while rewriting'
    settings.hamubox.roleRecipes.dog = {}
    settings.hamubox.model = models[0]!
    const unbound = capture('other', frozen.length + 1)

    const submitted: unknown[] = []
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      submitted.push(JSON.parse(String(init?.body)))
      return Response.json({ id: 'job', status: 'queued' })
    })
    for (const [index, snapshot] of [...frozen, unbound].entries()) {
      expect(snapshot).not.toHaveProperty('roleRecipes')
      await submitHamuBox({ prompt: 'cat', negativePrompt: '' }, '1:1', 'mock', signal(), fetcher, snapshot)
      const n = index + 1
      const bound = index < frozen.length
      expect(submitted[index]).toEqual({
        model: bound ? models[index % models.length] : models[0],
        queue: index < models.length ? 'priority' : 'default',
        resolution: index < models.length ? '1024p' : '1536p',
        prompt: bound ? 'cat, ' + lora(n).triggers : 'cat',
        negative_prompt: '', aspect_ratio: '1:1', n: 1,
        base_model: ['anima_base', 'illustrious_xl_v1_0', 'noobai_xl_v1_0'][bound ? index % models.length : 0],
        ...(!(bound && index % models.length !== 0) && {
          model_file_id: 'mf_Gnn6BvgT4UGVNa3O', model_allow_incompatible: true,
        }),
        ...(bound ? { loras: [{ id: lora(n).id, strength: 1 }] } : {}),
      })
    }
  })
  it('posts once, waits between serial GET requests, honors Retry-After and downloads without credentials', async () => {
    const url = 'https://img.hamubox.com/result.png?signature=t'
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({ id: 'h1', status: 'queued' }))
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '7' } }))
      .mockResolvedValueOnce(Response.json({ id: 'h1', status: 'in_progress' }))
      .mockResolvedValueOnce(Response.json({ id: 'h1', status: 'completed', outputs: [{ url, mime_type: 'image/png' }] }))
      .mockResolvedValueOnce(new Response(png, { headers: { 'content-type': 'image/png' } }))
    const accepted = await submitHamuBox({ prompt: 'cat', negativePrompt: 'blur' }, '2:3', 'image-key', signal(), fetcher)
    const wait = vi.fn(async () => {})
    const result = await readHamuBox(accepted.id, 'image-key', signal(), 1024, fetcher, () => {}, accepted, wait as never)
    expect(result.image?.data).toEqual(png)
    const [endpoint, init] = fetcher.mock.calls[0]!
    expect(endpoint).toBe('https://api.hamubox.com/v1/image/generations')
    expect(init.body).toBe('{"model":"anima-flex-v1","prompt":"cat","negative_prompt":"blur","aspect_ratio":"2:3","resolution":"1024p","n":1}')
    expect(JSON.parse(init.body)).toEqual({ model: 'anima-flex-v1', prompt: 'cat', negative_prompt: 'blur',
      aspect_ratio: '2:3', resolution: '1024p', n: 1 })
    expect(fetcher.mock.calls.slice(1, 4).map(([uri, options]) => [uri, options.method, options.headers.authorization]))
      .toEqual(Array(3).fill([endpoint + '/h1', 'GET', 'Bearer image-key']))
    expect(wait.mock.calls.map(([ms]) => ms)).toEqual([5000, 7000, 5000])
    expect(fetcher.mock.calls[4]).toEqual([url, expect.objectContaining({ redirect: 'error' })])
    expect(fetcher.mock.calls[4]?.[1].headers).toBeUndefined()
    for (const model of ['illustrious-flex-v1', 'noobai-flex-v1']) {
      fetcher.mockResolvedValueOnce(Response.json({ id: 'next', status: 'queued' }))
      await submitHamuBox({ prompt: 'cat', negativePrompt: 'blur' }, '3:2', 'image-key', signal(), fetcher, { model, resolution:'1536p' })
      expect(JSON.parse(fetcher.mock.lastCall![1].body)).toEqual({ model, prompt:'cat', negative_prompt:'blur', aspect_ratio:'3:2', resolution:'1536p', n:1 })
    }
  })
  it('rejects unsupported origins, redirects, bytes and inconsistent types before saving', async () => {
    expect(resultUrl('https://hamubox.com:443/a?q=t').href).toBe('https://hamubox.com/a?q=t')
    for (const url of ['https://hamubox.com.evil.test/a?secret=1','https://evilhamubox.com/a?secret=1',
      'http://img.hamubox.com/a?secret=1','https://hamubox.com:444/a?secret=1','https://test:secret@hamubox.com/a?secret=1']) {
      expect(() => resultUrl(url)).toThrow('图片下载地址不受支持')
      expect(() => resultUrl(url)).not.toThrow('secret')
    }
    for (const response of [new Response(png, { status: 302 }), new Response(png, { headers: { 'content-type': 'image/jpeg' } }),
      new Response(new Uint8Array(32)), new Response('fake')]) {
      const fetcher = vi.fn().mockResolvedValueOnce(response)
      await expect(readHamuBox('h1', 'image-key', signal(), 24, fetcher, () => {}, {
        id: 'h1', status: 'completed', mime: 'image/png', url: 'https://hamubox.com/o', errorCode: '',
      })).rejects.toThrow()
    }
  })

  it('bounds and sanitizes HTTP and remote task error details', async () => {
    const key = 'image-secret'
    const submit = (response: Response) => submitHamuBox({ prompt: 'cat', negativePrompt: '' },
      '1:1', key, signal(), async () => response)
    await expect(submit(Response.json({ error: { code: 'bad_size', message: `invalid\0\n size Bearer ${key}` } }, {
      status: 422, headers: { 'Retry-After': '7' },
    }))).rejects.toMatchObject({
      status: 422, code: 'bad_size', retryAfter: 7000,
      detail: '', message: 'HamuBox 请求参数无效（HTTP 422 / bad_size）',
    })
    await expect(submit(Response.json({ detail: 'resolved model version is not published, synchronized, active, and visible on workflow provider' }, { status: 400 }))).rejects.toMatchObject({ message: 'HamuBox 底模或 LoRA 暂不可用（HTTP 400）' })
    for (const html of ['<!DOCTYPE html><title>Bad Gateway</title>', '<html><body>Bad Gateway</body></html>']) {
      await expect(submit(new Response(html, { status: 503 }))).rejects.toMatchObject({ detail: '', message: 'HamuBox 服务暂时不可用（HTTP 503）' })
    }
    await expect(submit(new Response('x'.repeat(65_537), { status: 500 }))).rejects.toMatchObject({ detail: '' })
    await expect(submit(Response.json({ detail: 'x'.repeat(300) }, { status: 500 }))).rejects.toMatchObject({ detail: '' })
    const failed = await readHamuBox('h1', key, signal(), 1024, async () => Response.json({
      id: 'h1', status: 'failed', error: { code: 'quota', message: 'pool\n   exhausted' },
    }), () => {})
    expect(failed).toMatchObject({ failure: 'quota', errorMessage: '' })
  })
})
