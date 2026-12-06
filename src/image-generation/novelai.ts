import { randomInt } from 'node:crypto'
import { ZipReader, Uint8ArrayReader, type FileEntry } from '@zip.js/zip.js'
import { BackendError, imageType, limitedBytes, type FetchImage } from './network.ts'
export async function novelImage(model: string, size: readonly [number,number], prompt: string, negative: string, key: string, stop: AbortSignal, limit: number, fetcher: FetchImage) {
  const signal = AbortSignal.any([stop, AbortSignal.timeout(120_000)])
  const [width,height] = size
  const caption = (text: string) => ({ caption: { base_caption: text, char_captions: [] }, use_coords: false, use_order: true })
  const response = await fetcher('https://image.novelai.net/ai/generate-image', {
    method: 'POST', redirect: 'error', signal,
    headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ input: prompt, model: model, action: 'generate', parameters: {
      params_version: 3, width, height, n_samples: 1, steps: 28, scale: 5, sampler: 'k_euler_ancestral', seed: randomInt(0, 4294967296),
      negative_prompt: negative, ...(model.includes('diffusion-4') ? { v4_prompt: caption(prompt), v4_negative_prompt: caption(negative) } : {}),
    } }),
  })
  if (!response.ok) throw new BackendError(`NovelAI 请求失败（${response.status}）`)
  // A lost response body still leaves the outcome uncertain. Only classify a
  // response as invalid after parsing it, or after enforcing our byte limit.
  const bytes = await limitedBytes(response, Math.ceil(limit * 1.4) + 65536).catch(error => {
    if (error instanceof Error && error.message === '图片响应过大') throw new BackendError('NovelAI 图片包无效或过大')
    throw error
  })
  const isZip = response.headers.get('content-type')?.includes('zip') || (bytes[0] === 0x50 && bytes[1] === 0x4b)
  try {
    const data = isZip ? await readZip(bytes, limit, signal) : readJsonImage(bytes)
    if (data.byteLength > limit) throw new BackendError('NovelAI 图片包无效或过大')
    signal.throwIfAborted()
    return { data, mediaType: imageType(data), name: '绘图' }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof BackendError) throw error
    throw new BackendError(isZip ? 'NovelAI 图片包无效或过大' : 'NovelAI 没有返回图片')
  }
}

function readJsonImage(bytes: Uint8Array) {
  const encoded = JSON.parse(Buffer.from(bytes).toString('utf8'))?.images?.[0]?.image
  if (typeof encoded !== 'string') throw new Error()
  const data = Buffer.from(encoded, 'base64')
  if (data.toString('base64') !== encoded) throw new Error()
  return data
}

async function readZip(bytes: Uint8Array, limit: number, signal: AbortSignal) {
  const zip = new ZipReader(new Uint8ArrayReader(bytes))
  try {
    let count = 0
    let image: FileEntry | undefined
    for await (const entry of zip.getEntriesGenerator()) {
      signal.throwIfAborted()
      if (++count > 16) throw new Error()
      if (!image && !entry.directory && /\.(png|webp|jpg|jpeg)$/i.test(entry.filename)) image = entry
    }
    if (!image || image.uncompressedSize > limit) throw new Error()
    const chunks: Uint8Array[] = []
    let size = 0
    await image.getData(new WritableStream<Uint8Array>({ write(chunk) {
      size += chunk.byteLength
      if (size > limit) throw new Error()
      chunks.push(chunk)
    } }), { signal, checkSignature: true, useWebWorkers: false })
    return Buffer.concat(chunks, size)
  } finally {
    await zip.close()
  }
}
