import { ImageInputError } from './types.ts'
import { randomInt, randomUUID } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import { BackendError, httpUrl, imageType, limitedBytes, type FetchImage } from './network.ts'
import type { ComfySettings, Workflow, WorkflowNode, LoraOverride } from './types.ts'
import { isRecord } from '../storage.ts'
export function parseWorkflow(raw: unknown): Workflow {
  if (!isRecord(raw)) throw new ImageInputError('工作流文件无效')
  if (Array.isArray(raw.nodes) && 'links' in raw) throw new ImageInputError('这是界面格式的工作流，请在 ComfyUI 里选「Export (API)」重新导出')
  if (Buffer.byteLength(JSON.stringify(raw)) > 1048576) throw new ImageInputError('工作流文件超过 1 MB')
  if (!Object.values(raw).every(node => isRecord(node) && typeof node.class_type === 'string' && isRecord(node.inputs))) throw new ImageInputError('工作流文件无效')
  const workflow = raw as Workflow
  if (!nodeList(workflow).some(n => n.text)) throw new ImageInputError('工作流里没有可填提示词的节点')
  return workflow
}
export function nodeList(workflow: Workflow | null):WorkflowNode[] {
  return Object.entries(workflow ?? {}).map(([id,node]) => {
    const type=node.class_type, inputs=node.inputs
    const literal=(key:string)=>typeof inputs[key]==='number' ? inputs[key] as number : null
    return {id,type,title:typeof node._meta?.title==='string'?node._meta.title:type,text:typeof inputs.text==='string',
      ...(type==='LoraLoader'||type==='LoraLoaderModelOnly'?{lora:{name:typeof inputs.lora_name==='string'?inputs.lora_name:'',
        model:literal('strength_model'),...(type==='LoraLoader'?{clip:literal('strength_clip')}:{})}}:{})}
  })
}
export function loraOverrides(value:unknown,nodes:WorkflowNode[]) {
  if(!isRecord(value))throw new ImageInputError('LoRA 节点设置无效')
  const result:Record<string,LoraOverride>=Object.create(null)
  const byId=new Map(nodes.map(node=>[node.id,node.lora]))
  for(const [id,row] of Object.entries(value)){
    const lora=byId.get(id)
    if(!lora || !isRecord(row) || typeof row.enabled!=='boolean')throw new ImageInputError('LoRA 节点设置无效')
    const override:LoraOverride={enabled:row.enabled}
    for(const [field,original] of [['strength_model',lora.model],['strength_clip',lora.clip]] as const){
      if(!Object.hasOwn(row,field))continue
      const n=row[field]
      if(typeof original!=='number' || typeof n!=='number' || !Number.isFinite(n)||Math.abs(n)>100)throw new ImageInputError('LoRA 节点强度无效')
      override[field]=n
    }
    result[id]=override
  }
  return result
}
function client(raw: FetchImage, terminal: boolean): FetchImage {
  return async (url,init) => {
    const signal = AbortSignal.any([init!.signal!, AbortSignal.timeout(15000)])
    const response = await raw(url,{...init,signal,redirect:'error'})
    if (!response.ok) throw new BackendError(`ComfyUI 请求失败（${response.status}）`, terminal)
    return response
  }
}
async function json(response: Response) { return JSON.parse(Buffer.from(await limitedBytes(response,1048576)).toString('utf8')) }
export async function submitComfy(config: ComfySettings, prompt: string, negative: string, signal: AbortSignal, raw: FetchImage) {
  const base = httpUrl(config.baseUrl).href.replace(/\/$/,'')
  const fetcher = client(raw, true)
    const workflow = structuredClone(config.workflow!)
    const positive = workflow[config.positive]
    if (!positive || typeof positive.inputs['text'] !== 'string') throw new ImageInputError('请选择正面提示词节点')
    positive.inputs['text'] = prompt
    if (config.negative) {
      const node = workflow[config.negative]
      if (!node || typeof node.inputs['text'] !== 'string' || config.positive === config.negative) throw new ImageInputError('正面和负面提示词不能用同一个节点')
      node.inputs['text'] = negative
    }
  for (const [id,row] of Object.entries(loraOverrides(config.loraOverrides??{},nodeList(workflow)))) {
    const node=workflow[id]!
    for(const key of ['strength_model','strength_clip'] as const){
      if(key==='strength_clip' && node.class_type==='LoraLoaderModelOnly')continue
      if(!row.enabled)node.inputs[key]=0
      else if(row[key]!==undefined)node.inputs[key]=row[key]
    }
  }
  if (config.randomSeed) for (const node of Object.values(workflow)) {
    for (const key of ['seed','noise_seed']) if (typeof node.inputs[key] === 'number') node.inputs[key] = randomInt(0,4294967296)
  }
    const result = await json(await fetcher(`${base}/prompt`, { method: 'POST', redirect: 'error', signal,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: workflow, client_id: randomUUID() }) }))
    if (typeof result.prompt_id !== 'string' || !result.prompt_id || result.prompt_id.length > 200) throw new BackendError('ComfyUI 未接受任务')
  return result.prompt_id as string
}
export async function pollComfy(baseUrl: string,id: string,stop: AbortSignal,limit: number,raw: FetchImage,check: () => void) {
  const signal = AbortSignal.any([stop, AbortSignal.timeout(300000)])
  const fetcher = client(raw, false)
  const base = httpUrl(baseUrl).href.replace(/\/$/,'')
  let interval = 1000
  while (true) {
    signal.throwIfAborted(); check()
    const history = await json(await fetcher(`${base}/history/${encodeURIComponent(id!)}`, { signal, redirect: 'error' }))
    const task = history[id!]
    if (task?.status?.status_str === 'error') throw new BackendError('ComfyUI 工作流执行失败')
    for (const output of Object.values(task?.outputs ?? {}) as { images?: { filename: string; subfolder: string; type: string }[] }[]) {
      const image = output.images?.[0]
      if (!image) continue
      const query = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder ?? '', type: image.type ?? 'output' })
      check()
      const data = await limitedBytes(await fetcher(`${base}/view?${query}`, { signal, redirect: 'error' }), limit)
      return { data, mediaType: imageType(data), name: '绘图' }
    }
    if (task?.status?.completed) throw new BackendError('ComfyUI 工作流没有图片输出')
    await setTimeout(interval, undefined, { signal })
    interval = Math.min(3000, interval + 500)
  }
}
