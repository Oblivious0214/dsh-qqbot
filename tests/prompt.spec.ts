import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it, onTestFinished } from 'vitest'
import { NO_ROLE } from '../src/bindings.ts'
import * as host from '../src/index.ts'
import * as prompt from '../src/prompt.ts'
import { assembleParts } from '../src/prompt.ts'
import { supportsScopedSections } from '../src/prompt-sections.ts'
import { isolateComputerUse } from '../src/tool-compat.ts'
import { memeRule, SEGMENT_RULE, VOICE_RULE } from '../src/format.ts'
import { SECTION_NAME } from '../src/order.ts'
import { QqbotRegistryStore } from '../src/registry.ts'
import { RuntimeContext } from '../src/runtime-context.ts'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { UserMessage } from '@deepseek-ai/dsh-llm'
import { DEFAULT_VOICE_SETTINGS } from '../src/voice-types.ts'
import { DEFAULT_JAILBREAK } from '../src/presets.ts'

type AssembleInput = { agent?: { id: string }; toolSet?: { view: (scope: unknown) => ReadonlyMap<string, unknown> } }
type Text = string | ((context: AssembleInput) => string)
interface Entry { name: string; order: number; text: Text; required?: boolean; complete?: boolean }

/** 只模拟本插件用到的 systemPrompt.section/context。是 Service，注册随调用方插件释放，和 DSH 一样。 */
class FakeSystemPrompt extends Service {
  readonly sections = new Map<string, Entry>()
  readonly contexts = new Map<string, Entry>()
  constructor(ctx: Context) { super(ctx, 'systemPrompt') }
  section(entry: Entry) { return this.add(this.sections, entry) }
  context(entry: Entry) { return this.add(this.contexts, entry) }
  private add(map: Map<string, Entry>, entry: Entry) {
    return this.ctx.effect(() => {
      if (map.has(entry.name)) throw new Error(`duplicate ${entry.name}`)
      map.set(entry.name, entry)
      return () => { map.delete(entry.name) }
    })
  }
}

/** 按 DSH 的规则排序、求值、去掉空段。agent 对象可以传入，模拟同一个 agent 的多次组装。 */
function render(map: Map<string, Entry>, input: AssembleInput = {}) {
  return [...map.values()]
    .sort((a, b) => a.order - b.order || (a.name < b.name ? -1 : 1))
    .map(entry => ({ name: entry.name, text: typeof entry.text === 'function' ? entry.text(input) : entry.text }))
    .filter(entry => entry.text !== '')
}

/** host 层 qqbot + 预设内提示词插件；viewer 依赖的服务不提供，它不会加载。 */
async function setup(scopedSections = false) {
  const root = new Context()
  onTestFinished(() => root.fiber.dispose())
  await root.plugin(FakeSystemPrompt)
  await root.plugin(host)
  Object.defineProperty(root.qqbot, 'scopedSections', { value: scopedSections })
  const promptFiber = await root.plugin(prompt)
  const systemPrompt = root.get('systemPrompt') as unknown as FakeSystemPrompt
  return {
    root,
    qqbot: root.qqbot,
    systemPrompt,
    sections: (input?: AssembleInput) => render(systemPrompt.sections, input),
    contexts: (input?: AssembleInput) => render(systemPrompt.contexts, input),
    disposePrompt: () => promptFiber.dispose(),
  }
}

/** 以插件身份登记，验证来源记录。 */
async function asPlugin(root: Context, name: string, run: (ctx: Context) => void) {
  await root.plugin({ name, inject: ['qqbot'], apply: (ctx: Context) => { ctx.inject(['qqbot'], run) } })
}

describe('registry', () => {
  it('rejects invalid and duplicate names', () => {
    const store = new QqbotRegistryStore()
    expect(() => store.extension({ name: 'Toy', text: '' })).toThrow(/invalid/)
    store.extension({ name: 'toy', text: 'a' })
    expect(() => store.extension({ name: 'toy', text: 'b' })).toThrow(/duplicate/)
  })

  it('stale disposer does not remove a re-registration', () => {
    const store = new QqbotRegistryStore()
    const first = store.runtime('toy', 'same')
    first()
    store.runtime('toy', 'same')
    first()
    expect(store.snapshot().runtime).toHaveLength(1)
  })

  it('records the registering plugin as source', async () => {
    const fake = await setup()
    await asPlugin(fake.root, 'dsh-toy-sample', (ctx) => {
      ctx.qqbot.extension({ name: 'toy', text: 'T' })
      ctx.qqbot.runtime('toy', 'R')
    })
    const snapshot = fake.qqbot.store.snapshot()
    expect(snapshot.extensions[0]?.source).toBe('dsh-toy-sample')
    expect(snapshot.runtime.find(item => item.name === 'toy')?.source).toBe('dsh-toy-sample')
    expect(assembleParts(fake.qqbot.content, fake.qqbot.store, { id: 's1' }).find(p => p.name === 'qqbot:ext:toy')?.source)
      .toBe('dsh-toy-sample')
  })
})

describe('prompt plugin', () => {
  it('RC5 QQ 预设过滤本地电脑操作，保留原根限制、工具身份和 PTC 执行入口', () => {
    const image = { name: 'qqbot_generate_image' }
    const all = [image, { name: 'cua' }, { name: 'cua_run_code' }]
    let visible = all
    const source = {
      get: (name: string) => visible.find(tool => tool.name === name),
      getAll: () => visible,
    }
    const guards: ((call: { name: string }) => string | undefined)[] = []
    const roots: (typeof source)[] = []
    const ctx = { tools: {
      guard: (guard: typeof guards[number]) => guards.push(guard),
      selectBaseRoot: () => source,
      setRoot: (root: typeof source) => roots.push(root),
    } } as unknown as Context
    isolateComputerUse(ctx)
    expect(roots[0]!.getAll()).toEqual([image])
    expect(roots[0]!.get(image.name)).toBe(image)
    for (const name of ['cua', 'cua_run_code']) expect(roots[0]!.get(name)).toBeUndefined()
    visible = []
    expect(roots[0]!.getAll()).toEqual([])
    visible = [{ name: 'run_code' }]
    isolateComputerUse(ctx)
    expect(roots).toHaveLength(1)
    for (const guard of guards) {
      for (const name of ['cua', 'cua_run_code']) expect(guard({ name })).toBeTruthy()
      for (const name of ['run_code', image.name]) expect(guard({ name })).toBeUndefined()
    }
  })

  it('仅对明确支持的 0.3.0 宿主启用分段，旧版、未知版本和未验证的预发布版仍用 complete', () => {
    for (const version of ['0.3.0-rc.1', '0.3.0-rc.5']) expect(supportsScopedSections(version)).toBe(true)
    for (const version of ['0.2.2-rc.5', '0.3.0-rc.4', undefined]) expect(supportsScopedSections(version)).toBe(false)
  })

  it('分段宿主只准入 QQ 自己的有序段，撤销历史中已移除的扩展并保留宿主上下文', async () => {
    const fake = await setup(supportsScopedSections('0.3.0-rc.5'))
    const { root, qqbot, systemPrompt } = fake
    const remove = qqbot.extension({ name: 'sample', text: '原样 {{key}}' })
    const history: unknown[] = []
    const input = { agent: { id: 'split', session: { deriveMessages: () => history } } }
    const render = (complete = false) => {
      const foreign = { name: 'foreign', order: 1, text: 'outside', complete }
      const data = { sections: [foreign], contexts: [{ name: 'cwd', text: 'x' }] }
      return (root as any).waterfall('system-prompt/assemble', data, input, async () => ({
        ...data, sections: [foreign, { ...foreign, name: SECTION_NAME.JB_HEAD }],
      }))
    }
    const stop = (root as any).on('system-prompt/assemble', async (_: unknown, _input: unknown, next: () => Promise<any>) => {
      const out = await next()
      return { ...out, sections: [...out.sections, { name: 'late-plugin', text: 'outside' }] }
    }, { prepend: true })
    ;(root as any).emit('session/event', input.agent.session, { type: 'turn/start' })
    const first = await render()
    const expected = assembleParts(qqbot.content, qqbot.store, input.agent)
    expect(first.contexts).toEqual([{ name: 'cwd', text: 'x' }])
    expect(first.sections).toEqual(expected.map(({ name, order, text }) =>
      expect.objectContaining({ name, order, text, interpolate: false })))
    history.push({ role: 'system', source: { sections: [{ name: 'qqbot:ext:sample', state: 'active', contentIndex: 0, order: 500 }] },
      content: [{ type: 'text', text: '原样 {{key}}' }] })
    remove()
    expect((await render()).sections.at(-1)).toMatchObject({ name: 'qqbot:ext:sample', retire: true, text: expect.stringContaining('失效') })
    history.push({ role: 'system', source: { sections: [{ name: 'qqbot:ext:sample', state: 'retired' }] }, content: [] })
    expect((await render()).sections).toHaveLength(expected.length - 1)
    await expect(render(true)).rejects.toThrow('完整系统提示词冲突')
    stop()
    await fake.disposePrompt()
    expect(systemPrompt.sections.size).toBe(0)
  })

  it('运行时按实际准入更新，状态变化不重发动作目录，历史丢失时重新给出完整状态', () => {
    const store = new QqbotRegistryStore()
    let status = 'ready'
    store.runtime('device', () => status)
    const revoke = store.runtime('device-actions', '可选动作：\n列表')
    store.runtime('voice', 'off')
    const history: UserMessage[] = []
    const state = new RuntimeContext({ id: 's', session: { deriveMessages: () => history } } as unknown as Agent, store)
    const admit = (msg: UserMessage) => { history.push(msg); state.observe(msg) }
    const full = state.runtime()
    expect(full).toBe('device: ready\n可选动作：\n列表\nvoice: off')
    admit({ role: 'user', content: [{ type: 'text', text: full }],
      source: { kind: 'runtime-context', sections: [{ name: 'qqbot:runtime', text: full }] } } as UserMessage)
    status = 'paused'
    const first = state.propose([])!
    const retry = state.propose([])!
    expect(retry.content).toEqual(first.content)
    expect(retry.content[0]).toEqual({ type: 'text', text: '<system-reminder>\ndevice: paused\n</system-reminder>' })
    admit(retry)
    expect(state.propose([])).toBeUndefined()
    revoke()
    expect(JSON.stringify(state.propose([])?.content)).toContain('目录已失效')
    history.length = 0
    expect(state.propose([])).toBeUndefined()
    expect(state.runtime()).toBe('device: paused\nvoice: off')
  })

  const text = (fake: Awaited<ReturnType<typeof setup>>, id?: string) =>
    fake.sections(id === undefined ? {} : { agent: { id } }).map(s => s.text).join('')

  it('registers one complete section', async () => {
    const fake = await setup()
    expect([...fake.systemPrompt.sections.keys()]).toEqual([SECTION_NAME.PROMPT])
    expect(fake.systemPrompt.sections.get(SECTION_NAME.PROMPT)?.complete).toBe(true)
  })

  it('joins fixed parts in table order', async () => {
    const fake = await setup()
    expect(assembleParts(fake.qqbot.content, fake.qqbot.store, { id: 's1' }).map(p => p.name))
      .toEqual(['qqbot:jb-head', 'qqbot:format-segment', 'qqbot:format-voice'])
    expect(text(fake, 's1')).toBe(`${DEFAULT_JAILBREAK.head}\n\n${SEGMENT_RULE}\n\n${VOICE_RULE}`)
  })

  it('diagnostic assembly without an agent has no per-session text', async () => {
    const fake = await setup()
    expect(assembleParts(fake.qqbot.content, fake.qqbot.store, undefined, { meme: true }).map(p => p.name))
      .toEqual(['qqbot:format-segment', 'qqbot:format-voice'])
    expect(text(fake)).not.toContain('成年人')
  })

  it('adds the meme rule only when the step admits send_meme', async () => {
    const fake = await setup()
    const toolSet = (names: string[]) => ({ view: () => new Map(names.map(name => [name, {}])) })
    const assemble = (names?: string[]) => fake.sections({ agent: { id: 's1' }, ...names === undefined ? {} : { toolSet: toolSet(names) } })[0]!.text
    expect(assemble()).not.toContain('send_meme')
    expect(assemble(['working_directory'])).not.toContain('send_meme')
    const withMeme = assemble(['send_meme'])
    expect(withMeme.indexOf(SEGMENT_RULE)).toBeLessThan(withMeme.indexOf('send_meme'))
    expect(withMeme).toContain('表情频率：适中')
  })

  it('places extensions by name after the format rules, per session, following registry changes', async () => {
    const fake = await setup()
    const dispose = fake.qqbot.extension({ name: 'toy', text: session => session.id === 's1' ? 'TOY' : '' })
    fake.qqbot.extension({ name: 'alpha', text: 'A' })
    expect(assembleParts(fake.qqbot.content, fake.qqbot.store, { id: 's1' }).map(p => p.name))
      .toEqual(['qqbot:jb-head', 'qqbot:format-segment', 'qqbot:format-voice', 'qqbot:ext:alpha', 'qqbot:ext:toy'])
    expect(text(fake, 's1').endsWith(`${VOICE_RULE}\n\nA\n\nTOY`)).toBe(true)
    expect(text(fake, 's2')).not.toContain('TOY')
    dispose()
    expect(text(fake, 's1')).not.toContain('TOY')
  })

  it('records the last real assembly per agent, not diagnostic ones', async () => {
    const fake = await setup()
    const agent = { id: 's1' }
    fake.sections({})
    expect(fake.qqbot.lastPrompt.get(agent)).toBeUndefined()
    const [section] = fake.sections({ agent })
    expect(fake.qqbot.lastPrompt.get(agent)).toBe(section?.text)
  })

  it('runtime context is required, per session and skips empty entries', async () => {
    const fake = await setup()
    fake.qqbot.runtime('toy', session => session.id === 's1' ? 'connected' : '')
    fake.qqbot.runtime('mood', 'r1')
    const voice = `voice: ${fake.qqbot.voice.promptStatus(undefined)}`
    expect(fake.contexts({ agent: { id: 's1' } })).toEqual([{ name: 'qqbot:runtime', text: `mood: r1\ntoy: connected\n${voice}` }])
    expect(fake.contexts({ agent: { id: 's2' } })[0]?.text).toBe(`mood: r1\n${voice}`)
    expect(fake.systemPrompt.contexts.get('qqbot:runtime')?.required).toBe(true)
  })

  it('updates voice capability per session without changing the system prefix or reading credentials', async () => {
    const fake = await setup()
    const { content, voice } = fake.qqbot
    const previousSettings = voice.settings
    const engine = voice.saveEngine({ name: '语音状态测试服务', kind: 'openai', config: { baseUrl: 'http://127.0.0.1:1/v1', model: 'test' } })
    const selected = voice.saveVoice({ name: '语音状态测试音色', engine: engine.id, params: { reference: 'test' } })
    content.roles.save({ id: 'voice-test-role', name: '语音状态测试角色', description: '', persona: '测试。', voice: selected.id }, true)
    content.roles.save({ id: 'voice-no-selection', name: '未选音色测试角色', description: '', persona: '测试。' }, true)
    content.bindings.set('voice-s1', 'voice-test-role')
    content.bindings.set('voice-s2', 'voice-no-selection')
    content.bindings.set('voice-s3', NO_ROLE)
    const runtime = (id: string) => fake.contexts({ agent: { id } })[0]!.text
    try {
      voice.saveSettings({ ...DEFAULT_VOICE_SETTINGS, enabled: false })
      const prefix = text(fake, 'voice-s1')
      expect(prefix).toContain(VOICE_RULE)
      expect(runtime('voice-s1')).toContain('voice: 已关闭')
      voice.saveSettings({ ...DEFAULT_VOICE_SETTINGS, enabled: true })
      expect(runtime('voice-s1')).toContain('voice: 已启用')
      expect(runtime('voice-s2')).toContain('voice: 未配置：当前角色未选择音色')
      expect(runtime('voice-s3')).toContain('voice: 未配置：当前角色未选择音色')
      expect(runtime('voice-s1')).not.toContain(engine.config.baseUrl)
      expect(runtime('voice-s1')).not.toContain(selected.id)
      expect(text(fake, 'voice-s1')).toBe(prefix)
      voice.saveSettings({ ...voice.settings, mode: 'all' })
      expect(runtime('voice-s1')).toContain('voice: 已启用（全部转语音）')
      expect(text(fake, 'voice-s1')).toBe(prefix)
      // 换到无音色角色时，系统说明保持一致，只有运行时状态变化。
      content.bindings.set('voice-s1', 'voice-no-selection')
      expect(runtime('voice-s1')).toContain('voice: 未配置')
      expect(text(fake, 'voice-s1')).toBe(prefix)
      content.bindings.set('voice-s1', 'voice-test-role')
      voice.removeVoice(selected.id)
      expect(runtime('voice-s1')).toContain('voice: 未配置：当前角色的音色或语音服务已失效')
      expect(text(fake, 'voice-s1')).toBe(prefix)
    } finally {
      voice.saveSettings(previousSettings)
      await fake.disposePrompt()
    }
  })

  it('records the role of each entered step, not rejected ones', async () => {
    const fake = await setup()
    const { content } = fake.qqbot
    content.roles.save({ id: 'turn-a', name: 'A', description: '', persona: 'A。' }, true)
    content.bindings.set('turns-1', 'turn-a')
    const step = (turn: number, kind: 'enter' | 'reject') => (fake.root as unknown as {
      waterfall: (name: string, payload: unknown, next: () => Promise<unknown>) => Promise<unknown>
    }).waterfall('agent/pre-step', { agent: { id: 'turns-1' }, turn, step: 1 }, () => Promise.resolve({ kind }))
    await expect(step(1, 'enter')).resolves.toEqual({ kind: 'enter' })
    content.bindings.set('turns-1', NO_ROLE)
    await step(2, 'reject')
    expect(content.bindings.turnsOf('turns-1')).toEqual([{ turn: 1, role: 'turn-a' }])
    await step(2, 'enter')
    expect(content.bindings.turnsOf('turns-1')).toEqual([{ turn: 1, role: 'turn-a' }, { turn: 2, role: null }])
    // 插件关闭后不再记录。
    content.bindings.set('turns-1', 'turn-a')
    await fake.disposePrompt()
    await step(3, 'enter')
    expect(content.bindings.turnsOf('turns-1')).toHaveLength(2)
  })

  it('disposing the prompt plugin removes its section and context', async () => {
    const fake = await setup()
    await fake.disposePrompt()
    expect(fake.systemPrompt.sections.size).toBe(0)
    expect(fake.systemPrompt.contexts.size).toBe(0)
  })
})

describe('meme rule', () => {
  it('keeps only the request-only usage line when frequency is off', () => {
    const off = memeRule('off', { memePacks: [{ id: 'p', name: '猫猫' }], memeTags: ['开心'], memePrompt: '多发猫' })
    expect(off).toBe('表情包：只在用户明确要求时，用 send_meme 找一张贴合的按工具说明发出。')
    expect(memeRule('medium')).toContain('表情频率：适中')
  })
})
