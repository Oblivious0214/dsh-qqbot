import { readHamuBox,submitHamuBox,submitHamuNai } from './hamubox.ts'
import { pollComfy,submitComfy } from './comfyui.ts'
import { novelImage } from './novelai.ts'
import type { ImageJob } from './jobs.ts'
import type { ImagePrompts } from './rewrite.ts'
import type { FetchImage } from './network.ts'
import { relayImage } from './relay.ts'
import { isHamuNai, type ComfySettings } from './types.ts'
type Image = Omit<Awaited<ReturnType<typeof novelImage>>, 'data'> & { data: Uint8Array }
interface Result { image?: Image; failure?: string | undefined; errorMessage?: string | undefined }
interface Backend {
  canResume: boolean
  submit(prompts:ImagePrompts,signal:AbortSignal,comfy?:ComfySettings):Promise<{remoteId:string} | {image:Image}>
  poll?(id:string,signal:AbortSignal,check:()=>void):Promise<Result>
}
export function backendFor(job:ImageJob,key:string,limit:number,fetcher:FetchImage):Backend {
  switch (job.backend) {
    case 'novelai': return { canResume:false,submit:async(p,s)=>({image:await novelImage(job.model!,job.size!,p.prompt,p.negativePrompt,key,s,limit,fetcher)}) }
    case 'openai-images': return {canResume:false,submit:async(p,s)=>{
      if(!job.relay)throw new Error('画图请求已失效')
      return {image:await relayImage(job.relay,p.prompt,key,s,limit,fetcher)}
    }}
    case 'comfyui': return {
      canResume: true,
      async submit(prompts, signal, comfy) {
        if (!comfy) throw new Error('画图请求已失效')
        return { remoteId: await submitComfy(comfy, prompts.prompt, prompts.negativePrompt, signal, fetcher) }
      },
      poll: async (id, signal, check) => ({ image: await pollComfy(job.comfy!.baseUrl, id, signal, limit, fetcher, check) }),
    }
    default: {
      let initial:Awaited<ReturnType<typeof submitHamuBox>> | undefined
      if (isHamuNai(job.hamubox?.model)) return {
        canResume:true,
        submit:async(p,s)=>{initial=await submitHamuNai(job.id,job.hamubox!.model,job.ratio,p,key,s,fetcher);return {remoteId:initial.id}},
        poll:(id,s,check)=>readHamuBox(id,key,s,limit,fetcher,check,initial,undefined,undefined,true),
      }
      return {canResume:true,submit:async(p,s)=>{initial=await submitHamuBox(p,job.ratio,key,s,fetcher,job.hamubox);return {remoteId:initial.id}},
        poll:(id,s,check)=>readHamuBox(id,key,s,limit,fetcher,check,initial)}
    }
  }
}
