import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'

interface RootView {
  get(name: string, scope?: unknown): ToolDefinition | undefined
  getAll(scope?: unknown): readonly ToolDefinition[]
}

/** 仅由 rc.5 的 QQ 预设调用。自动电脑操作注册在 Agent 自身，restrict 只能挡住继承项。 */
export function isolateComputerUse(ctx: Context): void {
  const blocked = (name: string) => name === 'cua' || name === 'cua_run_code'
  // guard 同时覆盖 PTC 的嵌套调用和其他插件替换 Agent 根的情况。
  ctx.tools.guard(({ name }) => blocked(name) ? 'QQ 对话不提供自动电脑操作。' : undefined)

  // rc.5 的内部选择器只读未绑定预设的根。注册表回调中调用 tools.get 会递归，
  // 直接读取 setRoot 交来的原始登记又会丢掉原根的限制。每次重新取根以跟随重载。
  const tools = ctx.tools as unknown as {
    selectBaseRoot(): RootView
    setRoot(root: RootView & { include(source: RootView): () => void; register(tool: ToolDefinition): () => void }): void
  }
  if (tools.selectBaseRoot().get('run_code')) return // 保留 PTC 根、运行时与调用限额
  tools.setRoot({
    // 父根已经包含宿主提供的所有登记。这里仅投影，工具仍通过 ctx.tools 注册。
    include: () => () => {},
    register: () => { throw new Error('请通过 ctx.tools.register 登记 QQ 工具。') },
    get: (name, scope) => blocked(name) ? undefined : tools.selectBaseRoot().get(name, scope),
    getAll: scope => tools.selectBaseRoot().getAll(scope).filter(tool => !blocked(tool.name)),
  })
}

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
