/** 配置包预览和提交。角色、预设与画图文件共用可恢复的写入事务。 */
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { QqbotData } from './content.ts'
import { type ConfigEntry, type ConfigOptions, type ConfigPreview, type ConfigResult } from './config-types.ts'
import { type JailbreakPreset, type PresetDraft } from './presets.ts'
import { parseRole, renderRole } from './roles.ts'
import { isRecord, writeText } from './storage.ts'

import { digest } from './role-dynamics/history.ts'
import { recoverConfigurationFiles } from './config-import-recovery.ts'
import { parseConfigurationPackage, serializeRoleConfiguration, type PackageRole } from './config-package.ts'
import { applyPackageImage, applyRolePackageImage, type PackageImage } from './config-image.ts'
import { loadSettings } from './image-generation/settings.ts'
import { progressDirectory } from './role-transactions.ts'
import type { RoleDynamicsService, RolePersistencePort } from './role-dynamics/service.ts'
interface PlannedRole { draft: PackageRole; existingId?: string }
interface Plan { readonly preview: ConfigPreview; readonly presets: readonly PresetDraft[]; readonly roles: readonly PlannedRole[]; readonly image?: PackageImage }
type ImportFault = (stage: 'roles' | 'image' | 'presets' | 'committed') => void

export function imageSettingsFile(data: QqbotData) { return join(dirname(data.roles.dir), 'image-connection.json') }

function optionsOf(value: unknown): ConfigOptions {
  if (!isRecord(value) || typeof value['presets'] !== 'boolean' || typeof value['roles'] !== 'boolean'
    || (value.conflict !== 'skip' && value.conflict !== 'copy' && value.conflict !== 'overwrite')
    || (value.image !== undefined && typeof value.image !== 'boolean')) throw new TypeError('请选择要导入的内容和重名处理方式')
  return { roles: value.roles, presets: value.presets, conflict: value.conflict, ...(value.image !== undefined && { image: value.image }) }
}

function copyName(name: string, names: Set<string>): string {
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '（导入）' : `（导入 ${n}）`
    const candidate = name.slice(0, 64 - suffix.length).trimEnd() + suffix
    if (!names.has(candidate)) return candidate
  }
}

function planImport(data: QqbotData, value: unknown, rawOptions: unknown): Plan {
  recoverConfigurationImports(data)
  const config = parseConfigurationPackage(value)
  const options = optionsOf(rawOptions)
  data.roles.reload()
  const baseline = data.presets.importBaseline()
  const entries: ConfigEntry[] = []
  const presetNames = new Set(data.presets.list().map(p => p.name))
  const roleNames = new Set(data.roles.list().map(r => r.name))
  const presets: PresetDraft[] = []
  const roles: PlannedRole[] = []
  const reservedPresets = new Set([...presetNames, ...config.presets.map(p => p.name)])
  const reservedRoles = new Set([...roleNames, ...config.roles.map(r => r.name)])
  for (const preset of options.presets ? config.presets : []) {
    const skip = presetNames.has(preset.name) && options.conflict !== 'copy'
    const target = presetNames.has(preset.name) && !skip ? copyName(preset.name, reservedPresets) : preset.name
    entries.push({ kind: 'preset', name: preset.name, target, status: skip ? 'skip' : 'add' })
    presetNames.add(target)
    reservedPresets.add(target)
    if (!skip) presets.push({ ...preset, name: target })
  }
  for (const role of options.roles ? config.roles : []) {
    const skip = roleNames.has(role.name) && options.conflict === 'skip'
    const matches = data.roles.list().filter(local => local.name === role.name)
    if (options.conflict === 'overwrite' && matches.length > 1) throw new Error(`本地有多个同名角色「${role.name}」，请先整理角色名称`)
    const existingId = options.conflict === 'overwrite' ? matches[0]?.id : undefined
    const target = roleNames.has(role.name) && options.conflict === 'copy' ? copyName(role.name, reservedRoles) : role.name
    entries.push({ kind: 'role', name: role.name, target, status: skip ? 'skip' : existingId ? 'update' : 'add', ...(role.image && { image: true }) })
    roleNames.add(target)
    if (skip) continue
    reservedRoles.add(target)
    roles.push({ draft: { ...role, name: target }, ...(existingId && { existingId }) })
  }
  const image = options.image !== false ? config.image : undefined
  const summary = config.image && { prompts: Object.keys(config.image.prompts ?? {}),
    settings: [...Object.keys(config.image.settings ?? {}).filter(key => key !== 'hamubox'),
      ...Object.keys(config.image.settings?.hamubox ?? {}).map(key => `hamubox.${key}`)] }
  const imageFile = imageSettingsFile(data)
  // 同一预览对应同一资料库和选项。其他窗口修改后要求重新预览，避免导入与预览不一致。
  const revision = createHash('sha256').update(JSON.stringify({ config, options, entries,
    files: data.roles.contents(), presetState: baseline.state, presetDisk: baseline.disk, presets: data.presets.list(), roles: data.roles.list(),
    currentPreset: data.presets.currentId,
    imageDisk: (image || roles.some(role => role.draft.image)) && existsSync(imageFile) ? createHash('sha256').update(readFileSync(imageFile)).digest('hex') : null,
  })).digest('hex')
  return { preview: { entries, revision, ...(summary && { image: summary }) }, presets, roles, ...(image && { image }) }
}

export function previewConfiguration(data: QqbotData, value: unknown, options: unknown): ConfigPreview {
  return planImport(data, value, options).preview
}

function checkedPlan(data: QqbotData, value: unknown, options: unknown, revision: unknown): Plan {
  const plan = planImport(data, value, options)
  if (revision !== plan.preview.revision) throw new Error('资料库或导入选项已变化，请重新预览后导入')
  return plan
}

function prepareImport(data: QqbotData, plan: Plan) {
  const updated = plan.roles.filter(role => role.existingId).length
  const result: ConfigResult = { presets: plan.presets.length, roles: plan.roles.length - updated,
    skipped: plan.preview.entries.filter(e => e.status === 'skip').length, ...(updated && { updated }), ...(plan.image && { image: true }) }
  const presetIds = new Set(data.presets.list().map(p => p.id))
  const newId = (prefix: string, taken: Set<string>, available: (id: string) => boolean = () => true): string => {
    for (;;) {
      const id = `${prefix}-${randomBytes(4).toString('hex')}`
      if (!taken.has(id) && available(id)) { taken.add(id); return id }
    }
  }
  const presets: JailbreakPreset[] = plan.presets.map(p => ({ ...p, id: newId('p', presetIds) }))
  const roleIds = new Set(data.roles.list().map(r => r.id))
  const roles = plan.roles.map(({ draft, existingId }) => {
    const id = existingId ?? newId('r', roleIds, id => !existsSync(join(data.roles.dir, id)) && !existsSync(join(data.roles.dir, `${id}.md`)))
    data.roles.assertReady(id)
    const existing = existingId ? data.roles.get(existingId) : undefined
    const file = data.roles.loadedFileFor(id) ?? join(data.roles.dir, id, 'ROLE.md')
    const { image, ...shared } = draft
    const role = { ...shared, id, ...(existing?.voice !== undefined && { voice: existing.voice }),
      ...(existing?.memePacks !== undefined && { memePacks: existing.memePacks }),
      ...(draft.dynamics === undefined && existing?.dynamics && { dynamics: existing.dynamics }) }
    const text = renderRole(role, existing ? readFileSync(file, 'utf8') : undefined)
    // 和实际文件解析器往返，拒绝不能完整保留的内容。
    const parsed = parseRole(text, id)
    if (!parsed || digest(serializeRoleConfiguration(parsed)) !== digest(serializeRoleConfiguration(role))) throw new TypeError(`角色“${role.name}”的内容无法完整保存`)
    return { id, file, text, create: !existing, image, dynamics: existing && role.dynamics && digest(existing.dynamics ?? null) !== digest(role.dynamics)
      ? role.dynamics : undefined, priorDynamics: existing?.dynamics }
  })
  const dir = dirname(data.roles.dir)
  const presetFile = join(dir, 'presets.json')
  const savePresets = presets.length > 0 || !!roles.length && !existsSync(presetFile)
  const imageFile = imageSettingsFile(data)
  const saveImage = !!plan.image || roles.some(role => role.image)
  let imageText: string | undefined
  if (saveImage) {
    const raw: unknown = existsSync(imageFile) ? JSON.parse(readFileSync(imageFile, 'utf8').replace(/^\uFEFF/, '')) : undefined
    if (raw !== undefined && (!isRecord(raw) || raw.version !== 1)) throw new Error('本地画图配置版本无效，请先检查画图设置')
    const next = loadSettings(imageFile, () => {}, false)
    if (plan.image) applyPackageImage(next, plan.image)
    for (const role of roles) if (role.image) applyRolePackageImage(next, role.id, role.image)
    const { settings, prompts } = plan.image ?? {}
    const roleImages = roles.some(role => role.image)
    const { mode: _mode, ...stored } = isRecord(raw) ? raw : {}
    const image = isRecord(raw) ? {
      ...stored,
      ...(prompts && { prompts: next.prompts }),
      ...(settings?.ratio !== undefined && { ratio: next.ratio }),
      ...(settings?.promptStyle !== undefined && { promptStyle: next.promptStyle }),
      ...(roleImages && { appearances: next.appearances }),
      hamubox: next.hamubox,
    } : next
    imageText = `${JSON.stringify(image, undefined, 2)}\n`
  }
  return { result, roles, presets, presetFile, savePresets, imageFile, imageText, dynamicRoles: roles.filter(role => role.dynamics !== undefined) }
}

function beginWrite(data: QqbotData, prepared: ReturnType<typeof prepareImport>) {
  const { roles, presets, presetFile, savePresets, imageFile, imageText, dynamicRoles } = prepared
  const paths = [...roles.map(role => role.create ? dirname(role.file) : role.file),
    ...dynamicRoles.map(role => progressDirectory(dirname(data.roles.dir), role.id)),
    ...(savePresets ? [presetFile] : []), ...(imageText ? [imageFile] : [])]
  if (!paths.length) return
  const tx = data.roles.fileTransactions.prepare(paths, { kind: 'config-import', roles: roles.map(role => role.id), presets: presets.map(p => p.id) })
  try {
    for (const role of roles) tx.expectFile(role.file, role.text, role.create)
    if (imageText) tx.expectFile(imageFile, imageText)
    if (savePresets) {
      const before = data.presets.snapshot()
      tx.expectFile(presetFile, `${JSON.stringify({ ...before, presets: [...before.presets, ...presets] }, undefined, 2)}\n`)
    }
    return tx
  } catch (error) { tx.endAttempt(); throw error }
}

function finishWrite(data: QqbotData, prepared: ReturnType<typeof prepareImport>, fault: ImportFault) {
  for (const role of prepared.roles) {
    if (role.create) {
      mkdirSync(data.roles.dir, { recursive: true })
      mkdirSync(dirname(role.file))
    }
    writeText(role.file, role.text)
  }
  fault('roles')
  if (prepared.imageText) writeText(prepared.imageFile, prepared.imageText)
  fault('image')
  if (prepared.savePresets) data.presets.appendImported(prepared.presets)
  fault('presets')
}

function rollbackImport(data: QqbotData, tx: NonNullable<ReturnType<typeof beginWrite>>, error: unknown): never {
  try { tx.rollback(); data.presets.reload(); data.roles.reload() }
  catch (recovery) {
    throw new Error('导入未完成，原件和恢复清单已保留；请检查角色事务备份', { cause: new AggregateError([error, recovery]) })
  }
  throw error
}

export function importConfiguration(data: QqbotData, value: unknown, options: unknown, revision: unknown, fault: ImportFault = () => {}): ConfigResult {
  const prepared = prepareImport(data, checkedPlan(data, value, options, revision))
  if (prepared.dynamicRoles.some(role => existsSync(progressDirectory(dirname(data.roles.dir), role.id)))) throw new Error('动态角色覆盖需要通过宿主事务提交')
  const tx = beginWrite(data, prepared)
  if (!tx) return prepared.result
  try { finishWrite(data, prepared, fault); tx.commit(); fault('committed') }
  catch (error) { if (!tx.committed) rollbackImport(data, tx, error) }
  finally { tx.endAttempt(); data.roles.reload() }
  return prepared.result
}

export async function importConfigurationWithDynamics(data: QqbotData, value: unknown, options: unknown, revision: unknown,
  host?: { core: RoleDynamicsService; prepareRole(id: string): Promise<void> }): Promise<ConfigResult> {
  const initial = prepareImport(data, checkedPlan(data, value, options, revision))
  if (!host || !initial.dynamicRoles.length) return importConfiguration(data, value, options, revision)
  const ids = initial.dynamicRoles.map(role => role.id)
  for (const id of ids) await host.prepareRole(id)
  return host.core.withRolesPersistence(async portFor => {
    const ports = new Map<string, RolePersistencePort>(ids.map(id => [id, portFor(id)]))
    for (const port of ports.values()) await port.prepare()
    const prepared = prepareImport(data, checkedPlan(data, value, options, revision))
    const tx = beginWrite(data, prepared)!
    for (const role of prepared.roles) data.roles.reserve(role.id, true)
    try {
      const reset: typeof prepared.dynamicRoles = []
      for (const role of prepared.dynamicRoles) {
        if (!role.priorDynamics) continue
        const port = ports.get(role.id)!
        if (port.plan(role.dynamics!).compatible) port.approve(role.dynamics!)
        else { await port.reset(role.dynamics!); reset.push(role) }
      }
      checkedPlan(data, value, options, revision)
      finishWrite(data, prepared, () => {})
      for (const role of reset) ports.get(role.id)!.approve(role.dynamics!)
      tx.commit()
    } catch (error) {
      if (!tx.committed) {
        try { rollbackImport(data, tx, error) }
        finally { for (const port of ports.values()) port.invalidate() }
      }
    } finally {
      for (const role of prepared.roles) data.roles.reserve(role.id, false)
      tx.endAttempt(); data.roles.reload()
    }
    return prepared.result
  })
}

/** 旧版导入清单仍可恢复。新导入复用角色事务的恢复入口。 */
export function recoverConfigurationImports(data: QqbotData): void {
  if (recoverConfigurationFiles(data.roles.dir)) { data.presets.reload(); data.roles.reload() }
}
