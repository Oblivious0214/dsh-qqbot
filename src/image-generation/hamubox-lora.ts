import { ImageInputError } from './types.ts'
import { BackendError } from './network.ts'
import { isRecord } from '../storage.ts'
import { recommendedBases } from './recommended.ts'
import { FLEX_MODELS, MAX_STYLE_LORAS, MODEL_THUMB_PATH, normalizeModelSearchQuery, type HamuJobSettings, type HamuLora, type HamuModelSearchItem, type HamuSettings, recipesFor } from './types.ts'
import { imageType, limitedBytes, networkErrorCode, safeHamuCode, type FetchImage } from './network.ts'

const HAMU_ORIGIN = 'https://api.hamubox.com'
const MODEL_FILES_URL = HAMU_ORIGIN + '/v1/workflow/model-files'

export const isLoraId = (value: unknown): value is string => typeof value === 'string' && /^mf_[0-9A-Za-z]{16}$/.test(value)
const validStrength = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 2
function label(value: unknown, limit: number) {
  return typeof value === 'string' ? value.slice(0, limit) : ''
}
export function parseSingleLora(row: unknown): HamuLora {
  if (!isRecord(row) || !isLoraId(row.id)
    || typeof row.enabled !== 'boolean' || typeof row.selectable !== 'boolean' || typeof row.compatible !== 'boolean'
    || typeof row.triggers !== 'string' || row.triggers.length > 200
    || typeof row.name !== 'string' || row.name.length > 200
    || typeof row.version !== 'string' || row.version.length > 200
    || typeof row.base !== 'string' || row.base.length > 200) throw new ImageInputError('LoRA 设置无效')
  if (!validStrength(row.strength) || (row.clip !== undefined && !validStrength(row.clip))) throw new ImageInputError('强度需在 −2 到 2 之间。')
  return { id: row.id, name: row.name, version: row.version, base: row.base,
    enabled: row.enabled, selectable: row.selectable, compatible: row.compatible, triggers: row.triggers,
    strength: row.strength, ...(row.clip === undefined ? {} : { clip: row.clip }) }
}

export function parseStyleLoras(value: unknown): HamuLora[] {
  if (!Array.isArray(value) || value.length > MAX_STYLE_LORAS) throw new ImageInputError('最多添加 7 个画风 LoRA。')
  const rows = value.map(parseSingleLora)
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new ImageInputError('画风 LoRA 不能重复添加。')
  return rows
}

export function parseLoras(value: unknown): NonNullable<HamuJobSettings['loras']> {
  if (!isRecord(value) || Object.keys(value).some(key => !FLEX_MODELS.some(model => model === key))) throw new ImageInputError('LoRA 设置无效')
  const result: NonNullable<HamuJobSettings['loras']> = {}
  for (const model of FLEX_MODELS) {
    const items = value[model]
    if (items === undefined) continue
    if (!Array.isArray(items) || items.length > 8) throw new ImageInputError('最多选 8 个。')
    const ids = new Set<string>()
    result[model] = items.map(row => {
      const lora = parseSingleLora(row)
      if (ids.has(lora.id)) throw new ImageInputError('LoRA 设置无效')
      ids.add(lora.id)
      return lora
    })
  }
  return result
}

export function resolveRoleLora(settings: HamuSettings, roleId: string): HamuLora | undefined {
  const model = FLEX_MODELS.find(id => id === settings.model)
  return model && recipesFor(settings, roleId)?.[model]?.roleLora
}

export function hamuboxForJob(settings: HamuSettings, roleId: string | undefined): HamuJobSettings {
  const { model, resolution, queue } = settings
  const flexModel = FLEX_MODELS.find(id => id === model)
  if (!flexModel) return { model, resolution, queue }

  const { roleLora, styleLoras, ...recipe } = roleId ? recipesFor(settings, roleId)?.[flexModel] ?? {} : {}
  const { steps, cfg, sampler, scheduler } = settings.tuning?.[flexModel] ?? {}
  const sampling = { ...(steps !== undefined && { steps }), ...(cfg !== undefined && { cfg }),
    ...(sampler !== undefined && { sampler }), ...(scheduler !== undefined && { scheduler }) }
  const base = recipe.baseModel || recipe.modelFile ? {} : recommendedBases[flexModel]
  const active = new Map<string, HamuLora>()
  for (const row of [roleLora, ...(styleLoras ?? [])]) {
    if (row?.enabled && row.selectable && !active.has(row.id)) active.set(row.id, row)
  }
  // If both slots bind the same file, the active row belongs to the role slot.
  const styles = roleLora && active.get(roleLora.id) === roleLora
    ? styleLoras?.filter(row => row.id !== roleLora.id)
    : styleLoras
  return { model, resolution, queue,
    tuning: { [flexModel]: structuredClone({ ...sampling, ...base, ...recipe, ...(styles && { styleLoras: styles }) }) },
    ...(active.size ? { loras: { [flexModel]: structuredClone([...active.values()]) } } : {}) }
}

class LoraSearchError extends ImageInputError {}

async function searchErrorCode(response: Response, key: string): Promise<string | undefined> {
  try {
    const bytes = await limitedBytes(new Response(response.body, { headers: response.headers }), 4096)
    const data = JSON.parse(Buffer.from(bytes).toString('utf8'))
    return safeHamuCode(data?.error?.code ?? data?.code, key) || undefined
  } catch {
    void response.body?.cancel().catch(() => {})
  }
}

function thumbPath(id: string) {
  return `/data/workflow-model-files/${id}/thumb`
}

function searchItem(row: unknown, type: unknown): HamuModelSearchItem | undefined {
  if (!isRecord(row) || !isLoraId(row.id) || row.type !== type || row.source !== 'cloud') return
  const path = thumbPath(row.id)
  const thumbnailUrl = row.thumbnail_url === HAMU_ORIGIN + path || row.thumbnail_url === path
    ? `${MODEL_THUMB_PATH}?id=${row.id}` : undefined
  return { id:row.id, name:label(row.display_name,200)||label(row.name,200), version:label(row.version_name,200),
    base:label(row.base_model,200), selectable:row.selectable===true, compatible:row.compatible!==false, enabled:true,
    strength:validStrength(row.default_strength)?row.default_strength:1,
    triggers:Array.isArray(row.trigger_words)?row.trigger_words.filter(word=>typeof word==='string').join(', ').slice(0,200):'',
    ...(thumbnailUrl ? { thumbnailUrl } : {}) }
}

export async function fetchModelThumb(id: unknown, key: string, signal: AbortSignal, fetcher: FetchImage): Promise<Response> {
  if (!isLoraId(id)) return new Response(null, { status: 404 })
  const response = await fetcher(HAMU_ORIGIN + thumbPath(id), {
    headers: { authorization: 'Bearer ' + key }, redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  })
  const bytes = await limitedBytes(response, 2 * 1024 * 1024)
  return new Response(Buffer.from(bytes), { headers: {
    'content-type': imageType(bytes), 'cache-control': 'private, max-age=300',
    'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
  } })
}

export async function searchLoras(model: unknown, q: unknown, page: unknown, key: string, signal: AbortSignal, fetcher: FetchImage, type: unknown = 'lora', tags: unknown = []) {
  if (type !== 'lora' && type !== (model === 'anima-flex-v1' ? 'diffusion_model' : 'checkpoint')) throw new ImageInputError('模型文件类型无效')
  if (!FLEX_MODELS.some(id => id === model) || typeof q !== 'string' || q.length > 200
    || typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > 1000
    || !Array.isArray(tags) || tags.length > 8 || tags.some(tag => typeof tag !== 'string' || !/^[a-z0-9_-]{1,40}$/i.test(tag))) throw new ImageInputError('LoRA 搜索条件无效')
  const query = normalizeModelSearchQuery(q)
  const subject = type === 'lora' ? 'LoRA ' : '底模'
  const unavailable = `暂时无法读取 HamuBox ${subject}列表`
  const url = new URL(MODEL_FILES_URL)
  url.search = new URLSearchParams({model:String(model),type:String(type),source:'cloud',page:String(page),size:'24'}).toString()
  if (query) url.searchParams.set('q', query)
  for (const tag of tags) url.searchParams.append('tags', tag)
  const deadline = AbortSignal.timeout(15000)
  async function read(target: string, allowMissing = false) {
    let res: Response
    try {
      res = await fetcher(target, {headers:{authorization:'Bearer '+key}, signal:AbortSignal.any([signal, deadline]), redirect:'error'})
    } catch (error) {
      signal.throwIfAborted()
      if (deadline.aborted || (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name))) throw error
      const code = networkErrorCode(error)
      throw new LoraSearchError(`无法连接 HamuBox，请检查网络或代理设置${code ? `（${code}）` : ''}。`)
    }
    if (!res.ok) {
      if ((allowMissing && res.status === 404) || res.status === 401 || res.status === 403 || res.status === 429) {
        void res.body?.cancel().catch(() => {})
        if (res.status === 404) return undefined
        if (res.status === 429) throw new LoraSearchError(`HamuBox ${subject}搜索过于频繁，请稍后重试。`)
        throw new LoraSearchError('HamuBox API Key 无效或无权限。')
      }
      const code = await searchErrorCode(res, key)
      if (res.status === 503) {
        const subject = code === 'catalog_busy' ? '暂时繁忙' : '暂不可用'
        throw new LoraSearchError(`HamuBox 模型目录${subject}（HTTP 503${code ? ` / ${code}` : ''}），请稍后重试。`)
      }
      throw new LoraSearchError(`${unavailable}（HTTP ${res.status}${code ? `，${code}` : ''}）。`)
    }
    return JSON.parse(Buffer.from(await limitedBytes(res,1048576)).toString('utf8'))
  }
  try {
    const id = /\bmf_[0-9A-Za-z]{16}\b/.exec(query)?.[0]
    if (page === 1 && id) {
      const exact = searchItem(await read(MODEL_FILES_URL + '/' + id, true), type)
      if (exact?.id === id) return { items: [exact], more: false }
    }
    const body = await read(url.href)
    if (!Array.isArray(body?.data)) throw new Error()
    const items: HamuModelSearchItem[] = []
    for (const row of body.data.slice(0, 24)) {
      const item = searchItem(row, type)
      if (item) items.push(item)
    }
    return { items, more:page<1000 && (body.has_more ?? (typeof body.total==='number'?page*24<body.total:body.data.length===24))===true }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof Error && error.name === 'AbortError' && !deadline.aborted) throw error
    if (error instanceof LoraSearchError) throw error
    if (deadline.aborted || (error instanceof Error && error.name === 'TimeoutError')) throw new ImageInputError(`HamuBox ${subject}搜索超时，请重试。`)
    const code = networkErrorCode(error)
    if (code) throw new ImageInputError(`无法连接 HamuBox，请检查网络或代理设置（${code}）。`)
    throw new ImageInputError(`${unavailable}。`)
  }
}

const COUNT_TAG = /^(?:\d\+?(?:girl|boy|other)s?|solo|solo focus|multiple (?:girls|boys)|no humans)$/
function splitTags(value: string) {
  return value.split(',').map(word => word.trim()).filter(Boolean)
}

export function cleanLoraTriggers(value: string): string[] {
  return value.split(/[,，]/u).map(fragment => {
    const note = fragment.search(/\p{Script=Han}|(?:\s{2,}|\s*[(（\[【])(?:recommended\s+)?strength\s*[:：]/iu)
    const tag = note < 0 ? fragment : fragment.slice(0, note).replace(/[\s(（\[【]+$/u, '')
    return tag.trim()
  }).filter(tag => tag && !/\bstrength\s*[:：]/iu.test(tag))
}

function uniqueTags(tags: string[]) {
  const unique = new Map<string, string>()
  for (const tag of tags) if (!unique.has(tag.toLowerCase())) unique.set(tag.toLowerCase(), tag)
  return [...unique.values()]
}

export function applyLoras(prompt: string, settings: HamuJobSettings) {
  const model = FLEX_MODELS.find(id=>id===settings.model)
  const rows = model && parseLoras(settings.loras ?? {})[model] || []
  const enabled = rows.filter(row => row.enabled)
  if (enabled.some(row => !row.selectable)) throw new BackendError('这个 LoRA 目前不可用，移除后才能画图。')
  const promptTags = splitTags(prompt)
  const promptWords = new Set(promptTags.map(word => word.toLowerCase()))
  const words = new Set(promptWords)
  const added: string[] = []
  const tuning = model ? settings.tuning?.[model] : undefined
  const legacyStyle = tuning?.styleLoras === undefined ? tuning?.styleLora : undefined
  const styleRows = (tuning?.styleLoras ?? (legacyStyle ? [legacyStyle] : [])).filter(row => row.enabled && row.selectable)
  const styles = new Map(styleRows.map(row => [row.id, row]))
  const hasStyleLora = enabled.some(row => styles.has(row.id))
  const triggerGroups = enabled.map(row => ({ row, triggers: cleanLoraTriggers(row.triggers) }))
  for (const { row, triggers } of triggerGroups) {
    const style = styles.get(row.id)
    // Old snapshots could retain a shadowed style binding with the same ID.
    const isStyle = style?.triggers === row.triggers && style.strength === row.strength && style.clip === row.clip
    const picked = !isStyle && triggers.some(word => promptWords.has(word.toLowerCase()))
    for (const word of picked ? triggers.slice(0, 1) : triggers) {
      if (!words.has(word.toLowerCase())) { words.add(word.toLowerCase()); added.push(word) }
    }
  }
  if (tuning?.modelFile?.selectable === false) throw new BackendError('这个底模文件目前不可用，移除后才能画图。')
  if (hasStyleLora || tuning?.styleTags?.trim()) {
    const ordered = uniqueTags([
      ...triggerGroups.flatMap(({ triggers }) => triggers.filter(word => words.has(word.toLowerCase()))),
      ...(legacyStyle && hasStyleLora ? cleanLoraTriggers(legacyStyle.triggers) : []),
      ...splitTags(tuning?.styleTags ?? ''),
    ])
    const keys = new Set(ordered.map(word => word.toLowerCase()))
    prompt = promptTags.filter(word => !keys.has(word.toLowerCase())).join(', ')
    added.splice(0, added.length, ...ordered)
  }
  return { prompt: insertTags(prompt, added),
    ...(tuning?.baseModel && {base_model:tuning.baseModel}),
    ...(tuning?.modelFile && {model_file_id:tuning.modelFile.id, ...(!tuning.modelFile.compatible && {model_allow_incompatible:true})}),
    ...(tuning?.steps && {steps:tuning.steps}), ...(tuning?.cfg && {cfg:tuning.cfg}),
    ...(tuning?.sampler && {sampler:tuning.sampler}), ...(tuning?.scheduler && {scheduler:tuning.scheduler}), ...(enabled.length ? {loras:enabled.map(row=>({id:row.id,strength:row.strength,...(row.clip===undefined?{}:{secondary_strength:row.clip})}))} : {}) }
}

// Character tags work best right after the count tags (1girl, solo), not after trailing sentences.
function insertTags(prompt: string, tags: string[]) {
  if (!tags.length) return prompt
  const parts = prompt.split(',')
  let at = -1
  for (let i = 0; i < Math.min(parts.length, 12); i++) if (COUNT_TAG.test(parts[i]!.trim().toLowerCase())) at = i
  if (at < 0) return [prompt, ...tags].filter(Boolean).join(', ')
  return [...parts.slice(0, at + 1), ' ' + tags.join(', '), ...parts.slice(at + 1)].join(',')
}
