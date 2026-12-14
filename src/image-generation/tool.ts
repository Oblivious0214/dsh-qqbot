import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { createUserMessage, type GenerateOptions } from '@deepseek-ai/dsh-llm'
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt'
import { isRecord } from '../storage.ts'
import { presetForAgent } from '../agent-preset.ts'
import type {} from '../index.ts'

import { registerScoped, stepTool } from '../tool-compat.ts'
import type { PromptValues } from './types.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'qqbot-image-appearance': { kind: 'qqbot-image-appearance'; form: 'notice' }
  }
}

export const IMAGE_TOOL = 'qqbot_generate_image'
export const IMAGE_DESCRIPTION = '本轮用户明确要求画图、生成照片或自拍时，调用一次绘图工具。prompt 用一两句中文概括用户想看的画面，保留用户指定的主体、动作、场景和构图。任务受理后按 QQ 原有格式自然回复，图片就绪后会显示在本轮末尾。不要在回复中插入画图标记或图片链接，也不要在图片就绪前声称已发图。工具返回失败时按状态简短回应。'
export const IMAGE_PARAMETERS = { type: 'object' as const, properties: { prompt: { type: 'string' as const, description: '用一两句中文概括本轮用户明确要求生成的画面，保留用户指定的细节。' } }, required: ['prompt'], additionalProperties: false }
export const APPEARANCE_REQUIRED_MESSAGE = '当前角色还没有设置外观，这次没有生成图片。请用你的角色口吻告诉用户：去「DSH 设置 → QQ Bot → 画图 → 角色外观」，选中这个角色，填写外观描述并保存，然后再让你画。不要编造外观，也不要说图片已经发出。'
export type ImageModelRoute = Pick<GenerateOptions, 'provider' | 'model'>
type ImageStartResult = { status: 'accepted' } | { status: 'appearance_required'; message: string }
export interface ImageRuntime {
  withSettingsWrite?<T>(work: () => Promise<T>): Promise<T>
  reloadSettings?(): void
  /** 配置提交后计算，供同步捕获工具的宿主使用。 */
  visible(): boolean
  prompts(): PromptValues
  available(signal: AbortSignal): Promise<boolean>
  start(agent: Agent, prompt: string, signal: AbortSignal, route?: ImageModelRoute, taskSignal?: AbortSignal): Promise<ImageStartResult>
}
export const imageRuntimes = new WeakMap<object, ImageRuntime>()
// The prompt and runtime plugins can mount in either order.
const toolListeners = new WeakMap<object, Set<() => void>>()
export function refreshImageTools(content: object) {
  for (const listener of toolListeners.get(content) ?? []) listener()
}
function toolText(runtime?: ImageRuntime) {
  const prompts = runtime?.prompts()
  const parameters = { ...IMAGE_PARAMETERS, properties: { prompt: { ...IMAGE_PARAMETERS.properties.prompt,
    description: prompts?.toolParamDescription ?? IMAGE_PARAMETERS.properties.prompt.description } } }
  return { description: prompts?.toolDescription ?? IMAGE_DESCRIPTION, parameters }
}
export function toolDeclaration(input: AssembleContext): string {
  const definition = stepTool(input, IMAGE_TOOL)
  if (!definition) return ''
  return renderDeclaration(definition)
}
// 只在已确认预设的查看器读取缓存，不触发组装、查密钥或启动任务。
export function previewImageTool(content: object): string {
  const runtime = imageRuntimes.get(content)
  return runtime?.visible() ? renderDeclaration(toolText(runtime)) : ''
}
function renderDeclaration({ description, parameters }: Pick<ToolDefinition, 'description' | 'parameters'>) {
  return `${description}\ntools.${IMAGE_TOOL}\n${JSON.stringify(parameters)}`
}
export const inject = ['qqbot', 'tools', 'agents', 'agentPresets']
export function apply(ctx: Context) {
  // 0.2.2 支持逐步 when。RC1 在 pre-step 之前已捕获工具，0.2.1 也没有 when。
  const conditional = typeof (ctx.tools as { resolve?: unknown }).resolve === 'function'
  const known = new Set<Agent>()
  const attached = new Map<Agent, () => void>()
  const pending = new Set<Agent>()
  const replace = (agent: Agent) => {
    pending.delete(agent)
    attached.get(agent)?.()
    attached.delete(agent)
    attach(agent)
  }
  // The host emits step/end after finishing tool execution, before preparing
  // the next step. Keep the current registration alive until that boundary.
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'step/end') return
    const agent = ctx.agents.get(session.id)
    if (agent && pending.has(agent)) replace(agent)
  }, { global: true })
  ctx.on('agent/status', ({ agent, status }) => {
    if (status === 'idle' && pending.has(agent)) replace(agent)
  }, { global: true })
  ctx.on('agent-preset/selected', id => {
    const agent = ctx.agents.get(id)
    if (agent) replace(agent)
  })
  const turnSignals = new WeakMap<Agent, AbortSignal>()
  ctx.on('agent/pre-step', ({ agent, signal }, next) => {
    if (attached.has(agent)) turnSignals.set(agent, signal)
    return next()
  })
  const attach = (agent: Agent) => {
    if (presetForAgent(ctx.agentPresets, agent) !== 'qqbot') { known.delete(agent); return }
    known.add(agent)
    if (attached.has(agent) || (!conditional && !imageRuntimes.get(ctx.qqbot.content)?.visible())) return
    const definition: ToolDefinition = { name: IMAGE_TOOL, ...toolText(imageRuntimes.get(ctx.qqbot.content)),
      output: { schema: { type: 'object' }, render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      async execute(args, exec) {
        if (exec.agent !== agent || exec.signal.aborted) throw new Error('绘图请求已取消')
        const runtime = imageRuntimes.get(ctx.qqbot.content)
        if (!runtime || presetForAgent(ctx.agentPresets, agent) !== 'qqbot') throw new Error('请先配置画图服务')
        if (!conditional && !await runtime.available(exec.signal)) throw new Error('请先配置画图服务')
        if (!isRecord(args) || typeof args['prompt'] !== 'string') throw new Error('请提供画面描述')
        const config = agent.session.requestHeader()?.config
        const route = config && { provider: config.provider, model: config.model }
        // PTC aborts its child signal even on successful program completion.
        const taskSignal = exec.parent ? turnSignals.get(agent) : exec.signal
        const result = await runtime.start(agent, args['prompt'], exec.signal, route, taskSignal)
        if (result.status === 'appearance_required' && exec.parent) {
          exec.deferContext(createUserMessage({
            content: [{ type: 'text', text: result.message }],
            source: { kind: 'qqbot-image-appearance', form: 'notice' },
          }))
        }
        return result
      },
    }
    if (conditional) {
      type Conditional = { register(tool: ToolDefinition, options: { when(input: { signal: AbortSignal }): Promise<boolean> }): () => void }
      attached.set(agent, (agent.ctx.tools as Conditional).register(definition, {
        when: async ({ signal }) => presetForAgent(ctx.agentPresets, agent) === 'qqbot'
          && await imageRuntimes.get(ctx.qqbot.content)?.available(signal) === true,
      }))
    } else {
      attached.set(agent, registerScoped(agent, definition))
    }
  }
  ctx.effect(() => {
    const refresh = () => {
      for (const agent of known) {
        if (agent.status && agent.status !== 'idle') pending.add(agent)
        else replace(agent)
      }
    }
    const listeners = toolListeners.get(ctx.qqbot.content) ?? new Set<() => void>()
    toolListeners.set(ctx.qqbot.content, listeners)
    listeners.add(refresh)
    return () => { listeners.delete(refresh) }
  }, 'qqbot: image tool updates')
  ctx.on('agent/created', ({ agent }) => { attach(agent) })
  ctx.on('agent/disposed', ({ agent }) => { known.delete(agent); pending.delete(agent); attached.get(agent)?.(); attached.delete(agent) })
  if (ctx.get('agentPresets')) for (const agent of ctx.get('agents')?.list() ?? []) attach(agent)
  ctx.effect(() => () => { for (const dispose of attached.values()) dispose(); attached.clear(); pending.clear(); known.clear() }, 'qqbot: image tools')
}
