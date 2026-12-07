import { randomUUID } from 'node:crypto'
import { isRecord, readJson, writeJson } from '../storage.ts'
import { validHost, relayBase, relayModel, relaySize } from './relay-config.ts'
import { isLoraId, parseSingleLora, parseStyleLoras } from './hamubox-lora.ts'
import { loraOverrides,nodeList, parseWorkflow } from './comfyui.ts'
import { httpUrl } from './network.ts'
import { OPTIMIZER_TEMPLATE, APPEARANCE_REFINE_TEMPLATE } from './rewrite.ts'
import { IMAGE_DESCRIPTION, IMAGE_PARAMETERS, APPEARANCE_REQUIRED_MESSAGE } from './tool.ts'
import { ImageInputError, BASE_MODELS, FLEX_MODELS, type FlexTuning, type ModelTuning, HAMU_MODELS, FLEX_RESOLUTIONS, FLEX_QUEUES, MODELS, PROMPT_KEYS, PROMPT_STYLES, ASPECT_RATIOS, promptLimit, type ImageSettings, type PromptStyle, type PromptValues } from './types.ts'
import { effectivePromptStyle, optimizerTemplates } from './prompt-styles.ts'
import type { HamuBaseModel, FlexModel, FlexRecipe, FlexRecipes, RoleRecipes } from './types.ts'
export const defaultPrompts: PromptValues = { optimizer: OPTIMIZER_TEMPLATE, optimizerExtra: '', appearanceRefine: APPEARANCE_REFINE_TEMPLATE, toolDescription: IMAGE_DESCRIPTION, toolParamDescription: IMAGE_PARAMETERS.properties.prompt.description, appearanceRequired: APPEARANCE_REQUIRED_MESSAGE }
export interface Stored extends ImageSettings {
  'openai-images': ImageSettings['openai-images'] & {generation:string}
  version: 1; generation: string; prompts: Partial<PromptValues>
  novelai: ImageSettings['novelai'] & {generation:string}
  comfyui: ImageSettings['comfyui'] & {generation:string}
}
export function promptsFor(settings: Stored): PromptValues {
  return { ...defaultPrompts, optimizer: optimizerTemplates[effectivePromptStyle(settings)], ...settings.prompts }
}

export function isDefaultPrompt(key: keyof PromptValues, value: unknown) {
  return value === defaultPrompts[key] || (key === 'optimizer' && Object.values(optimizerTemplates).some(template => template === value))
}
export function promptValue(key: keyof PromptValues, value: unknown): string {
  if (typeof value !== 'string' || value.length > promptLimit(key) || (key !== 'optimizerExtra' && !value.trim())) {
    throw new ImageInputError('提示词为空或过长')
  }
  return value
}
export function string(value: unknown,max:number) {
  if (typeof value !== 'string' || value.length > max) throw new ImageInputError('画图设置无效')
  return value.trim()
}
function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  if (!choices.includes(value as T)) throw new ImageInputError('画图设置无效')
  return value as T
}
function bool(value: unknown) {
  if (typeof value !== 'boolean') throw new ImageInputError('画图设置无效')
  return value
}
function url(value: unknown) {
  const text = string(value,1000)
  try { if (httpUrl(text).search) throw new Error(); return text } catch { throw new ImageInputError('服务地址无效') }
}
function proxy(value:unknown) { return value === '' || value === 'direct' ? value : url(value) }
export function defaults(): Stored {
  return { version:1, enabled:false,backend:'hamubox',ratio:'2:3',proxy:'',generation:randomUUID(), appearances:{},prompts:{},
    'openai-images':{baseUrl:'',model:'',size:null,downloadHost:'',proxy:'',generation:randomUUID()},
    hamubox:{model:HAMU_MODELS[0],resolution:FLEX_RESOLUTIONS[0],queue:FLEX_QUEUES[0]},
    novelai:{model:MODELS[0],proxy:'',generation:randomUUID()},
    comfyui:{baseUrl:'http://127.0.0.1:8188',proxy:'direct',generation:randomUUID(),workflow:null, positive:'',negative:'',randomSeed:true} }
}
export function parseBaseModel(row: Record<string, unknown>, model: FlexModel): HamuBaseModel {
  const result: HamuBaseModel = {}
  if (row.baseModel !== undefined && row.baseModel !== '') result.baseModel = choice(row.baseModel, BASE_MODELS[model])
  const file = row.modelFile
  if (file !== undefined) {
    if (!isRecord(file) || !isLoraId(file.id)) throw new ImageInputError('底模文件无效')
    result.modelFile = { id: file.id, name: string(file.name,200), version: string(file.version,200), base: string(file.base,200),
      selectable: bool(file.selectable), compatible: bool(file.compatible) }
  }
  return result
}
export function parseTuning(value: unknown): ModelTuning {
  if (!isRecord(value)) throw new ImageInputError('画图设置无效')
  const result: ModelTuning = {}
  for (const model of FLEX_MODELS) {
    const row = value[model]
    if (row === undefined) continue
    if (!isRecord(row)) throw new ImageInputError('画图设置无效')
    const tune: FlexTuning = {}
    for (const key of ['sampler','scheduler'] as const) {
      if (row[key] === undefined || row[key] === '') continue
      const token = row[key]
      if (typeof token !== 'string' || !/^[a-z0-9_]{1,40}$/.test(token)) throw new ImageInputError('采样器或调度器无效')
      tune[key] = token
    }
    for (const key of ['steps','cfg'] as const) {
      const n = row[key]
      if (n === undefined) continue
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 1 || n > (key === 'steps' ? 80 : 15)
        || (key === 'steps' && !Number.isInteger(n))) throw new ImageInputError('步数或 CFG 无效')
      tune[key] = n
    }
    if (Object.keys(tune).length || !Object.keys(row).length) result[model] = tune
  }
  return result
}
export function parseFlexRecipe(row: Record<string, unknown>, model: FlexModel): FlexRecipe {
  const recipe: FlexRecipe = parseBaseModel(row, model)
  if (row.roleLora !== undefined) recipe.roleLora = parseSingleLora(row.roleLora)
  if (row.styleLoras !== undefined) recipe.styleLoras = parseStyleLoras(row.styleLoras)
  else if (row.styleLora !== undefined) recipe.styleLoras = [parseSingleLora(row.styleLora)]
  if (row.styleTags !== undefined) {
    const tags = string(row.styleTags, 300)
    if (tags) recipe.styleTags = tags
  }
  return recipe
}

function parseRoleRecipes(value: unknown, warn?: (error: unknown) => void): RoleRecipes {
  if (!isRecord(value)) throw new ImageInputError('角色画图配方无效')
  const result: RoleRecipes = Object.create(null)
  for (const [roleId, rows] of Object.entries(value)) {
    const report = (error: unknown) => { if (!warn) throw error; warn(error) }
    if (!isRecord(rows)) { report(new Error('角色画图配方无效')); continue }
    const models: FlexRecipes = {}
    for (const [key, row] of Object.entries(rows)) {
      try {
        const model = choice(key, FLEX_MODELS)
        if (!isRecord(row)) throw new ImageInputError('角色画图配方无效')
        const recipe = parseFlexRecipe(row, model)
        if (Object.keys(recipe).length) models[model] = recipe
      } catch (error) { report(error) }
    }
    if (Object.keys(models).length) result[roleId] = models
  }
  return result
}

function loadLegacyRoleRecipes(hamu: Record<string, unknown>, warn: (error: unknown) => void): RoleRecipes {
  const result: RoleRecipes = Object.create(null)
  for (const [key, isLora] of [['roleBaseModels', false], ['roleLoras', true]] as const) {
    const value = hamu[key]
    if (!isRecord(value)) continue
    for (const [roleId, rows] of Object.entries(value)) {
      if (!isRecord(rows)) { warn(new Error('角色画图配方无效')); continue }
      for (const [workflow, row] of Object.entries(rows)) {
        try {
          const model = choice(workflow, FLEX_MODELS)
          if (row == null && isLora) continue
          if (!isRecord(row)) throw new ImageInputError('角色画图配方无效')
          const recipe = isLora ? { roleLora: parseSingleLora(row) } : parseBaseModel(row, model)
          if (Object.keys(recipe).length) {
            const models = result[roleId] ??= {}
            models[model] = { ...models[model], ...recipe }
          }
        } catch (error) { warn(error) }
      }
    }
  }
  return result
}
export function parseSettings(raw: Record<string,unknown>, base:Stored, warn?: (err:unknown)=>void): Stored {
  const next = structuredClone(base)
  function field<V>(obj:Record<string,unknown>,key:string,check:(v:unknown)=>V,set:(v:V)=>void) {
    if (!Object.hasOwn(obj,key)) return
    try { set(check(obj[key])) } catch(e) { if (!warn) throw e; warn(e) }
  }
  field(raw,'backend',v=>choice(v,['hamubox','novelai','comfyui','openai-images'] as const),v=>next.backend=v)
  field(raw,'enabled',bool,v=>next.enabled=v)
  field(raw,'proxy',proxy,v=>next.proxy=v)
  field(raw,'ratio',v=>choice(v,ASPECT_RATIOS),v=>next.ratio=v)
  if (Object.hasOwn(raw, 'promptStyle')) {
    next.promptStyle = PROMPT_STYLES.includes(raw.promptStyle as PromptStyle) ? raw.promptStyle as PromptStyle : 'auto'
  }
  if (isRecord(raw.appearances)) {
    const appearances:Record<string,string> = Object.create(null)
    for (const id of Object.keys(raw.appearances)) field(raw.appearances,id,v=>string(v,3000),v=>appearances[id]=v)
    next.appearances=appearances
  }
  if (isRecord(raw.hamubox)) {
    field(raw.hamubox, 'model', value => {
      const model = string(value, 200)
      if (!model) throw new ImageInputError('画图设置无效')
      return warn || model === base.hamubox.model ? model : choice(model, HAMU_MODELS)
    }, model => next.hamubox.model = model)
    field(raw.hamubox, 'tuning', parseTuning, value => next.hamubox.tuning = value)
    if (warn) {
      if (Object.hasOwn(raw.hamubox, 'roleRecipes')) {
        field(raw.hamubox, 'roleRecipes', v => parseRoleRecipes(v, warn), v => next.hamubox.roleRecipes = v)
      } else if (Object.hasOwn(raw.hamubox, 'roleLoras') || Object.hasOwn(raw.hamubox, 'roleBaseModels')) {
        next.hamubox.roleRecipes = loadLegacyRoleRecipes(raw.hamubox, warn)
      }
    }
    field(raw.hamubox, 'resolution', value => choice(value, FLEX_RESOLUTIONS), value => next.hamubox.resolution = value)
    field(raw.hamubox, 'queue', value => choice(value, FLEX_QUEUES), value => next.hamubox.queue = value)
  }
  const r=raw['openai-images'],relay=next['openai-images']
  if(isRecord(r)){
    field(r,'baseUrl',v=>relayBase(string(v,1000)),v=>relay.baseUrl=v)
    field(r,'model',v=>relayModel(string(v,200)),v=>relay.model=v)
    field(r,'size',relaySize,v=>relay.size=v)
    field(r,'proxy',proxy,v=>relay.proxy=v)
    field(r,'downloadHost',v=>{
      const host=string(v,253).toLowerCase()
      if(host && !validHost(host))throw new ImageInputError('请只填写域名，例如 cdn.example.com。')
      return host
    },v=>relay.downloadHost=v)
  }
  const n=raw.novelai, c=raw.comfyui
  if (isRecord(n)) {
    field(n,'proxy',proxy,v=>next.novelai.proxy=v)
    field(n,'model',v=>{
      if (typeof v !== 'string' || !v.trim() || v.length > 200) throw new ImageInputError('画图设置无效')
      if (!warn && v !== base.novelai.model) return choice(v, MODELS)
      return v
    },v=>next.novelai.model=v)
  }
  if (isRecord(c)) {
    field(c,'baseUrl',url,v=>next.comfyui.baseUrl=v)
    field(c,'proxy',proxy,v=>next.comfyui.proxy=v)
    field(c,'randomSeed',bool,v=>next.comfyui.randomSeed=v)
    if (warn && c.workflow != null) field(c,'workflow',parseWorkflow,v=>next.comfyui.workflow=v)
    const nodes=nodeList(next.comfyui.workflow)
    field(c,'loraOverrides',v=>loraOverrides(v,nodes),v=>next.comfyui.loraOverrides=v)
    for (const key of ['positive','negative'] as const) field(c,key,v=>{
      if (v === '' || nodes.some(n=>n.id===v && n.text)) return v as string
      throw new ImageInputError('请选择正面提示词节点')
    },v=>next.comfyui[key]=v)
    if (next.comfyui.positive && next.comfyui.positive===next.comfyui.negative) {
      if (!warn) throw new ImageInputError('正面和负面提示词不能用同一个节点')
      warn(new Error('正面和负面提示词不能用同一个节点')); next.comfyui.negative=''
    }
  }
  return next
}
export function loadSettings(file:string,warn:(err:unknown)=>void, migrate = true) {
  const raw=readJson(file,warn)
  if (!isRecord(raw) || raw.version!==1) return defaults()
  const next=parseSettings(raw,defaults(),warn)
  const prompts=raw.prompts
  if (isRecord(prompts)) for (const key of PROMPT_KEYS) {
    const v=prompts[key]
    if (v !== undefined) {
      try { next.prompts[key] = promptValue(key, v) } catch (error) { warn(error) }
    }
  }
  const oldRelay=raw['openai-images']
  if(isRecord(oldRelay) && typeof oldRelay.generation==='string')next['openai-images'].generation=oldRelay.generation
  let changed=false
  for (const [src,dest] of [[raw,next],[raw.novelai,next.novelai],[raw.comfyui,next.comfyui]] as const) {
    if (isRecord(src) && typeof src.generation==='string' && src.generation) dest.generation=src.generation
    else changed=true
  }
  for (const field of ['rewriteMode','text','modeGeneration','textGeneration']) if (Object.hasOwn(raw,field)) Object.assign(next,{[field]:raw[field]})
  if (changed && migrate) writeJson(file,next)
  return next
}
