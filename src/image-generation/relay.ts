import { BackendError, limitedBytes, imageType, type FetchImage } from './network.ts'
import { relayBase, relayModel, relaySize, validHost } from './relay-config.ts'
import type { RelaySettings } from './types.ts'

export async function relayImage(settings:RelaySettings, prompt:string, key:string, stop:AbortSignal, limit:number, fetcher:FetchImage) {
  const api=relayBase(settings.baseUrl),model=relayModel(settings.model),size=relaySize(settings.size)
  if(!api || !model)throw new BackendError('请先配置画图服务')
  const signal=AbortSignal.any([stop,AbortSignal.timeout(120000)])
  const response=await fetcher(api+'/images/generations',{method:'POST',redirect:'error',signal,
    headers:{'content-type':'application/json',authorization:'Bearer '+key},
    body:JSON.stringify({model,prompt,n:1,...(size?{size:size.join('x')}:{})})})
  if(!response.ok && response.status>=400 && response.status<500)throw new BackendError('中转站请求失败（'+response.status+'）')
  if (!response.ok) throw new BackendError(`中转站请求失败（HTTP ${response.status}）`, false)
  const bytes=await limitedBytes(response,4*Math.ceil(limit/3)+65536)
  let result
  try { result=JSON.parse(Buffer.from(bytes).toString('utf8')).data } catch {throw new BackendError('中转站没有返回有效图片')}
  if(!Array.isArray(result)||result.length!==1||!result[0])throw new BackendError('中转站没有返回有效图片')
  let data:Uint8Array, mime:string|undefined
  if(typeof result[0].b64_json==='string'){
    const encoded=result[0].b64_json
    if(encoded.length>4*Math.ceil(limit/3))throw new BackendError('图片响应过大')
    const decoded=Buffer.from(encoded,'base64')
    if(!decoded.length || decoded.length>limit || decoded.toString('base64')!==encoded)throw new BackendError('中转站没有返回有效图片')
    data=decoded
  }else{
    let url:URL
    try {url=new URL(result[0].url)}catch{throw new BackendError('中转站没有返回有效图片')}
    if(url.protocol!=='https:'||url.port||url.username||url.password||url.hash||!validHost(url.hostname)
      || (url.hostname!==new URL(api).hostname && url.hostname!==settings.downloadHost))throw new BackendError('图片下载地址不受支持')
    const image=await fetcher(url.href,{method:'GET',redirect:'error',signal,credentials:'omit'})
    if (!image.ok) throw new BackendError('图片下载失败（'+image.status+'）')
    data=await limitedBytes(image,limit)
    mime=image.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  }
  const mediaType=imageType(data)
  if(mime && mime!=='application/octet-stream' && mime!==mediaType)throw new BackendError('图片格式不匹配')
  return {data,mediaType,name:'绘图'}
}
