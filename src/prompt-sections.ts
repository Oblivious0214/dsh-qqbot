import { createRequire } from 'node:module'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt'
import { SECTION_NAME, SECTION_ORDER } from './order.ts'
import type { PromptPart } from './prompt.ts'
import type { QqbotRegistryStore } from './registry.ts'

// app-boot 的公开清单与 getDshRuntimeVersion() 同源。
export function hostVersion(): string | undefined {
  try {
    const require = createRequire(import.meta.url)
    return require('@deepseek-ai/dsh-app-boot/package.json').version
  } catch { return undefined }
}

// 仅在核对过分段准入和撤销协议的宿主启用。未知环境沿用 complete，不显示旧对话提醒。
export function supportsScopedSections(version: string | undefined): boolean {
  return version === '0.3.0-rc.1' || version === '0.3.0-rc.5'
}

const LABELS: Record<string, string> = {
  [SECTION_NAME.JB_HEAD]: '预设开头',
  [SECTION_NAME.PERSONA]: '角色人设',
  [SECTION_NAME.JB_MID]: '预设中段',
  [SECTION_NAME.FORMAT_SEGMENT]: '分段规则',
  [SECTION_NAME.FORMAT_MEME]: '表情规则及工具说明',
  [SECTION_NAME.FORMAT_VOICE]: '语音规则',
  [SECTION_NAME.DYNAMICS_TOOL]: '角色状态工具说明',
  [SECTION_NAME.IMAGE_TOOL]: '画图工具说明',
  [SECTION_NAME.EXT_PREFIX + 'toy']: '设备规则',
  [SECTION_NAME.EXT_PREFIX + 'quick-replies']: '快捷回复规则',
  [SECTION_NAME.ROLE_MEMORY]: '角色记忆',
  [SECTION_NAME.JB_TAIL]: '预设结尾',
}

function label(name: string): string {
  if (Object.hasOwn(LABELS, name)) return LABELS[name]!
  return name.startsWith(SECTION_NAME.EXT_PREFIX) ? '扩展规则 ' + name.slice(SECTION_NAME.EXT_PREFIX.length) : '系统指令'
}

interface SectionSource {
  reset?: boolean
  complete?: boolean
  sections?: readonly { name: string; state: string; order?: number; contentIndex?: number }[]
}
interface ActiveSection { order: number; text: string }

/** 只认仍在模型历史里的准入结果。旧 complete 到分段的整体失效通知由宿主负责。 */
export function admittedSections(session: Agent['session']): Map<string, ActiveSection> {
  const active = new Map<string, ActiveSection>()
  for (const message of session.deriveMessages()) {
    if (message.role !== 'system') continue
    const source = message.source as SectionSource
    if (source.reset || !source.sections) active.clear()
    if (source.complete) continue
    for (const section of source.sections ?? []) {
      const block = section.contentIndex === undefined ? undefined : message.content[section.contentIndex]
      if (section.state === 'retired' || block?.type !== 'text' || !block.text) active.delete(section.name)
      else active.set(section.name, { order: section.order ?? SECTION_ORDER.EXT, text: block.text })
    }
  }
  return active
}

/** 省略一个已准入的段会让旧指令继续有效，必须明确退役，含重启前卸载的扩展。 */
function scopedSections(parts: readonly PromptPart[], previous: ReadonlyMap<string, ActiveSection>) {
  const sections = parts.filter(part => part.text.trim()).map(({ name, order, text }) => ({
    name, order, text, interpolate: false, replacement: `旧${label(name)}失效，以下为新版。`,
  }))
  const active = new Set(sections.map(part => part.name))
  const retired = [...previous].filter(([name]) => !active.has(name)).map(([name, { order }]) => ({
    name, order, text: `旧${label(name)}已失效。`, retire: true, interpolate: false,
  }))
  return [...sections, ...retired]
}

export function installScopedSections(
  ctx: Context, store: QqbotRegistryStore, assemble: (input: AssembleContext) => PromptPart[],
): void {
  // section 登记提供生命周期（含退出 QQ 作用域时的撤销）。一次 waterfall 内
  // 统一取值，避免各段分别读取角色、工具与插件状态，或信任外部传入的同名正文。
  const registrations = new Map<string, () => void>()
  const sync = () => {
    const names = new Map<string, number>()
    for (const key of Object.keys(SECTION_ORDER) as (keyof typeof SECTION_ORDER)[]) {
      if (key !== 'EXT') names.set(SECTION_NAME[key], SECTION_ORDER[key])
    }
    for (const ext of store.snapshot().extensions) names.set(SECTION_NAME.EXT_PREFIX + ext.name, SECTION_ORDER.EXT)
    for (const [name, dispose] of registrations) {
      if (!names.has(name)) { dispose(); registrations.delete(name) }
    }
    for (const [name, order] of names) {
      if (registrations.has(name)) continue
      const section = { name, order, text: '', interpolate: false, retirement: `旧${label(name)}已失效。` }
      registrations.set(name, ctx.systemPrompt.section(section))
    }
  }
  sync()
  ctx.effect(() => store.subscribe(sync), 'qqbot: scoped prompt sources')
  const listen = () => ctx.on('system-prompt/assemble', async (assembly, input, next) => {
    // DSH 在 waterfall 返回后强制恢复 complete，冲突时保持原来的拒绝语义。
    if (assembly.sections.some(section => 'complete' in section && section.complete)) {
      throw new Error('QQ Bot 与其他完整系统提示词冲突，无法安全组装。')
    }
    const parts = assemble(input)
    const previous = input.agent ? admittedSections(input.agent.session) : new Map<string, ActiveSection>()
    const result = await next()
    // 此钩子仅挂在 qqbot 预设。保留宿主的工具、变量、必要上下文，不接收额外系统段。
    return { ...result, sections: scopedSections(parts, previous) }
  }, { prepend: true })
  // 同为 prepend 时后加载的插件会包在外层。每步组装前更新本作用域的监听顺序，
  // 保证其他插件在 next() 之后添加的段也经过过滤。只保留一个监听，不改全局注册。
  let stop = listen()
  ctx.on('session/event', (_session, event) => {
    if (event.type !== 'turn/start' && event.type !== 'step/end') return
    stop()
    stop = listen()
  })
}
