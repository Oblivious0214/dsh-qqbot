import { setTimeout as delay } from 'node:timers/promises'
import { BackendError, imageResponseReason, imageType, limitedBytes, safeHamuCode, type FetchImage } from './network.ts'
import { safeImageDiagnostic, type ImagePrompts } from './rewrite.ts'
import { FLEX_MODELS, FLEX_RESOLUTIONS, FLEX_QUEUES, isHamuNai, SIZES, type HamuJobSettings, type AspectRatio } from './types.ts'

import { applyLoras } from './hamubox-lora.ts'
const API = 'https://api.hamubox.com/v1/image/generations'
export const HAMUBOX_MODEL = 'anima-flex-v1'
const NAI_API = 'https://api.hamubox.com/v1/novelai/tasks'
const STATUSES = ['queued', 'in_progress', 'completed', 'failed', 'unknown'] as const
type Status = typeof STATUSES[number]
export const POLL_WINDOW = 180_000
export const REQUEST_TIMEOUT = 15_000
export class HamuError extends Error {
  constructor(readonly status: number, readonly code: string, readonly retryAfter: number, readonly detail = '') {
    super(hamuMessage(status, detail, code))
  }
}

function knownDetail(value: unknown): string {
  if (typeof value !== 'string') return ''
  const text = value.slice(0, 1024)
  if (/concurrency.*exhausted/i.test(text)) return '上游并发号池不足'
  if (/not published|synchronized|model file.*(?:not found|not available)/i.test(text)) return '底模或 LoRA 暂不可用'
  if (/policy|moderation|content.?filter/i.test(text)) return '请求未通过服务内容检查'
  return ''
}

function hamuMessage(status: number, detail: string, code: string): string {
  const reason = detail || (code === 'model_file_not_found' ? '底模或 LoRA 暂不可用' :
    ({400:'请求参数无效',401:'密钥无效',402:'余额不足',403:'密钥没有此项权限',
      404:'资源不存在',409:'任务提交冲突',422:'请求参数无效',429:'请求过于频繁',
      503:'服务暂时不可用'} as Record<number,string>)[status]) || '请求失败'
  return `HamuBox ${reason}（HTTP ${status}${code ? ` / ${code}` : ''}）`
}

function retryAfter(headers: Headers): number {
  const value = headers.get('retry-after')?.trim()
  if (!value) return 0
  if (/^\d+$/.test(value)) return Number(value) * 1000
  return Math.max(0, Date.parse(value) - Date.now()) || 0
}

async function task(response: Response, key: string, nai = false) {
  if (!response.ok) {
    let code = ''
    let detail = ''
    try {
      const body = Buffer.from(await limitedBytes(new Response(response.body), 65_536)).toString('utf8').trim()
      let reason: unknown = body
      try {
        const data = JSON.parse(body)
        code = safeHamuCode(data?.error?.code ?? data?.code, key)
        reason = typeof data === 'string' ? data : data?.error?.message ?? data?.message ?? data?.detail
      } catch { /* Plain-text error responses also carry useful details. */ }
      detail = knownDetail(reason)
    } catch { /* HTTP status remains usable if the response body cannot be read safely. */ }
    throw new HamuError(response.status, code, retryAfter(response.headers), detail)
  }
  const data = JSON.parse(Buffer.from(await limitedBytes(response, 65_536)).toString('utf8'))
  if (typeof data?.id !== 'string' || !/^[a-z0-9_-]{1,256}$/i.test(data.id)) throw new Error('HamuBox 未返回任务 ID')
  const image = nai ? data.result?.images?.[0] : data.outputs?.[0]
  return { id: data.id as string, status: data.status as Status, url: image?.url as unknown,
    mime: image?.mime_type as unknown, errorCode: safeHamuCode(data.error?.code ?? data.code, key),
    ...(data.status === 'failed' ? { errorMessage: knownDetail(data.error?.message ?? data.message) } : {}) }
}

function requestSignal(signal: AbortSignal) {
  return AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT)])
}

export async function submitHamuBox(prompts: ImagePrompts, ratio: AspectRatio, key: string, signal: AbortSignal, fetcher: FetchImage,
  settings: HamuJobSettings = { model: HAMUBOX_MODEL, resolution: '1024p' }) {
  if (!FLEX_MODELS.some(model => model === settings.model) || !FLEX_RESOLUTIONS.includes(settings.resolution))
    throw new Error('画图设置无效')
  const { queue } = settings
  const {prompt, ...extra} = applyLoras(prompts.prompt, settings)
  return task(await fetcher(API, {
    method: 'POST', signal: requestSignal(signal), redirect: 'error',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: settings.model, prompt, negative_prompt: prompts.negativePrompt,
      aspect_ratio: ratio, resolution: settings.resolution, n: 1,
      ...(queue !== undefined && FLEX_QUEUES.includes(queue) ? { queue } : {}), ...extra }),
  }), key)
}

export async function submitHamuNai(jobId:string, model:string, ratio:AspectRatio, prompts:ImagePrompts, key:string,
  signal:AbortSignal, fetcher:FetchImage) {
  if (!isHamuNai(model)) throw new Error('画图设置无效')
  const [width,height]=SIZES[ratio]
  const caption=(text:string)=>({caption:{base_caption:text,char_captions:[]}})
  const parameters={params_version:4,width,height,steps:28,n_samples:1,scale:5,sampler:'k_euler_ancestral',noise_schedule:'karras',
    negative_prompt:prompts.negativePrompt,v4_prompt:caption(prompts.prompt),v4_negative_prompt:caption(prompts.negativePrompt)}
  return task(await fetcher(NAI_API,{method:'POST',signal:requestSignal(signal),redirect:'error',
    headers:{authorization:'Bearer '+key,'content-type':'application/json','Idempotency-Key':'qqbot-'+jobId},
    body:JSON.stringify({model,operation:'generation',payload:{model,action:'generate',input:prompts.prompt,parameters}})}),key,true)
}

export function resultUrl(value: unknown): URL {
  let url: URL
  try {
    if (typeof value !== 'string') throw new Error()
    url = new URL(value)
  } catch { throw new Error('图片下载地址无效') }
  const host = url.hostname
  if (url.protocol !== 'https:' || url.port || url.username || url.password
    || (host !== 'hamubox.com' && !host.endsWith('.hamubox.com'))) throw new Error('图片下载地址不受支持')
  return url
}

type Task = Awaited<ReturnType<typeof task>>
export async function readHamuBox(
  id: string, key: string, signal: AbortSignal, limit: number, fetcher: FetchImage,
  beforeRequest: () => void, initial?: Task, wait: typeof delay = delay, window = POLL_WINDOW, nai = false,
) {
  const polling = AbortSignal.any([signal, AbortSignal.timeout(window)])
  const endpoint = `${nai ? NAI_API : API}/${encodeURIComponent(id)}`
  let next = initial
  let interval = initial ? 5000 : 0
  let lastFailure: string | undefined
  function checkWindow() {
    signal.throwIfAborted()
    if (polling.aborted) throw new BackendError(
      `HamuBox 任务查询在 ${Math.ceil(window / 1000)} 秒内未完成${lastFailure ? `，最近一次查询失败：${lastFailure}` : ''}`, false)
  }
  for (;;) {
    if (next?.status === 'failed') return { failure: next.errorCode, errorMessage: next.errorMessage }
    if (next?.status === 'completed') {
      beforeRequest()
      try {
        const url = resultUrl(next.url)
        const response = await fetcher(url.href, { signal: requestSignal(polling), redirect: 'error' })
        const data = await limitedBytes(response, limit)
        const mediaType = imageType(data)
        const headerType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
        if ((next.mime && next.mime !== mediaType) || (headerType && headerType !== 'application/octet-stream' && headerType !== mediaType)) {
          throw new Error('图片格式不匹配')
        }
        return { image: { data, mediaType, name: '绘图' } }
      } catch (error) {
        throw new BackendError(`图片下载失败：${imageResponseReason(error) ?? safeImageDiagnostic(error)}`, false)
      }
    }
    if (next && !STATUSES.includes(next.status)) throw new Error('HamuBox 返回未知任务状态')
    if (interval) {
      try { await wait(Math.min(interval, window), undefined, { signal: polling }) }
      catch (error) { checkWindow(); throw error }
    }
    checkWindow()
    beforeRequest()
    try {
      next = await task(await fetcher(endpoint, { method: 'GET', signal: requestSignal(polling), redirect: 'error',
        headers: { authorization: `Bearer ${key}` } }), key, nai)
    } catch (error) {
      lastFailure = error instanceof HamuError ? error.message : safeImageDiagnostic(error)
      checkWindow()
      if (!(error instanceof HamuError ? [429, 502, 504].includes(error.status)
        : error instanceof TypeError || (error instanceof Error && error.name === 'TimeoutError'))) throw error
      interval = error instanceof HamuError && error.status === 429 ? Math.max(5000, error.retryAfter)
        : Math.min(Math.max(5000, interval * 2), 15_000)
      next = undefined
      continue
    }
    lastFailure = undefined
    if (next.id !== id) throw new Error('HamuBox 返回了其他任务')
    interval = 5000
  }
}
