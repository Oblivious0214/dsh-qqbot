import { readFileSync, writeFileSync } from 'node:fs'
import { APPEARANCE_REQUIRED_MESSAGE, IMAGE_DESCRIPTION, IMAGE_PARAMETERS } from '../src/image-generation/tool.ts'
import { OPTIMIZER_TEMPLATE, APPEARANCE_REFINE_TEMPLATE } from '../src/image-generation/rewrite.ts'
import { SECTION_ORDER } from '../src/order.ts'
const json = new URL('../docs/prompt-inventory.json', import.meta.url)
const md = new URL('../docs/prompt-inventory.md', import.meta.url)
const data = JSON.parse(readFileSync(json, 'utf8'))
const entries = [
  { id: 'image-scoped-tool', name: 'QQ 绘图工具', kind: 'tool-description', source: ['src/image-generation/tool.ts'],
    text: IMAGE_DESCRIPTION, parameters: IMAGE_PARAMETERS,
    order: { value: SECTION_ORDER.IMAGE_TOOL, constant: 'SECTION_ORDER.IMAGE_TOOL', section_name: 'qqbot:image-tool' },
    cache_note: '工具 schema 改变工具前缀，QQ 固定段从440起更新；任务状态不进固定段。' },
  { id: 'image-optimizer', name: '独立绘图描述转换', kind: 'independent-system', source: ['src/image-generation/rewrite.ts'],
    text: OPTIMIZER_TEMPLATE, cache_note: '跟随 DSH，使用本条独立请求的 system 前缀，不进入主聊天固定段。' },
  { id: 'image-appearance-refine', name: '角色外观提炼模板', kind: 'independent-system', source: ['src/image-generation/rewrite.ts'],
    text: APPEARANCE_REFINE_TEMPLATE, cache_note: '使用活跃会话的模型，返回固定外观草稿。' },
  { id: 'image-appearance-required', name: '角色外观缺失提示', kind: 'runtime-context', source: ['src/image-generation/tool.ts'],
    text: APPEARANCE_REQUIRED_MESSAGE, cache_note: '只在外观缺失时通过工具结果（Native）或下一步上下文（PTC）送达，不进入主聊天固定段。' },
].map(e => ({ ...e, chars: e.text.length, approval: '2026-12-03 实施单定稿，0.60.6 术语更新' }))
data.entries = [...data.entries.filter(e => !entries.some(n => n.id === e.id)), ...entries]
data.meta.plugin_version = JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version
data.meta.section_order.IMAGE_TOOL = SECTION_ORDER.IMAGE_TOOL
data.meta.image_supplement = { generated_at: new Date().toISOString(), generator: 'scripts/update-image-inventory.mjs' }
writeFileSync(json, JSON.stringify(data, null, 2) + '\n')
const start = '<!-- qqbot-image-inventory:start -->'
const end = '<!-- qqbot-image-inventory:end -->'
const section = start + `\n## 画图提示词（${data.meta.plugin_version}）\n\n` + entries.map(e => {
  const parameters = e.parameters ? `\n参数 prompt：${e.parameters.properties.prompt.description}\n` : ''
  return `\n### ${e.name}\n\n来源：${e.source.join('，')}。${e.cache_note}\n${parameters}\n\`\`\`text\n${e.text}\n\`\`\`\n`
}).join('') + '\n' + end
const current = readFileSync(md, 'utf8')
const first = current.indexOf(start)
const last = current.indexOf(end)
if ((first === -1) !== (last === -1) || (first >= 0 && last <= first)) throw new Error('画图清单标记不配对')
const oldSection = /^## 生图补录（2026-11-11）\r?\n[\s\S]*?(?=^## |$(?![\s\S]))/m
const updated = first >= 0
  ? current.slice(0, first) + section + current.slice(last + end.length)
  : oldSection.test(current) ? current.replace(oldSection, () => section + '\n\n') : current.trimEnd() + '\n\n' + section + '\n'
writeFileSync(md, updated)
