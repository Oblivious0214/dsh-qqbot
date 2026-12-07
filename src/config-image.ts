import { isRecord } from './json-record.ts'
import { parseSingleLora } from './image-generation/hamubox-lora.ts'
import { defaultPrompts, parseBaseModel, parseFlexRecipe, parseTuning, promptValue, string, type Stored } from './image-generation/settings.ts'
import { ASPECT_RATIOS, FLEX_MODELS, FLEX_QUEUES, FLEX_RESOLUTIONS, HAMU_MODELS, PROMPT_KEYS, PROMPT_STYLES,
  type FlexModel, type HamuSettings, type ImageSettings, type PromptKey, type PromptValues, type FlexRecipes, recipesFor } from './image-generation/types.ts'

export interface PackageImageSettings extends Partial<Pick<ImageSettings, 'ratio' | 'promptStyle'>> {
  hamubox?: Partial<Pick<HamuSettings, 'model' | 'resolution' | 'queue' | 'tuning'>>
}
export interface PackageImage {
  prompts?: Partial<PromptValues>
  settings?: PackageImageSettings
}
export interface PackageRoleImage {
  appearance?: string
  hamubox?: { recipes: FlexRecipes }
}

function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!isRecord(value) || Object.keys(value).some(key => !keys.includes(key))) throw new TypeError('画图配置含有无效或不支持的字段')
  return value
}
function choice<T extends string>(value: unknown, values: readonly T[]): T {
  const matched = values.find(entry => entry === value)
  if (matched === undefined) throw new TypeError('画图配置选项无效')
  return matched
}
const fileKeys = ['id', 'name', 'version', 'base', 'selectable', 'compatible']
const loraKeys = [...fileKeys, 'enabled', 'strength', 'clip', 'triggers']
function flexRows<T>(value: unknown, parse: (row: unknown, model: FlexModel) => T): Partial<Record<FlexModel, T>> {
  return Object.fromEntries(Object.entries(record(value, FLEX_MODELS)).map(([key, row]) => [key, parse(row, key as FlexModel)]))
}

export function parsePackageImage(value: unknown): PackageImage | undefined {
  const row = record(value, ['prompts', 'settings'])
  const result: PackageImage = {}
  if (row.prompts !== undefined) {
    const entries = Object.entries(record(row.prompts, PROMPT_KEYS))
    if (entries.length) result.prompts = Object.fromEntries(entries.map(([key, raw]) => [key, promptValue(key as PromptKey, raw)]))
  }
  if (row.settings !== undefined) {
    const raw = record(row.settings, ['ratio', 'promptStyle', 'hamubox'])
    const settings: PackageImageSettings = {}
    if (raw.ratio !== undefined) settings.ratio = choice(raw.ratio, ASPECT_RATIOS)
    if (raw.promptStyle !== undefined) settings.promptStyle = choice(raw.promptStyle, PROMPT_STYLES)
    if (raw.hamubox !== undefined) {
      const source = record(raw.hamubox, ['model', 'resolution', 'queue', 'tuning'])
      const hamu: NonNullable<PackageImageSettings['hamubox']> = {}
      if (source.model !== undefined) hamu.model = choice(source.model, HAMU_MODELS)
      if (source.resolution !== undefined) hamu.resolution = choice(source.resolution, FLEX_RESOLUTIONS)
      if (source.queue !== undefined) hamu.queue = choice(source.queue, FLEX_QUEUES)
      if (source.tuning !== undefined) {
        const tuning = flexRows(source.tuning, value => {
          return record(value, ['baseModel', 'modelFile', 'styleTags', 'styleLora', 'steps', 'cfg', 'sampler', 'scheduler'])
        })
        hamu.tuning = parseTuning(tuning)
      }
      if (Object.keys(hamu).length) settings.hamubox = hamu
    }
    if (Object.keys(settings).length) result.settings = settings
  }
  return result.prompts || result.settings ? result : undefined
}

export function parsePackageRoleImage(value: unknown): PackageRoleImage {
  const row = record(value, ['appearance', 'hamubox'])
  const result: PackageRoleImage = {}
  if (row.appearance !== undefined) result.appearance = string(row.appearance, 3000)
  if (row.hamubox !== undefined) {
    const hamu = record(row.hamubox, ['recipes', 'loras', 'baseModels'])
    if (hamu.recipes !== undefined) {
      if (hamu.loras !== undefined || hamu.baseModels !== undefined) throw new TypeError('角色画图配方格式重复')
      result.hamubox = { recipes: flexRows(hamu.recipes, (raw, model) => {
        const recipe = record(raw, ['baseModel', 'modelFile', 'roleLora', 'styleLora', 'styleLoras', 'styleTags'])
        if (recipe.modelFile !== undefined) record(recipe.modelFile, fileKeys)
        if (recipe.roleLora !== undefined) record(recipe.roleLora, loraKeys)
        if (recipe.styleLora !== undefined) record(recipe.styleLora, loraKeys)
        if (Array.isArray(recipe.styleLoras)) for (const lora of recipe.styleLoras) record(lora, loraKeys)
        return parseFlexRecipe(recipe, model)
      }) }
    } else if (hamu.loras !== undefined || hamu.baseModels !== undefined) {
      const loras = hamu.loras === undefined ? {} : flexRows(hamu.loras, raw => parseSingleLora(record(raw, loraKeys)))
      const bases = hamu.baseModels === undefined ? {} : flexRows(hamu.baseModels, (raw, model) => {
        const base = record(raw, ['baseModel', 'modelFile'])
        if (base.modelFile !== undefined) record(base.modelFile, fileKeys)
        return parseBaseModel(base, model)
      })
      const recipes: FlexRecipes = {}
      for (const model of FLEX_MODELS) {
        const base = bases[model]
        const roleLora = loras[model]
        if (base || roleLora) recipes[model] = { ...base, ...(roleLora && { roleLora }) }
      }
      result.hamubox = { recipes }
    }
  }
  return result
}

export function globalPackageImage(settings: Stored): PackageImage {
  const { model, resolution, queue, tuning } = settings.hamubox
  const prompts = { optimizerExtra: defaultPrompts.optimizerExtra, ...settings.prompts }
  return { prompts, settings: { ratio: settings.ratio, promptStyle: settings.promptStyle ?? 'auto',
    hamubox: { ...(HAMU_MODELS.some(id => id === model) && { model }), resolution, queue, ...(tuning !== undefined && { tuning: parseTuning(tuning) }) } } }
}

export function rolePackageImage(settings: Stored, id: string): PackageRoleImage | undefined {
  const appearance = Object.hasOwn(settings.appearances, id) ? settings.appearances[id] : undefined
  const recipes = recipesFor(settings.hamubox, id)
  if (appearance === undefined && !recipes) return
  return { ...(appearance !== undefined && { appearance }), ...(recipes && { hamubox: { recipes } }) }
}

export function applyPackageImage(settings: Stored, image: PackageImage): void {
  Object.assign(settings.prompts, image.prompts)
  if (image.settings?.ratio !== undefined) settings.ratio = image.settings.ratio
  if (image.settings?.promptStyle !== undefined) settings.promptStyle = image.settings.promptStyle
  if (image.settings?.hamubox) {
    const { tuning, ...fields } = image.settings.hamubox
    Object.assign(settings.hamubox, fields)
    if (tuning) settings.hamubox.tuning = { ...settings.hamubox.tuning, ...tuning }
  }
}

export function applyRolePackageImage(settings: Stored, id: string, image: PackageRoleImage): void {
  const { appearance, hamubox } = image
  if (appearance !== undefined) settings.appearances = { ...settings.appearances, [id]: appearance }
  if (hamubox) {
    const recipes = Object.keys(hamubox.recipes).length ? { ...recipesFor(settings.hamubox, id) } : {}
    for (const model of FLEX_MODELS) {
      const recipe = hamubox.recipes[model]
      if (!recipe) continue
      if (Object.keys(recipe).length) {
        const previousStyles = recipes[model]?.styleLoras
        recipes[model] = previousStyles !== undefined && recipe.styleLoras === undefined
          ? { ...recipe, styleLoras: previousStyles }
          : recipe
      }
      else delete recipes[model]
    }
    settings.hamubox.roleRecipes = { ...settings.hamubox.roleRecipes, [id]: recipes }
    if (!Object.keys(recipes).length) delete settings.hamubox.roleRecipes[id]
  }
}
