// Portable memory transfer, v1. Only normalized text and display names cross profiles.
// PBKDF2 parameters are fixed per version. A file cannot request unbounded work.
import { normalizeMemory } from './memory-format.ts'

const format = 'dsh-qqbot-memory'
const utf8 = new TextEncoder()
const header = utf8.encode(format + '/1')
export type MemoryEntry = { name: string; memory: string }

function base64(bytes: Uint8Array) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(text)
}

function decode(value: unknown) {
  if (typeof value !== 'string' || !value || value.length > 10 * 1024 * 1024) throw new TypeError('Invalid data')
  const bytes = Uint8Array.from(atob(value), c => c.charCodeAt(0))
  if (base64(bytes) !== value) throw new TypeError('Invalid data')
  return bytes
}

async function derive(password: string, salt: Uint8Array<ArrayBuffer>) {
  if (!crypto.subtle || password.trim().length < 8 || password.length > 256) throw new TypeError('Invalid password')
  const secret = await crypto.subtle.importKey('raw', utf8.encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    secret, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

function entries(rows: unknown): MemoryEntry[] {
  if (!Array.isArray(rows) || !rows.length || rows.length > 1000) throw new TypeError('Invalid memory count')
  return rows.map(({ name, memory }: MemoryEntry) => {
    if (typeof name !== 'string' || !name.trim() || name.length > 64 || /[\u0000-\u001f\u007f]/.test(name)
      || typeof memory !== 'string' || !memory.trim()) throw new TypeError('Invalid memory')
    const normalized = normalizeMemory(memory)
    if (!normalized) throw new TypeError('Empty memory')
    return { name: name.trim(), memory: normalized }
  })
}

export async function sealMemories(rows: readonly MemoryEntry[], password: string) {
  const bytes = utf8.encode(JSON.stringify(entries(rows)))
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await derive(password, salt)
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header }, key, bytes)
  return { format, version: 1, salt: base64(salt), iv: base64(iv), ciphertext: base64(new Uint8Array(encrypted)) }
}

export async function openMemories(file: unknown, password: string): Promise<MemoryEntry[]> {
  const data = file as Record<string, unknown>
  if (data?.format !== format || data.version !== 1) throw new TypeError('Invalid file')
  const salt = decode(data.salt)
  const iv = decode(data.iv)
  const encrypted = decode(data.ciphertext)
  if (salt.length !== 16 || iv.length !== 12 || encrypted.length < 16) throw new TypeError('Invalid file')
  const key = await derive(password, salt)
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: header }, key, encrypted)
  return entries(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
}
