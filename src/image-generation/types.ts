export class ImageInputError extends Error {}

export const IMAGE_PATH = '/api/qqbot/images'
export const IMAGE_SETTINGS_PATH = '/api/qqbot/image-settings'
export const MODEL_THUMB_PATH = IMAGE_SETTINGS_PATH + '/thumb'

export function normalizeModelSearchQuery(query: string): string {
  return query.trim().replace(/\.safetensors$/i, '').trim()
}
export const ASPECT_RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9'] as const
export type AspectRatio = typeof ASPECT_RATIOS[number]
export const PROMPT_STYLES = ['auto', 'anima', 'hybrid', 'tags', 'compat'] as const
export type PromptStyle = typeof PROMPT_STYLES[number]
export const FLEX_MODELS = ['anima-flex-v1', 'illustrious-flex-v1', 'noobai-flex-v1'] as const
export const HAMU_NAI_MODELS = ['nai-diffusion-5-full', 'nai-diffusion-5-curated'] as const
export const HAMU_MODELS = [...FLEX_MODELS, ...HAMU_NAI_MODELS] as const
export const isHamuNai = (model: string | undefined) => HAMU_NAI_MODELS.some(id => id === model)
export const FLEX_RESOLUTIONS = ['1024p', '1536p', '2048p'] as const
export const FLEX_QUEUES = ['priority', 'default'] as const
export type FlexQueue = typeof FLEX_QUEUES[number]
export const MAX_STYLE_LORAS = 7
export interface HamuLora {
  id: string; name: string; version: string; base: string; selectable: boolean; compatible: boolean
  enabled: boolean; strength: number; clip?: number; triggers: string
}
export type HamuModelSearchItem = HamuLora & { thumbnailUrl?: string }
export type FlexModel = typeof FLEX_MODELS[number]
export const BASE_MODELS: Record<FlexModel, string[]> = {
  'anima-flex-v1': ['anima_base','miaomiao_harem_anima_1_4','miaomiao_harem_anima_8step_1_0','miaomiao_realskin_anima_1_1','miaomiao_3d_harem'],
  'illustrious-flex-v1': ['miaomiao_realskin_eps_v1_4','miaomiao_realskin_eps_v1_3','illustrious_xl_v1_0'],
  'noobai-flex-v1': ['miaomiao_realskin_ckn_eps_ve1_0','noobai_xl_v1_0'],
}
export type HamuModelFile = Pick<HamuLora, 'id'|'name'|'version'|'base'|'selectable'|'compatible'>
export interface HamuBaseModel {
  baseModel?: string
  modelFile?: HamuModelFile
}
export interface FlexRecipe extends HamuBaseModel {
  roleLora?: HamuLora
  styleLoras?: HamuLora[]
  styleTags?: string
}
export type FlexRecipes = Partial<Record<FlexModel, FlexRecipe>>
export type RoleRecipes = Record<string, FlexRecipes>
export interface FlexTuning {
  steps?: number
  cfg?: number
  sampler?: string
  scheduler?: string
}
export type ModelTuning = Partial<Record<FlexModel, FlexTuning>>
export interface HamuSettings {
  model: string
  resolution: typeof FLEX_RESOLUTIONS[number]
  queue: FlexQueue
  tuning?: ModelTuning
  roleRecipes?: RoleRecipes
}
export function recipesFor(settings: HamuSettings, roleId: string): FlexRecipes | undefined {
  const recipes = settings.roleRecipes
  return recipes && Object.hasOwn(recipes, roleId) ? recipes[roleId] : undefined
}
// Keep the resolved shape used by historical jobs, including snapshots without a queue.
export type HamuJobSettings = Omit<HamuSettings, 'roleRecipes' | 'tuning' | 'queue'> & {
  queue?: FlexQueue
  tuning?: Partial<Record<FlexModel, FlexTuning & Omit<FlexRecipe, 'roleLora'> & { styleLora?: HamuLora }>>
  loras?: Partial<Record<FlexModel, HamuLora[]>>
}
export interface RelaySettings {
  baseUrl:string; model:string; size:readonly [number,number]|null; downloadHost:string; proxy:string
}
export interface ImageSettings {
  'openai-images':RelaySettings
  hamubox: HamuSettings
  backend: Backend
  enabled: boolean
  ratio: AspectRatio
  proxy: string
  novelai: { model: string; proxy: string }
  comfyui: ComfySettings
  appearances: Record<string, string>
  promptStyle?: PromptStyle
}
export const PROMPT_KEYS = ['optimizer', 'optimizerExtra', 'appearanceRefine', 'toolDescription', 'toolParamDescription', 'appearanceRequired'] as const
export type PromptKey = typeof PROMPT_KEYS[number]
export type PromptValues = Record<PromptKey, string>
export const promptLimit = (key: PromptKey) => key === 'toolParamDescription' ? 500 : 4000
export interface ImageSettingsView extends Omit<ImageSettings, 'comfyui'> {
  promptStyle: PromptStyle
  effectivePromptStyle: Exclude<PromptStyle, 'auto'>
  comfyui: Omit<ComfySettings, 'workflow'> & { nodes: WorkflowNode[]; count: number }
  prompts: PromptValues
  defaultPrompts: PromptValues
  customPrompts: Record<PromptKey, boolean>
  hasKey: boolean
  hasToken: boolean
  hasRelayKey: boolean
}
export interface ImageJobView {
  id: string
  turn: number
  startSeq: number
  role: string
  ratio?: AspectRatio
  status: 'generating' | 'ready' | 'failed' | 'unknown' | 'paused' | 'confirm' | 'dismissed'
  prompt?: string
  negativePrompt?: string
  hamuNai?: boolean
  canResume?: boolean
  canRegenerate?: boolean
  submittedPrompt?: string
  error?: string
}
export type Backend = 'hamubox' | 'novelai' | 'comfyui' | 'openai-images'
export type Workflow = Record<string, { class_type: string; inputs: Record<string, unknown>; _meta?: { title?: string } }>
export interface LoraOverride { enabled:boolean; strength_model?:number; strength_clip?:number }
export interface WorkflowNode { lora?:{name:string; model:number|null; clip?:number|null}; id: string; title: string; type: string; text: boolean }
export interface ComfySettings { loraOverrides?: Record<string,LoraOverride>; baseUrl: string; proxy: string; workflow: Workflow | null; positive: string; negative: string; randomSeed: boolean }
export const MODELS = ['nai-diffusion-4-5-full','nai-diffusion-4-5-curated','nai-diffusion-4-full','nai-diffusion-4-curated-preview','nai-diffusion-3'] as const
export const SIZES: Record<AspectRatio, readonly [number, number]> = { '1:1':[1024,1024], '2:3':[832,1216], '3:2':[1216,832], '3:4':[896,1152], '4:3':[1152,896], '9:16':[768,1344], '16:9':[1344,768] }
