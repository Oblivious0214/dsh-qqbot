import { lookup } from 'node:dns'
import { BlockList } from 'node:net'
import type { LookupFunction } from 'node:net'
import { ImageInputError } from './types.ts'

// Resolve and filter in the socket lookup itself so validation and connect use the same address.
const special = new BlockList()
for(const [address,prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],
  ['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],
  ['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',3]] as const)special.addSubnet(address,prefix,'ipv4')
const globalV6=new BlockList()
globalV6.addSubnet('2000::',3,'ipv6')
for(const [address,prefix] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]] as const)special.addSubnet(address,prefix,'ipv6')
export const publicLookup:LookupFunction=(host,options,callback)=>{
  lookup(host,{...options,all:true},(error,addresses)=>{
    if(error)return callback(error,'',0)
    if(!addresses.length || addresses.some(({address,family})=>family===4?special.check(address,'ipv4'):
      !globalV6.check(address,'ipv6')||special.check(address,'ipv6')))return callback(new Error('图片下载地址不受支持'),'',0)
    if(options.all)callback(null,addresses)
    else callback(null,addresses[0]!.address,addresses[0]!.family)
  })
}

export type FetchImage = (url: string, init?: RequestInit) => Promise<Response>
export function httpUrl(value: string): URL {
  let url: URL
  try { url = new URL(value) } catch { throw new ImageInputError('服务地址无效') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) throw new ImageInputError('服务地址无效')
  return url
}
export async function limitedBytes(response: Response, limit: number): Promise<Uint8Array> {
  if (!response.ok) throw new Error(`画图服务请求失败（${response.status}）`)
  if (Number(response.headers.get('content-length')) > limit) throw new Error('图片响应过大')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('服务返回空响应')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > limit) throw new Error('图片响应过大')
      chunks.push(next.value)
    }
  } finally { await reader.cancel().catch(() => {}) }
  return Buffer.concat(chunks, size)
}
export function imageType(data: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' {
  const b = Buffer.from(data)
  if (b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png'
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return 'image/jpeg'
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (/^GIF8[79]a/.test(b.toString('ascii', 0, 6))) return 'image/gif'
  throw new Error('服务未返回可识别的图片')
}
export async function withImageNetwork<T>(proxy: string, run: (fetcher: FetchImage) => Promise<T>, publicOnly=false): Promise<T> {
  if (!proxy && !publicOnly) return run(fetch)
  if (proxy && proxy !== 'direct') httpUrl(proxy)
  const { Agent, ProxyAgent, EnvHttpProxyAgent, fetch: request } = await import('undici')
  const direct=publicOnly?{connect:{lookup:publicLookup}}:{}
  const httpProxy=process.env.http_proxy??process.env.HTTP_PROXY??process.env.ALL_PROXY
  const dispatcher = !proxy ? new EnvHttpProxyAgent({...direct,proxyTls:{lookup},...(httpProxy?{httpProxy}:{})})
    : proxy==='direct' ? new Agent(direct) : new ProxyAgent(proxy)
  try { return await run((url, init) => request(url, { ...init as object, dispatcher }) as unknown as Promise<Response>) }
  finally { await dispatcher.destroy() }
}

const NETWORK_CODES = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE',
  'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
])

export function networkErrorCode(error: unknown): string | undefined {
  const cause = error instanceof Error ? error.cause : undefined
  const failures = cause instanceof AggregateError ? [error, ...cause.errors] : [error, cause]
  for (const failure of failures) {
    if (failure && typeof failure === 'object' && 'code' in failure
      && typeof failure.code === 'string' && NETWORK_CODES.has(failure.code)) return failure.code
  }
}

export function imageResponseReason(error: unknown): string | undefined {
  if (!(error instanceof Error)) return
  if (error instanceof BackendError) return error.message
  const message = error.message.replace(/^生图/, '画图')
  if (/^画图服务请求失败（[1-5]\d{2}）$/.test(message)) return message
  if (['图片响应过大', '服务返回空响应', '服务未返回可识别的图片', '图片格式不匹配',
    '图片下载地址无效', '图片下载地址不受支持', 'HamuBox 未返回任务 ID', 'HamuBox 返回未知任务状态',
    'HamuBox 返回了其他任务', '绘图任务无法继续查询', '画图设置无效', '画图请求已失效',
    '画图设置已更改', '服务地址无效', 'LoRA 设置无效', '最多选 8 个。',
    '强度需在 −2 到 2 之间。', '请选择正面提示词节点', '正面和负面提示词不能用同一个节点',
    'LoRA 节点设置无效', 'LoRA 节点强度无效'].includes(message)) return message
}

const PUBLIC_CODES = new Set([
  'invalid_request', 'bad_size', 'quota', 'invalid_api_key', 'unauthorized', 'forbidden', 'insufficient_balance', 'insufficient_quota',
  'rate_limit_exceeded', 'rate_limited', 'catalog_busy', 'catalog_unavailable', 'model_file_not_found', 'model_not_found',
  'model_unavailable', 'idempotency_conflict', 'idempotency_rejected', 'idempotency_in_progress',
  'task_not_found', 'generation_failed', 'content_policy_violation', 'service_unavailable',
])

export function safeHamuCode(value: unknown, key: string): string {
  return typeof value === 'string' && PUBLIC_CODES.has(value) && (!key || !value.includes(key)) ? value : ''
}

export class BackendError extends Error {
  constructor(message: string, readonly terminal = true) { super(message) }
}
