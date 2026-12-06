import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { isRecord, readJson, writeJson } from '../storage.ts'
import type { ImageTurn } from './context.ts'
import { applyLoras, hamuboxForJob } from './hamubox-lora.ts'
import { HamuError } from './hamubox.ts'
import { withModelDeadline, InvalidImagePrompts, safeImageDiagnostic, type ImagePrompts } from './rewrite.ts'
import { BackendError, imageResponseReason, withImageNetwork } from './network.ts'
import {backendFor} from './backend.ts'
import { FLEX_MODELS, isHamuNai, SIZES, type Backend, type ComfySettings, type HamuJobSettings } from './types.ts'
import type { AspectRatio, ImageJobView, ImageSettings } from './types.ts'

type Attachments = Context['attachments']
type Ref = Awaited<ReturnType<Attachments['saveImage']>>
type Phase = 'confirm' | 'dismissed' | 'rewriting' | 'submitting' | 'polling' | 'paused' | 'ready' | 'failed' | 'unknown'
const PHASES: readonly Phase[] = ['confirm','dismissed','rewriting', 'submitting', 'polling', 'paused', 'ready', 'failed', 'unknown']
export interface ImageJob extends ImageTurn {
  rewriteRaw?: string
  errorSafe?: true
  id: string
  backend: Backend
  relay?: ImageSettings['openai-images']
  hamubox?: HamuJobSettings
  model?:string
  size?:readonly [number,number]
  prompts?:ImagePrompts
  submittedPrompt?: string
  comfy?: Pick<ComfySettings, 'baseUrl'>
  role: string
  roleId?: string
  phase: Phase
  ratio: AspectRatio
  proxy: string
  generation: string
  remoteId?: string | undefined
  attachment?: Ref
  error?: string
}
export function needsConfirmation(job:ImageJob) {
  return job.backend==='novelai' || (job.backend==='hamubox' && isHamuNai(job.hamubox?.model))
}

function isHamuFlex(job: ImageJob) {
  return job.backend === 'hamubox' && !isHamuNai(job.hamubox?.model)
}

function canRegenerate(job: ImageJob) {
  if (!isHamuFlex(job) || !job.prompts) return false
  return job.phase === 'failed' || (job.phase === 'unknown' && FLEX_MODELS.some(model => model === job.hamubox?.model))
}

function submittedPrompt(job: ImageJob, prompts: ImagePrompts) {
  return isHamuFlex(job) && job.hamubox ? applyLoras(prompts.prompt, job.hamubox).prompt : prompts.prompt
}

function taskFailure({ failure, errorMessage }: { failure?: string | undefined; errorMessage?: string | undefined }) {
  return `画图任务失败${failure ? `（${failure}）` : ''}：${errorMessage || (failure ? '服务端将任务标记为失败' : '服务端将任务标记为失败，未提供具体错误码')}`
}
type WorkerDeps = {
  network?: typeof withImageNetwork

  warn(error: unknown): void
}
type ImageRewrite = {
  run(signal: AbortSignal): Promise<ImagePrompts | undefined>
  signal: AbortSignal
  beforeSubmit(): Promise<void>
}
const UNKNOWN = '提交结果未知，请检查 HamuBox 任务记录'

function unknownMessage(backend:Backend) {
  if (backend==='openai-images') return '提交结果未知，请检查中转站记录'
  if (backend==='comfyui') return '提交结果未知，请检查 ComfyUI 队列'
  if (backend==='novelai') return '提交结果未知，NovelAI 可能已经扣除点数，插件不会自动重新提交'
  return UNKNOWN
}
function operationReason(error: unknown) {
  return error instanceof HamuError || error instanceof SubmissionRejected ? error.message
    : imageResponseReason(error) ?? safeImageDiagnostic(error)
}

function rejectedSubmission(error: unknown) {
  if (error instanceof SubmissionRejected) return true
  if (!(error instanceof HamuError)) return false
  return [400, 401, 402, 403, 404, 422, 429, 503].includes(error.status)
    || (error.status === 409 && !['idempotency_in_progress', ''].includes(error.code))
}

function pausedMessage(reason: string) {
  return `画图暂未完成（原因：${reason}），可继续查询。`
}

function savedJob(value: unknown): value is ImageJob {
  return isRecord(value) && typeof value['id'] === 'string' && typeof value['session'] === 'string'
    && typeof value['userMessageId'] === 'string' && Number.isSafeInteger(value['startSeq'])
    && Number.isSafeInteger(value['userMessageSeq']) && Number.isSafeInteger(value['turn'])
    && typeof value['generation'] === 'string' && typeof value['role'] === 'string'
    && PHASES.includes(value['phase'] as Phase)
}

export class ImageJobs {
  private readonly file: string
  private readonly jobs = new Map<string, ImageJob>()
  private readonly pendingComfy = new Map<string, ComfySettings>()
  private readonly active = new Map<string, AbortController>()
  private stopped = false
  private purged = false
  private readonly network: typeof withImageNetwork
  private readonly workers = new Set<Promise<void>>()
  constructor(dir: string, private readonly attachments: Attachments, private readonly deps: WorkerDeps) {
    this.file = join(dir, 'image-jobs.json')
    this.network = deps.network ?? withImageNetwork

    const saved = readJson(this.file, deps.warn)
    if (!isRecord(saved) || saved['version'] !== 1 || !Array.isArray(saved['jobs'])) return
    let changed = false
    for (const job of saved['jobs'].filter(savedJob)) {
      if (!job.backend) { job.backend = 'hamubox'; changed = true }
      if (isRecord(job.comfy) && typeof job.comfy.baseUrl === 'string') job.comfy = { baseUrl: job.comfy.baseUrl }
      else delete job.comfy
      if (job.rewriteRaw !== undefined) { delete job.rewriteRaw; changed = true }
      if (job.phase === 'rewriting') {
        job.phase = 'failed'; job.error = '提示词改写中断：宿主在改写完成前退出。'; changed = true
      } else if (job.phase === 'submitting' || job.phase === 'polling') {
        job.phase = job.remoteId ? 'paused' : 'unknown'
        job.error = job.remoteId ? pausedMessage('宿主退出，任务查询中断')
          : `${unknownMessage(job.backend)}（原因：宿主在收到提交回执前退出）。`
        changed = true
      } else if (!job.errorSafe && ['failed', 'paused', 'unknown'].includes(job.phase)) {
        job.error = job.phase === 'paused' ? pausedMessage('旧版任务未保留可安全显示的查询原因') :
          job.phase === 'unknown' ? `${unknownMessage(job.backend)}（原因：旧版任务未保留可安全显示的回执异常）。`
            : '画图任务失败：旧版任务未保留可安全显示的具体原因。'
        changed = true
      }
      if (job.error && !job.errorSafe) { job.errorSafe = true; changed = true }
      this.jobs.set(job.id, job)
    }
    if (changed) this.write(this.jobs)
  }

  private write(jobs: ReadonlyMap<string, ImageJob>) {
    if (this.purged) throw new Error('画图资料已清理')
    writeJson(this.file, { version: 1, jobs: [...jobs.values()] })
  }

  private save(job: ImageJob, patch: Partial<ImageJob>) {
    if (patch.error) patch.errorSafe = true
    const updated = { ...job, ...patch }
    const next = new Map(this.jobs).set(job.id, updated)
    this.write(next)
    this.jobs.set(job.id, job)
    Object.assign(job, patch)
  }

  forSession(session: string): ImageJob[] {
    return [...this.jobs.values()].filter(job => job.session === session)
  }

  view(job: ImageJob, generation: string | undefined): ImageJobView {
    const status = job.phase === 'rewriting' || job.phase === 'submitting' || job.phase === 'polling' ? 'generating' : job.phase
    return { id: job.id, turn: job.turn, startSeq: job.startSeq, role: job.role,
      ...(job.backend !== 'comfyui' && job.ratio ? { ratio: job.ratio } : {}),
      status, ...(job.backend==='hamubox' && isHamuNai(job.hamubox?.model) ? {hamuNai:true} : {}), ...(status==='confirm' ? job.prompts : {}), ...(job.error ? { error: job.error.replaceAll('生图', '画图') } : {}),
      ...(canRegenerate(job) && job.generation === generation ? { canRegenerate: true } : {}),
      ...(status === 'ready' && typeof job.submittedPrompt === 'string' && job.submittedPrompt.trim() ? { submittedPrompt: job.submittedPrompt } : {}),
      ...(job.backend !== 'novelai' && job.backend !== 'openai-images' && job.phase === 'paused' && job.remoteId && job.generation === generation ? { canResume: true } : {}) }
  }

  create(owner: ImageTurn, role: string, roleId: string | undefined, settings: ImageSettings, generation: string) {
    if (this.stopped) throw new Error('画图请求已失效')
    const existing = this.forSession(owner.session).find(job => job.startSeq === owner.startSeq)
    if (existing) return { job: existing, fresh: false }
    const job: ImageJob = { ...owner, id: randomUUID(), role, ...(roleId ? { roleId } : {}),
      phase: 'rewriting', ratio: settings.ratio, backend:settings.backend, proxy: settings.backend==='hamubox' ? settings.proxy : settings[settings.backend].proxy, generation,
      ...(settings.backend==='openai-images' ? {relay:structuredClone(settings['openai-images'])} : {}),
      ...(settings.backend==='hamubox' ? {hamubox:hamuboxForJob(settings.hamubox, roleId)} : {}),
      ...(settings.backend==='comfyui' ? {comfy:{baseUrl:settings.comfyui.baseUrl}} : settings.backend==='novelai' ? {model:settings.novelai.model,size:SIZES[settings.ratio]} : {}) }
    const comfy = settings.backend === 'comfyui' ? structuredClone(settings.comfyui) : undefined
    this.save(job, {})
    if (comfy) this.pendingComfy.set(job.id, comfy)
    return { job, fresh: true }
  }

  launch(job: ImageJob, imageKey: string, guard: () => void, rewrite?: ImageRewrite): boolean {
    if (this.stopped || this.jobs.get(job.id) !== job || this.active.has(job.id)
      || (rewrite ? job.phase !== 'rewriting' : job.backend === 'novelai' || job.backend === 'openai-images' || job.phase !== 'paused' || !job.remoteId)) return false
    if (!rewrite) this.save(job, { phase: 'polling', error: '' })
    this.track(job,signal=>this.work(job,imageKey,signal,guard,rewrite))
    return true
  }

  regenerate(job: ImageJob, key: string, guard: () => void): boolean {
    if (this.stopped || this.jobs.get(job.id) !== job || this.active.has(job.id) || !canRegenerate(job)) return false
    const prompts = job.prompts!
    let assembled: string
    try {
      assembled = submittedPrompt(job, prompts)
    } catch (error) {
      this.save(job, { phase: 'failed', error: `画图提示词组装失败：${operationReason(error)}` })
      return false
    }
    this.save(job, { phase: 'submitting', remoteId: undefined, error: '', submittedPrompt: assembled })
    this.track(job, signal => this.work(job, key, signal, guard))
    return true
  }

  private track(job:ImageJob,run:(signal:AbortSignal)=>Promise<void>) {
    const controller=new AbortController()
    this.active.set(job.id,controller)
    const worker=run(controller.signal).catch(this.deps.warn).finally(()=>{
      if (this.active.get(job.id)===controller) this.active.delete(job.id)
      this.workers.delete(worker)
    })
    this.workers.add(worker)
  }
  confirm(job:ImageJob,action:'submit'|'dismiss',key:string|undefined,valid:boolean, guard:()=>void = ()=>{}) {
    if (this.stopped || this.jobs.get(job.id)!==job || !needsConfirmation(job) || job.phase!=='confirm') return false
    if (action==='dismiss') { this.save(job,{phase:'dismissed',error:'本次未提交：已取消确认。'}); return true }
    if (!key || !valid || !job.prompts || (job.backend==='novelai' && (!job.model || !job.size))) {
      const reason = !valid ? '画图设置已更改或已关闭' : !key ? '画图服务凭据不可用' : '任务缺少提示词或模型参数'
      this.save(job, { phase: 'failed', error: `确认提交失败：${reason}，请重新让角色画一次。` })
      return false
    }
    this.save(job, { phase: 'submitting', submittedPrompt: job.prompts.prompt })
    this.track(job, signal => this.work(job, key, signal, guard))
    return true
  }
  private async work(job:ImageJob,key:string,signal:AbortSignal,guard:()=>void,rewrite?:ImageRewrite) {
    const check=()=>{signal.throwIfAborted();guard()}
    let stage = rewrite ? '提示词改写' : job.remoteId ? '任务查询' : '画图提交'
    try {
      const taskSignal = rewrite ? AbortSignal.any([signal,rewrite.signal]) : signal
      let prompts = job.phase === 'submitting' ? job.prompts : undefined
      if (rewrite) {
        prompts = await withModelDeadline(taskSignal,30_000,rewrite.run)
        if (!prompts) {
          this.save(job, { phase: 'failed', error: '本次未生成图片：提示词改写返回了空内容。' })
          return
        }
        stage = '画图提示词组装'
        this.save(job, { prompts, submittedPrompt: submittedPrompt(job, prompts) })
        stage = '提交前检查'
        if (needsConfirmation(job)) {
          await rewrite.beforeSubmit()
          taskSignal.throwIfAborted()
          this.save(job, { phase: 'confirm' })
          return
        }
      }
      if (!job.remoteId && !prompts) throw new SubmissionRejected('任务缺少提示词')
      stage = job.remoteId ? '任务查询' : '提交前检查'
      await this.network(job.proxy,async fetcher=>{
        const backend=backendFor(job,key,this.attachments.imageLimits.maxImageBytes,fetcher)
        if (prompts) {
          if (rewrite) await rewrite.beforeSubmit()
          taskSignal.throwIfAborted()
          if (rewrite) this.save(job,{phase:'submitting'})
          else check()
          stage = '画图提交'
          const result = await backend.submit(prompts, signal, this.pendingComfy.get(job.id))
            .finally(() => { this.pendingComfy.delete(job.id) })
          if ('image' in result) {
            check()
            stage = '图片保存'
            const attachment=await this.attachments.saveImage(result.image)
            check();this.save(job,{attachment,phase:'ready',error:''})
            return
          }
          this.save(job,{remoteId:result.remoteId,phase:'polling'})
        }
        stage = '任务查询'
        if (!backend.poll) throw new Error('绘图任务无法继续查询')
        check()
        const result=await backend.poll(job.remoteId!,signal,check)
        check()
        if (result.image) {
          stage = '图片保存'
          const attachment=await this.attachments.saveImage(result.image)
          check();this.save(job,{attachment,phase:'ready',error:''})
        } else this.save(job,{phase:'failed',error:taskFailure(result)})
      },job.backend==='openai-images')
    } catch (error) {
      if (this.purged) return
      const reason = operationReason(error)
      if (stage === '提示词改写') {
        const message = rewrite?.signal.aborted || signal.aborted ? '提示词改写中断：本轮任务已取消。'
          : error instanceof Error && error.name === 'TimeoutError' ? '提示词改写超时（30 秒），请重试。'
            : error instanceof InvalidImagePrompts ? error.message : `提示词改写失败：${reason}`
        this.save(job, { phase: 'failed', error: message })
      } else if (error instanceof BackendError && error.terminal) {
        this.save(job, { phase: 'failed', error: `${stage}失败：${reason}` })
      } else if (job.remoteId) {
        this.save(job, { phase: 'paused', error: pausedMessage(`${stage}失败：${reason}`) })
      } else if (stage === '画图提交' && !rejectedSubmission(error)) {
        this.save(job, { phase: 'unknown', error: `${unknownMessage(job.backend)}（原因：${reason}）。` })
      } else {
        this.save(job, { phase: 'failed', error: `${stage}失败：${reason}` })
      }
    } finally { this.pendingComfy.delete(job.id) }
  }

  readImage(job: ImageJob, signal: AbortSignal) {
    if (!job.attachment || job.phase !== 'ready') return
    return this.attachments.readImage(job.attachment, signal)
  }

  pauseGeneration(generation: string) {
    for (const [id, controller] of this.active) {
      const job = this.jobs.get(id)
      if (job?.phase === 'polling' && job.generation === generation) controller.abort()
    }
  }

  dispose(purge = false) {
    this.stopped = true
    this.purged ||= purge
    this.pendingComfy.clear()
    for (const controller of this.active.values()) controller.abort()
    let timer: ReturnType<typeof setTimeout> | undefined
    return Promise.race([Promise.allSettled(this.workers),new Promise<void>(resolve=>{
      timer=setTimeout(()=>{this.purged=true;this.deps.warn(new Error('image worker drain timeout'));resolve()},10000)
    })]).finally(()=>clearTimeout(timer)).then(()=>{})
  }
}

export class SubmissionRejected extends Error {}
