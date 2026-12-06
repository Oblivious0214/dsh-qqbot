import { ImageInputError } from './types.ts'
import { open } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import { parseRole, type Role, type RoleLibrary } from '../roles.ts'

const FILE_LIMIT = 262_144
const TEXT_LIMIT = 20_000
const NO_FILE = '找不到该角色的设定文件，请刷新角色列表后重试。'
const FILE_TOO_LARGE = '角色设定文件超过 256 KiB，暂不支持自动提取。'
const NO_CONTENT = '该角色暂未填写人设内容，无法提取外观。'
const DYNAMIC_NOTE = '【以下为条件触发或动态条目，仅供参考；只保留跨场景稳定的固定外观，忽略临时换装、场景状态与互斥形态】'
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*)$/m
const APPEARANCE_FIELD = /外观|外貌|形象|发型|发色|头发|瞳色|眼睛|肤色|身材|体型|身高|服装|穿搭|服饰|换装|配色|翅膀|尾巴|兽耳|发饰|头饰|形态/

async function readRole(roles: RoleLibrary, roleId: string) {
  const file = roles.loadedFileFor(roleId)
  if (!file) throw new ImageInputError(NO_FILE)
  const handle = await open(file, 'r').catch(error => {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') throw new ImageInputError(NO_FILE)
    throw error
  })
  try {
    if ((await handle.stat()).size > FILE_LIMIT) throw new ImageInputError(FILE_TOO_LARGE)
    const bytes = Buffer.alloc(FILE_LIMIT + 1)
    let used = 0
    while (used < bytes.length) {
      const { bytesRead } = await handle.read(bytes, used, bytes.length - used, used)
      if (!bytesRead) break
      used += bytesRead
    }
    if (used > FILE_LIMIT) throw new ImageInputError(FILE_TOO_LARGE)
    const name = basename(file)
    const fallbackId = name === 'ROLE.md' ? basename(dirname(file)) : name.replace(/\.md$/i, '')
    const role = parseRole(bytes.toString('utf8', 0, used), fallbackId, true)
    if (role?.id !== roleId) throw new ImageInputError(NO_FILE)
    return role
  } finally {
    await handle.close()
  }
}

function dynamicParagraphs(dynamics: Role['dynamics']) {
  if (!dynamics) return []
  return [
    ...dynamics.entries.filter(entry => entry.text.trim()).map(entry => `${entry.name}\n${entry.text.trim()}`),
    ...dynamics.fields.filter(field => APPEARANCE_FIELD.test(`${field.name} ${field.initial} ${field.updateRule ?? ''}`))
      .map(field => `${field.name}：${field.initial}${field.updateRule ? `\n${field.updateRule}` : ''}`),
  ]
}

function appearanceParagraphs(role: Role) {
  const preferred: string[] = []
  const other: string[] = []
  let appearanceDepth = 0
  for (const section of role.persona.split(/\n(?= {0,3}#{1,6}[ \t])/)) {
    const title = HEADING.exec(section)
    if (title) {
      const depth = title[1]!.length
      if (appearanceDepth && depth <= appearanceDepth) appearanceDepth = 0
      if (!appearanceDepth && /外观|外貌|形象/.test(title[2] ?? '')) appearanceDepth = depth
    }
    const destination = appearanceDepth ? preferred : other
    destination.push(...section.split(/\n[ \t]*\n/).map(part => part.trim()).filter(Boolean))
  }
  return [...preferred, role.description, ...other].filter(Boolean)
}

export async function appearanceInput(roles: RoleLibrary, roleId: string) {
  const role = await readRole(roles, roleId)
  const dynamic = dynamicParagraphs(role.dynamics)
  const staticParts = appearanceParagraphs(role)
  if (!staticParts.length && !dynamic.length) throw new ImageInputError(NO_CONTENT)

  let text = ''
  let truncated = false
  const separator = () => text ? '\n\n' : ''
  for (const part of staticParts) {
    const space = TEXT_LIMIT - text.length - separator().length
    if (part.length <= space) {
      text += separator() + part
    } else {
      if (space > 0) text += separator() + part.slice(0, space).replace(/[\uD800-\uDBFF]$/, '')
      truncated = true
      break
    }
  }
  let note = DYNAMIC_NOTE
  for (const part of dynamic) {
    const paragraph = note ? `${note}\n\n${part}` : part
    if (text.length + separator().length + paragraph.length > TEXT_LIMIT) {
      truncated = true
      continue
    }
    text += separator() + paragraph
    note = ''
  }
  return { input: { roleName: role.name, text }, truncated }
}
