import { ImageInputError } from './types.ts'
import type { RelaySettings } from './types.ts'
export const domainPattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i
export function validHost(host:string) {
  return domainPattern.test(host) && !/\.(?:localhost|local|internal|home|lan|onion)$/i.test(host)
}
export function relayBase(value:string) {
  if (!value) return ''
  let url:URL
  try {url=new URL(value)} catch {throw new ImageInputError('接口地址无效')}
  if (url.protocol!=='https:' || url.port || url.username || url.password || url.hash || url.search || !validHost(url.hostname))
    throw new ImageInputError('接口地址无效')
  let pathName:string
  try {pathName=decodeURIComponent(url.pathname)} catch {throw new ImageInputError('接口地址无效')}
  if (/(^|[./-])novelai([./-]|$)/i.test(url.hostname+pathName)) throw new ImageInputError('NovelAI 模型请改用 HamuBox 或 NovelAI 官网服务。')
  const path=url.pathname.replace(/\/+$/,'')
  return url.origin+path+(path.endsWith('/v1')?'':'/v1')
}
export function relayModel(value:string){
  if (/nai-diffusion-|novelai/i.test(value)) throw new ImageInputError('NovelAI 模型请改用 HamuBox 或 NovelAI 官网服务。')
  return value
}
export function relaySize(value:unknown):RelaySettings['size']{
  if(value===null)return null
  if(!Array.isArray(value)||value.length!==2||value.some(n=>!Number.isInteger(n)||n<256||n>4096))throw new ImageInputError('宽高需为 256 到 4096 之间的整数。')
  return [value[0],value[1]]
}
