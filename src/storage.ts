/**
 * dsh-qqbot 的数据目录和 JSON 读写。数据放在 `<DSH_HOME>/qqbot/`，不和旧插件共用文件。
 * 用同步 I/O：文件都很小，读只在启动和用户命令时发生；提示词组装是同步的，不能等异步加载。
 */

import { lstatSync, linkSync, unlinkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

/** DSH 的数据根目录。空的 DSH_HOME 视为未设置，否则路径会相对于进程工作目录。 */
export function dshHome(): string {
  const configured = process.env['DSH_HOME']?.trim() ?? ''
  return configured === '' ? join(homedir(), '.dsh') : configured
}

/** 本插件的数据目录：`<DSH_HOME>/qqbot`。 */
export function dataDir(home = dshHome()): string {
  return join(home, 'qqbot')
}

export type Warn = (message: string) => void

const blocked = new Map<string, Error>()
const failures = new Map<string, number>()
export const readGeneration = (file: string) => failures.get(key(file)) ?? 0
const key = (file: string) => process.platform === 'win32' ? resolve(file).toLowerCase() : resolve(file)
function retry<T>(operation: () => T): T {
  for (let attempt = 0; ; attempt++) {
    try {
      return operation()
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (attempt >= 3 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * (attempt + 1))
    }
  }
}

interface JsonRecovery {
  restored?: string
  valid(value: unknown): boolean
  replacement(): unknown
}
export function readJson(file: string, warn: Warn, recovery?: JsonRecovery): unknown {
  const recover = (target: string) => {
    operation = 'recover'
    const replacement = recovery!.replacement()
    blocked.delete(key(file))
    writeJson(file, replacement)
    if (recovery?.restored) warn('qqbot: ' + target + ' ' + recovery.restored)
    return replacement
  }
  let operation = 'read'
  try {
    let text: string
    try { text = retry(() => readFileSync(file, 'utf8')) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      if (recovery) {
        // The first quarantine link survives a failed replacement and a process restart.
        try { retry(() => lstatSync(file + '.corrupt')) } catch (probe) {
          if ((probe as NodeJS.ErrnoException).code !== 'ENOENT') throw probe
          blocked.delete(key(file))
          return undefined
        }
        return recover(file + '.corrupt')
      }
      blocked.delete(key(file))
      return undefined
    }
    let value: unknown
    try {
      value = JSON.parse(text.replace(/^\uFEFF/, ''))
      if (recovery && !recovery.valid(value)) throw new Error('invalid record')
    } catch {
      operation = 'quarantine'
      let target = file + '.corrupt'
      for (;;) {
        try { retry(() => linkSync(file, target)); break } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
          target = file + '.corrupt.' + randomUUID()
        }
      }
      retry(() => unlinkSync(file))
      warn('qqbot: ' + file + ' -> ' + target)
      if (recovery) return recover(target)
    }
    blocked.delete(key(file))
    return value
  } catch (error) {
    const failure = new Error('qqbot: ' + operation + ' ' + file + ' (' + ((error as NodeJS.ErrnoException).code ?? 'IO') + ')', { cause: error })
    failures.set(key(file), readGeneration(file) + 1)
    blocked.set(key(file), failure)
    warn(failure.message)
    throw failure
  }
}

export function writeJson(file: string, value: unknown): void {
  writeText(file, `${JSON.stringify(value, undefined, 2)}\n`)
}

/** 写到同目录的临时文件再改名，读者不会看到写了一半的文件。 */
export function writeText(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, text, 'utf8')
    renameWithRetry(temporary, file)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}

/** Windows 上目标文件被杀毒或编辑器短暂占用时 rename 会报 EPERM/EACCES/EBUSY，稍等重试几次。 */
export function renameWithRetry(from: string, to: string): void {
  const failure = blocked.get(key(to))
  if (failure) throw failure
  retry(() => renameSync(from, to))
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
