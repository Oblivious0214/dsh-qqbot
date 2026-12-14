import { ImageInputError } from './types.ts'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { parseWorkflow,nodeList } from './comfyui.ts'
import { defaultPrompts,isDefaultPrompt,loadSettings,parseFlexRecipe,parseSettings,promptsFor,promptValue,string,type Stored } from './settings.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '../index.ts'
import { presetForAgent } from '../agent-preset.ts'
import { dataDir, writeJson, isRecord } from '../storage.ts'
import { credentialKeyStore } from '../voice.ts'
import type { HistoryHost } from '../role-dynamics/host-history.ts'
import { captureImageInput, findImageTurn, readImageHistory } from './context.ts'
import { refreshImageTools, imageRuntimes, type ImageModelRoute, type ImageRuntime } from './tool.ts'
import { needsConfirmation, ImageJobs, SubmissionRejected, type ImageJob } from './jobs.ts'
import { withModelDeadline, hostText, optimizeWithHost, safeImageDiagnostic } from './rewrite.ts'
import { MODELS, PROMPT_KEYS, type PromptKey, IMAGE_PATH, IMAGE_SETTINGS_PATH, MODEL_THUMB_PATH, type Backend } from './types.ts'
import { FLEX_MODELS, HAMU_MODELS, recipesFor, type FlexRecipe, type RoleRecipes } from './types.ts'
import { effectivePromptStyle, optimizerTemplates } from './prompt-styles.ts'
import { cleanLoraTriggers, fetchModelThumb, isLoraId, resolveRoleLora, searchLoras } from './hamubox-lora.ts'
import { withImageNetwork } from './network.ts'
import { appearanceInput } from './appearance.ts'


const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
export const inject = ['qqbot', 'connection', 'agents', 'agentPresets', 'attachments', 'sessionQuery', 'credentials', 'llm']
export function apply(ctx: Context) {
  const dir = dataDir()
  const file = join(dir, 'image-connection.json')
  const warn = (error: unknown) => ctx.logger.warn('qqbot image: %s', safeImageDiagnostic(error))
  const query = ctx.get('sessionQuery' as never) as unknown as HistoryHost['sessionQuery']
  const records = ctx.get('credentials' as never) as unknown as Parameters<typeof credentialKeyStore>[0]
  const keys = credentialKeyStore(records)
  const load = () => loadSettings(file,warn)
  let settings = load()
  let jobs = new ImageJobs(dir, ctx.attachments, { warn })
  const retired = new Set<Promise<void>>()
  let configuring = false
  let disposed = false
  const qqAgent = (agent: Agent) => !disposed && ctx.agents.get(agent.id) === agent
    && presetForAgent(ctx.agentPresets, agent) === 'qqbot'
  async function relayKey(baseUrl:string) {
    const raw=await keys.read('image-openai-images')
    if(!raw||!baseUrl)return
    try {
      const bound=JSON.parse(raw)
      if(bound.baseUrl===baseUrl && typeof bound.key==='string')return bound.key as string
    } catch { /* Unbound credentials cannot be used. */ }
  }
  const keyFor = (backend:Backend) => backend==='openai-images' ? relayKey(settings[backend].baseUrl) : backend==='comfyui' ? Promise.resolve('comfyui') : keys.read(backend==='novelai'?'image-novelai':'image-generation')
  const revision = (s:Stored,b:Backend) => b==='hamubox' ? s.generation : s[b].generation
  const configured = (s:Stored) => !disposed && !configuring && !ctx.qqbot.maintenance.active && s.enabled &&
    (s.backend!=='hamubox' || HAMU_MODELS.some(model => model === s.hamubox.model)) &&
    (s.backend!=='openai-images' || !!(s['openai-images'].baseUrl && s['openai-images'].model)) &&
    (s.backend!=='novelai' || MODELS.some(model => model === s.novelai.model)) &&
    (s.backend!=='comfyui' || !!(s.comfyui.workflow && s.comfyui.positive && s.comfyui.baseUrl))
  const canPoll = (agent:Agent,b:Backend,generation:string) => qqAgent(agent) && !ctx.qqbot.maintenance.active && revision(settings,b)===generation
  const checkPolling = (agent:Agent,b:Backend,generation:string) => { if (!canPoll(agent,b,generation)) throw new ImageInputError('画图设置已更改') }
  const checkSubmission = (agent: Agent, snapshot: Stored) => {
    if (!settings.enabled) throw new SubmissionRejected('画图已关闭，本次未提交')
    if (!qqAgent(agent) || configuring || ctx.qqbot.maintenance.active
      || settings.backend !== snapshot.backend
      || revision(settings, snapshot.backend) !== revision(snapshot, snapshot.backend)) throw new SubmissionRejected('画图设置已更改')
  }

  const currentJobs = async (agent: Agent) => {
    const repository = jobs
    const candidates = repository.forSession(agent.id)
    if (!candidates.length) return []
    const history = await readImageHistory(query, agent)
    if (repository !== jobs || !qqAgent(agent) || ctx.qqbot.maintenance.active) return []
    return candidates.filter(job => findImageTurn(history.events, job, history.replaced))
  }
  const resume = async (agent: Agent, job: ImageJob) => {
    const generation = job.generation
    if (job.session !== agent.id || !canPoll(agent, job.backend,generation)) return false
    const key = await keyFor(job.backend)
    if (!key || !canPoll(agent, job.backend,generation)) return false
    return jobs.launch(job, key, () => checkPolling(agent,job.backend,generation))
  }
  const resumeAgent = async (agent: Agent) => {
    if (!qqAgent(agent)) return
    for (const job of await currentJobs(agent)) {
      if (job.phase === 'paused' && job.remoteId && revision(settings,job.backend) === job.generation) await resume(agent, job)
    }
  }

  // 可见性只缓存布尔值。配置写入完成后统一刷新，真正执行前仍复核凭据。
  let visible = false
  let revisionCheck = 0
  async function updateVisibility() {
    const check = ++revisionCheck
    const enabled = await runtime.available(new AbortController().signal)
    if (disposed || check !== revisionCheck) return
    visible = enabled
    refreshImageTools(ctx.qqbot.content)
  }
  const runtime: ImageRuntime = {
    visible: () => visible && configured(settings),
    withSettingsWrite: async work => {
      if (configuring) throw new ImageInputError('画图设置正在保存，请稍后再试')
      configuring = true
      try { return await work() } finally { configuring = false; await updateVisibility() }
    },
    reloadSettings: () => { settings = load() },
    prompts: () => promptsFor(settings),
    available: async signal => {
      const snapshot = settings
      if (!configured(snapshot)) return false
      try {
        const key=await keyFor(snapshot.backend)
        signal.throwIfAborted()
        return snapshot===settings && configured(snapshot) && !!key
      } catch (error) {
        signal.throwIfAborted()
        warn(error)
        return false
      }
    },
    start: (agent, sceneHint, signal, route, taskSignal = signal) => ctx.qqbot.maintenance.write(async guard => {
      if (!sceneHint.trim() || sceneHint.length > 2000) throw new ImageInputError('画面描述无效')
      if (!qqAgent(agent)) throw new ImageInputError('请先配置画图服务')
      const history = await readImageHistory(query, agent)
      guard()
      signal.throwIfAborted()
      if (!qqAgent(agent)) throw new ImageInputError('请先配置画图服务')
      const captured = captureImageInput(agent.id, history, sceneHint.trim())
      if (!captured) throw new ImageInputError('本轮没有可用的用户正文')
      const role = ctx.qqbot.content.roleFor({ id: agent.id })
      const appearance = role && Object.hasOwn(settings.appearances, role.id) ? settings.appearances[role.id]?.trim() : undefined
      if (!role || !appearance) return { status: 'appearance_required', message: runtime.prompts().appearanceRequired }
      const snapshot = settings
      const boundLora = snapshot.backend === 'hamubox' ? resolveRoleLora(snapshot.hamubox, role.id) : undefined
      const loraTriggers = boundLora?.enabled && boundLora.selectable ? cleanLoraTriggers(boundLora.triggers).join(', ') : ''
      // Manual style tags are appended after rewriting, so artist tags reach HamuBox verbatim.
      const input = { ...captured.input, character: { name: role.name, appearance, ...(loraTriggers ? { loraTriggers } : {}) } }
      if (!configured(snapshot)) throw new ImageInputError('请先配置画图服务')
      const key=await keyFor(snapshot.backend)
      guard()
      signal.throwIfAborted()
      checkSubmission(agent, snapshot)
      if (!key || !configured(snapshot)) throw new ImageInputError('请先配置画图服务')
      if (snapshot.backend === 'hamubox') {
        const flex = FLEX_MODELS.find(model => model === snapshot.hamubox.model)
        if (flex && recipesFor(snapshot.hamubox, role.id)?.[flex]?.modelFile?.selectable === false) throw new ImageInputError('这个底模文件目前不可用，移除后才能画图。')
      }
      const { job, fresh } = jobs.create(captured.owner, role.name, role.id, snapshot, revision(snapshot,snapshot.backend))
      const { optimizer, optimizerExtra } = promptsFor(snapshot)
      if (fresh) jobs.launch(job, key, () => checkPolling(agent,snapshot.backend,revision(snapshot,snapshot.backend)), {
        signal: taskSignal,
        run: rewriteSignal => optimizeWithHost(ctx.llm,route,input,rewriteSignal,optimizer,optimizerExtra),
        beforeSubmit: async () => {
          const current = await keyFor(snapshot.backend)
          const latest = await readImageHistory(query, agent)
          checkSubmission(agent, snapshot)
          if (current !== key) throw new SubmissionRejected('画图设置已更改')
          if (!agent.session.surface.nodes.includes(job.userMessageSeq as never)
            || !findImageTurn(latest.events, job, latest.replaced)) throw new SubmissionRejected('画图请求已失效')
        },
      })
      return { status: 'accepted' }
    }),
  }

  function persist(next: Stored) {
    if (disposed || ctx.qqbot.maintenance.active) throw new ImageInputError('画图请求已失效')
    writeJson(file, next)
    settings = next
  }
  async function settingsView() {
    const [key,token]=await Promise.all([keyFor('hamubox'),keyFor('novelai')])
    const {generation:_relayGeneration,...relay}=settings['openai-images']
    const {workflow,generation:_g,...comfy}=settings.comfyui
    const nodes=nodeList(workflow)
    const style = effectivePromptStyle(settings)
    return json({'openai-images':relay,hasRelayKey:!!(await keyFor('openai-images')),hamubox:settings.hamubox,backend:settings.backend,ratio:settings.ratio,enabled:settings.enabled,proxy:settings.proxy,appearances:settings.appearances,
      novelai:{model:settings.novelai.model,proxy:settings.novelai.proxy},comfyui:{...comfy,nodes,count:nodes.length},
      promptStyle:settings.promptStyle ?? 'auto',effectivePromptStyle:style,
      prompts:promptsFor(settings),defaultPrompts:{...defaultPrompts,optimizer:optimizerTemplates[style]},
      hasKey:!!key,hasToken:!!token,customPrompts:Object.fromEntries(PROMPT_KEYS.map(k=>[k,
        k === 'optimizerExtra' ? Boolean(settings.prompts[k]) : Object.hasOwn(settings.prompts,k)]))})
  }
  async function editSettings(body: Record<string, unknown>) {
    if (configuring) return json({ message: '画图设置正在保存' }, 409)
    configuring=true
    try {
    const { action } = body
    if (action === 'save-prompt') {
      const key = body['key'] as PromptKey
      if (!PROMPT_KEYS.includes(key)) throw new ImageInputError('提示词类型无效')
      const value = body['value']
      const checked = value === null ? null : promptValue(key, value)
      const prompts = { ...settings.prompts }
      if (checked === null || isDefaultPrompt(key, checked)) delete prompts[key]
      else prompts[key] = checked
      if (prompts[key] !== settings.prompts[key]) {
        persist({ ...settings, prompts })
      }
      return await settingsView()
    }
    if (action === 'save-role-image' || action === 'apply-role-image-to-all') {
      const roleId = string(body.roleId, 200)
      const roles = ctx.qqbot.content.roles
      roles.reload()
      if (!roles.get(roleId)) throw new ImageInputError('角色无效')
      const next = structuredClone(settings)
      const roleRecipes: RoleRecipes = Object.assign(Object.create(null), next.hamubox.roleRecipes)
      const putRecipe = (id: string, model: typeof FLEX_MODELS[number], recipe: FlexRecipe) => {
        const recipes = { ...recipesFor(next.hamubox, id) }
        if (Object.keys(recipe).length) recipes[model] = recipe
        else delete recipes[model]
        if (Object.keys(recipes).length) roleRecipes[id] = recipes
        else delete roleRecipes[id]
        next.hamubox.roleRecipes = roleRecipes
      }
      if (action === 'apply-role-image-to-all') {
        const model = FLEX_MODELS.find(id => id === body.model)
        if (!model || settings.backend !== 'hamubox' || model !== settings.hamubox.model) {
          throw new ImageInputError('当前工作流已更改')
        }
        const { roleLora: _sourceLora, ...style } = recipesFor(next.hamubox, roleId)?.[model] ?? {}
        for (const { id } of roles.list()) {
          if (id === roleId) continue
          const roleLora = recipesFor(next.hamubox, id)?.[model]?.roleLora
          putRecipe(id, model, { ...style, ...(roleLora && { roleLora }) })
        }
      } else {
        if (Object.keys(body).some(key => !['action', 'roleId', 'appearance', 'recipe'].includes(key))) throw new ImageInputError('画图设置无效')
        if (Object.hasOwn(body, 'appearance')) {
          next.appearances = { ...next.appearances, [roleId]: string(body.appearance, 3000) }
        }
        if (Object.hasOwn(body, 'recipe')) {
          const edit = body.recipe
          if (!isRecord(edit) || Object.keys(edit).some(key => !['model', 'base', 'roleLora', 'styleLora', 'styleLoras', 'styleTags'].includes(key))) {
            throw new ImageInputError('角色画图配方无效')
          }
          const model = FLEX_MODELS.find(id => id === edit.model)
          if (!model) throw new ImageInputError('角色画图配方无效')
          const merged: Record<string, unknown> = { ...recipesFor(next.hamubox, roleId)?.[model] }
          if (Object.hasOwn(edit, 'base')) {
            delete merged.baseModel
            delete merged.modelFile
            if (edit.base !== null) {
              if (!isRecord(edit.base) || Object.keys(edit.base).some(key => !['baseModel', 'modelFile'].includes(key))) {
                throw new ImageInputError('角色底模设置无效')
              }
              Object.assign(merged, edit.base)
            }
          }
          if (Object.hasOwn(edit, 'styleLora') && !Object.hasOwn(edit, 'styleLoras')) {
            merged.styleLoras = edit.styleLora === null ? [] : [edit.styleLora]
          }
          for (const key of ['roleLora', 'styleLoras', 'styleTags'] as const) {
            if (!Object.hasOwn(edit, key)) continue
            if (edit[key] === null) delete merged[key]
            else merged[key] = edit[key]
          }
          putRecipe(roleId, model, parseFlexRecipe(merged, model))
        }
      }
      persist(next)
      return await settingsView()
    }
    if (action==='import-workflow') {
      const workflow=parseWorkflow(body.workflow)
      persist({...settings,comfyui:{...settings.comfyui,workflow,loraOverrides:{},positive:'',negative:''}})
      return await settingsView()
    }
    const next = action==='save' ? parseSettings(body,settings) : structuredClone(settings)
    if (action!=='save' && action!=='remove-key') throw new ImageInputError('操作无效')
    if (action === 'remove-key' && body.target !== 'hamubox' && body.target !== 'novelai' && body.target !== 'openai-images') throw new ImageInputError('操作无效')
    if (next.comfyui.baseUrl!==settings.comfyui.baseUrl) {
      jobs.pauseGeneration(settings.comfyui.generation); next.comfyui.generation=randomUUID()
    }
    const relay=next['openai-images'], previousRelay=settings['openai-images']
    const moved=relay.baseUrl!==previousRelay.baseUrl
    const entered=action==='save' && body.relayKey!==undefined ? string(body.relayKey,1000) : ''
    const remove=action==='remove-key' && body.target==='openai-images'
    if(entered && !relay.baseUrl)throw new ImageInputError('请先填写接口地址')
    if(moved || remove || (entered && entered!==await relayKey(relay.baseUrl))){
      relay.generation=randomUUID()
      jobs.pauseGeneration(previousRelay.generation)
      // Invalidate the old connection before changing the credential. Its own URL binding
      // still protects the new origin if the credential write or subsequent save fails.
      persist({...settings,'openai-images':{...previousRelay,baseUrl:relay.baseUrl,generation:relay.generation}})
      await keys.write('image-openai-images',entered?JSON.stringify({baseUrl:relay.baseUrl,key:entered}):null)
    }
    for (const b of ['hamubox','novelai'] as const) {
      const field=b==='hamubox'?'key':'token'
      const value = action === 'remove-key' && body.target === b ? null
        : action === 'save' && body[field] !== undefined ? string(body[field], 1000) || undefined : undefined
      if (value===undefined || value===(await keyFor(b)??null)) continue
      const generation=randomUUID()
      const previous=revision(settings,b)
      if (b==='hamubox') next.generation=generation
      else next.novelai.generation=generation
      persist(b==='hamubox'?{...settings,generation}:{...settings,novelai:{...settings.novelai,generation}})
      jobs.pauseGeneration(previous)
      await keys.write(b==='hamubox'?'image-generation':'image-novelai',value)
    }
    persist(next)
    return await settingsView()
    } finally { configuring=false; await updateVisibility() }
  }

  function appearanceRoute(roleId?: string): ImageModelRoute {
    const providers = new Set(ctx.llm.listProviders().map(provider => provider.id))
    // External ACP routes appear in the picker but require a live DSH session ID.
    const available = (route: ImageModelRoute | undefined): route is ImageModelRoute =>
      !!route?.model && providers.has(route.provider) && !route.provider.startsWith('acp-')
    let qq: ImageModelRoute | undefined
    let other: ImageModelRoute | undefined
    for (const agent of ctx.agents.list()) {
      if (disposed || ctx.agents.get(agent.id) !== agent) continue
      const selection = (agent as { model?: { current(): ImageModelRoute | undefined } }).model?.current() ?? agent.session.requestHeader()?.config
      if (!available(selection)) continue
      const route = { provider: selection.provider, model: selection.model }
      if (presetForAgent(ctx.agentPresets, agent) === 'qqbot') {
        if (roleId !== undefined && ctx.qqbot.content.roleIdFor({ id: agent.id }) === roleId) return route
        qq ??= route
      } else {
        other ??= route
      }
    }
    const sessionRoute = qq ?? other
    if (sessionRoute) return sessionRoute
    const defaults = ctx.get('agentDefaultModel' as never) as { currentSelection(): ImageModelRoute } | undefined
    const selection = defaults?.currentSelection()
    if (available(selection)) return { provider: selection.provider, model: selection.model }
    throw new ImageInputError('没有可用的模型，请先在 DSH 设置里配置一个模型。')
  }

  async function refine(body: Record<string, unknown>, signal: AbortSignal) {
    const text = string(body['text'], 3000)
    const roleName = string(body['roleName'], 3000)
    if (!text) throw new ImageInputError('请先填写角色外观')
    const input = { roleName, text }
    const matchingRoles = ctx.qqbot.content.roles.list().filter(role => role.name === roleName)
    const route = appearanceRoute(matchingRoles.length === 1 ? matchingRoles[0]?.id : undefined)
    const result = await hostText(ctx.llm, route, input, signal, runtime.prompts().appearanceRefine)
      .catch(error => { signal.throwIfAborted(); warn(error); throw new ImageInputError(`外观提炼失败：${safeImageDiagnostic(error)}`) })
    signal.throwIfAborted()
    const appearance = cleanAppearance(result)
    if (!appearance || appearance.length > 3000) throw new ImageInputError('外观提炼结果为空或超过 3000 字')
    return json({ appearance })
  }

  function cleanAppearance(result: string) {
    return result.trim().replace(/^```[^\n`]*\r?\n([\s\S]*?)\r?\n?```$/, '$1').trim()
  }

  async function extract(body: Record<string, unknown>, signal: AbortSignal) {
    if (Object.keys(body).some(key => key !== 'action' && key !== 'roleId')) throw new ImageInputError('画图设置无效')
    const roleId = string(body.roleId, 3000)
    const { input, truncated } = await appearanceInput(ctx.qqbot.content.roles, roleId)
    signal.throwIfAborted()
    const route = appearanceRoute(roleId)
    const result = await withModelDeadline(signal, 60_000, modelSignal => hostText(ctx.llm,
      route, input, modelSignal, runtime.prompts().appearanceRefine)).catch(error => {
      signal.throwIfAborted()
      warn(error)
      throw new ImageInputError(`外观提取失败：${safeImageDiagnostic(error)}。请稍后重试或手动填写。`)
    })
    const appearance = cleanAppearance(result)
    if (!appearance || appearance.length > 3000) throw new ImageInputError('提取结果为空或超过 3000 字，请重试或手动填写。')
    return json({ roleId, appearance, truncated })
  }

  imageRuntimes.set(ctx.qqbot.content, runtime)
  refreshImageTools(ctx.qqbot.content)
  ctx.effect(() => async () => {
    disposed = true
    imageRuntimes.delete(ctx.qqbot.content)
    refreshImageTools(ctx.qqbot.content)
    await Promise.all([jobs.dispose(), ...retired])
  }, 'qqbot: image workers')
  ctx.effect(() => ctx.qqbot.maintenance.register({
    prepare: () => {
      const draining = jobs.dispose(true)
      retired.add(draining)
      void draining.finally(() => { retired.delete(draining) })
    },
    aborted: () => { if (!disposed) jobs = new ImageJobs(dir, ctx.attachments, { warn }) },
    reload: () => { settings = load(); visible = false; refreshImageTools(ctx.qqbot.content); jobs = new ImageJobs(dir, ctx.attachments, { warn }) },
  }), 'qqbot: image cleanup')
  ctx.on('agent/created', ({ agent }) => { void resumeAgent(agent).catch(warn) })
  ctx.on('agent-preset/selected', id => {
    const agent = ctx.agents.get(id)
    if (agent) void resumeAgent(agent).catch(warn)
  })
  for (const agent of ctx.agents.list()) void resumeAgent(agent).catch(warn)
  ctx.effect(() => ctx.connection.fetch.register({
    path: IMAGE_SETTINGS_PATH, methods: ['GET', 'POST'], requestBody: 'buffered',
    fetch: ctx.qqbot.maintenance.route(async request => {
      try {
        if (request.method === 'GET') return await settingsView()
        const body: unknown = await request.json()
        if (!isRecord(body)) throw new ImageInputError('画图设置无效')
        if (body['action'] === 'refine-appearance') {
          return await withModelDeadline(request.signal, 60_000, signal => refine(body, signal)).catch(error => {
            if (error instanceof Error && error.name === 'TimeoutError') throw new ImageInputError('外观提炼失败：模型请求超时。')
            throw error
          })
        }
        if (body['action'] === 'extract-role-appearance') return await extract(body, request.signal)
        if (body.action === 'search-loras') {
          const key = await keyFor('hamubox')
          if (!key) throw new ImageInputError('请先填好 HamuBox API Key 后再搜索。')
          return json(await withImageNetwork(settings.proxy, fetcher => searchLoras(body.model,body.q,body.page,key,request.signal,fetcher,body.type,body.tags))
            .catch(error => {
              if (error instanceof ImageInputError) throw error
              throw new ImageInputError(`HamuBox 目录搜索失败：${safeImageDiagnostic(error)}`)
            }))
        }
        return await editSettings(body)
      } catch (error) {
        return json({ message: error instanceof ImageInputError ? error.message : `画图设置操作失败：${safeImageDiagnostic(error)}` }, 400)
      }
    }),
  }), 'qqbot: image settings')
  ctx.effect(() => ctx.connection.fetch.register({
    path: MODEL_THUMB_PATH, methods: ['GET'], requestBody: 'buffered',
    fetch: ctx.qqbot.maintenance.route(async request => {
      const id = new URL(request.url).searchParams.get('id')
      if (!isLoraId(id)) return new Response(null, { status: 404 })
      try {
        const key = await keyFor('hamubox')
        if (!key) return new Response(null, { status: 404 })
        return await withImageNetwork(settings.proxy, fetcher => fetchModelThumb(id, key, request.signal, fetcher))
      } catch {
        return new Response(null, { status: 502 })
      }
    }),
  }), 'qqbot: HamuBox model thumbnail')
  ctx.effect(() => ctx.connection.fetch.register({
    path: IMAGE_PATH, methods: ['GET', 'POST'], requestBody: 'buffered',
    fetch: ctx.qqbot.maintenance.route(async request => {
      try {
        const params = new URL(request.url).searchParams
        const agent = ctx.agents.get((params.get('session') ?? '') as Agent['id'])
        if (!agent || !qqAgent(agent)) return json({ message: '绘图任务不存在' }, 404)
        const owned = await currentJobs(agent)
        if (request.method === 'POST') {
          const body: unknown = await request.json()
          if (!isRecord(body) || !['submit','dismiss','recover','regenerate'].includes(String(body.action))) return json({ message: '操作无效' }, 400)
          const job = owned.find(item => item.id === body['id'])
          if (!job) return json({ message: '绘图任务不存在' }, 404)
          if (body.action === 'regenerate') {
            if (!jobs.view(job, revision(settings, job.backend)).canRegenerate) return json({ message: '绘图任务无法重新生成' }, 409)
            const key = await keyFor(job.backend)
            const visible = (await currentJobs(agent)).includes(job) && agent.session.surface.nodes.includes(job.userMessageSeq as never)
            if (!visible) return json({ message: '绘图任务不存在' }, 404)
            if (!key || !settings.enabled || configuring || !canPoll(agent, job.backend, job.generation)) {
              return json({ message: '画图设置已更改，请重新让角色画一次' }, 409)
            }
            const loraModel = FLEX_MODELS.find(model => model === job.hamubox?.model)
            if (loraModel && job.hamubox?.loras?.[loraModel]?.some(lora => lora.enabled && !lora.selectable)) {
              return json({ message: '这个 LoRA 目前不可用，停用或更换后才能画图。' }, 409)
            }
            if (!jobs.regenerate(job, key, () => checkPolling(agent, job.backend, job.generation))) {
              return json({ message: '绘图任务无法重新生成' }, 409)
            }
            return json({ status: 'accepted' })
          }
          if (body.action==='submit' || body.action==='dismiss') {
            if (!needsConfirmation(job)) return json({ message: '操作无效' }, 400)
            if (job.phase !== 'confirm') return json({ message: '这张图已经提交过了' }, 409)
            const key=body.action==='submit' ? await keyFor(job.backend) : undefined
            const visible=(await currentJobs(agent)).includes(job) && agent.session.surface.nodes.includes(job.userMessageSeq as never)
            if (!visible) return json({message:'绘图任务不存在'},404)
            const valid=settings.enabled && !configuring && revision(settings,job.backend)===job.generation
            if (!jobs.confirm(job, body.action, key, valid, () => checkPolling(agent,job.backend,job.generation))) return json({ message: job.error || '这张图已经提交过了' }, 409)
            return json({status:'accepted'})
          }
          if (!await resume(agent, job)) return json({ message: '绘图任务无法继续查询：任务正在处理、缺少远端任务编号，或服务设置已更改。' }, 409)
          return json({ status: 'accepted' })
        }
        if (params.has('image')) {
          const job = owned.find(item => item.id === params.get('image'))
          const image = job && await jobs.readImage(job, request.signal)
          if (!image || !(await currentJobs(agent)).includes(job)) return json({ message: '图片不存在' }, 404)
          return new Response(new Uint8Array(image.data), { headers: {
            'content-type': image.ref.mediaType, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
          } })
        }
        return json({jobs:owned.map(job=>jobs.view(job,revision(settings,job.backend)))})
      } catch (error) {
        return json({ message: `绘图任务操作失败：${safeImageDiagnostic(error)}` }, 409)
      }
    }),
  }), 'qqbot: image jobs')
  return updateVisibility()
}
