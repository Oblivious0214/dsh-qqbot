import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

// 0.2.2 的 ToolSet 与 RC1 的 ToolStep 都是本步快照。PTC 根只公开 run_code，
// 仅为 QQ 自己持有的受作用域约束的注册保留声明，不从全局工具清单猜测。
interface StepContext {
  toolSet?: { view(scope: unknown): { get(name: string): ToolDefinition | undefined; has(name: string): boolean } }
  toolStep?: { agent: Agent; declarations: readonly ToolDefinition[] }
}
const bindings = new WeakMap<Agent, Map<string, ToolDefinition>>()

export function registerScoped(agent: Agent, tool: ToolDefinition) {
  const dispose = agent.ctx.tools.register(tool)
  const local = bindings.get(agent) ?? new Map<string, ToolDefinition>()
  bindings.set(agent, local)
  local.set(tool.name, tool)
  return () => {
    if (local.get(tool.name) === tool) local.delete(tool.name)
    dispose()
  }
}

export function stepTool(input: AssembleContext, name: string): ToolDefinition | undefined {
  const { agent, scope } = input
  if (!agent) return
  const { toolSet, toolStep } = input as StepContext
  if (toolSet) return toolSet.view(scope).get(name)
  if (!toolStep) return bindings.get(agent)?.get(name)
  if (toolStep.agent !== agent) return
  return toolStep.declarations.find(tool => tool.name === name)
    ?? (toolStep.declarations.some(tool => tool.name === 'run_code') ? bindings.get(agent)?.get(name) : undefined)
}

export function hasTool(ctx: Context, input: AssembleContext, name: string): boolean {
  if (!input.agent) return false
  const { toolSet, toolStep } = input as StepContext
  if (toolSet) return toolSet.view(input.scope).has(name)
  if (toolStep) return stepTool(input, name) !== undefined
  const tools = ctx.get ? ctx.get('tools') : ctx.tools
  return !!tools?.get(name, input.agent) || (!!bindings.get(input.agent)?.has(name) && !!tools?.get('run_code', input.agent))
}

// 0.2.2 不再暴露 modeFor，RC1 全局 PTC 也不能枚举其绑定。
// 用官方加载器的活动条目确认提供方，不读取私有执行器或注册表。
function loaded(ctx: Context, name: string): boolean {
  type Loader = { entries(): Iterable<{ options: { name: string }; fiber?: unknown; disabled?: boolean }> }
  const loader = (ctx as { get?(name: 'loader'): Loader | undefined }).get?.('loader')
  if (typeof loader?.entries !== 'function') return false
  for (const entry of loader.entries()) {
    if (entry.options.name === name && entry.fiber !== undefined && !entry.disabled) return true
  }
  return false
}

export function memeProvider(ctx: Context): boolean {
  try {
    const tools = ctx.get ? ctx.get('tools') : ctx.tools
    return !!tools?.get('send_meme') || (!!tools?.get('run_code') && loaded(ctx, 'dsh-meme'))
  } catch (error) {
    // RC1 切换根注册表期间没有可查询的工具。
    if ((error as { code?: string })?.code === 'TOOL_REGISTRY_UNAVAILABLE') return false
    throw error
  }
}

/** 模式判断也用于下一轮预览，不代替实际请求中的工具准入检查。 */
export function ptcMode(ctx: Context, input: AssembleContext): boolean {
  const { toolStep } = input as StepContext
  if (toolStep) return toolStep.agent === input.agent && toolStep.declarations.some(tool => tool.name === 'run_code')
  const tools = ctx.get('tools') as unknown as { get: Context['tools']['get']; modeFor?(scope: unknown): string } | undefined
  if (!tools) return false
  if (typeof tools.modeFor === 'function') return tools.modeFor(input.scope) === 'ptc'
  if (input.agent && !(input as StepContext).toolSet && tools.get('run_code', input.agent)) return true
  return loaded(ctx, '@deepseek-ai/dsh-tool-executor-ptc')
    && !loaded(ctx, '@deepseek-ai/dsh-tool-executor-native')
}

export function ptcTool(ctx: Context, input: AssembleContext, name: string): boolean {
  return hasTool(ctx, input, name) && ptcMode(ctx, input)
}
