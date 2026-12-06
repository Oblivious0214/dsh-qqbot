import { mkdirSync, lstatSync, unlinkSync, writeFileSync, renameSync } from 'node:fs'
import { hostname } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const lock = '.host-lock.sqlite'
const record = '.host-owner.json'
export function ownerFile(name: string) {
  return [lock, lock + '-journal', lock + '-shm', lock + '-wal', record, record + '.tmp'].includes(name.toLowerCase())
}

/** The empty SQLite file supplies an OS lock. Never unlink its inode during cleanup. */
export function acquireDataRoot(root: string, profile: string): (() => void) | undefined {
  mkdirSync(root, { recursive: true })
  for (const path of [root, join(root, lock)]) {
    const item = lstatSync(path, { throwIfNoEntry: false })
    if (item && (item.isSymbolicLink() || (path !== root && (!item.isFile() || item.nlink !== 1)))) {
      throw new Error('Unsafe QQ Bot owner path: ' + path)
    }
  }
  const db = new DatabaseSync(join(root, lock))
  try {
    // No schema, journal or user data writes. The kernel releases this even on SIGKILL.
    db.exec('PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE')
  } catch (error) {
    db.close()
    if ((error as { errcode?: number }).errcode === 5) return undefined
    throw error
  }
  const path = join(root, record)
  try {
    const startedAt = new Date(performance.timeOrigin).toISOString()
    const temp = path + '.tmp'
    try { unlinkSync(temp) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    writeFileSync(temp, JSON.stringify({ pid: process.pid, hostname: hostname(), startedAt, profile }), { flag: 'wx' })
    renameSync(path + '.tmp', path)
    return () => { try { unlinkSync(path) } finally { db.close() } }
  } catch (error) { db.close(); throw error }
}

// Native upgrades survive module replacement. Only a detached lock for the same profile
// may be handed to its replacement; two active plugins still compete at the OS boundary.
const upgradesKey = Symbol.for('dsh-qqbot.detached-upgrade-locks')
interface DetachedLock { profile: string; unlock: () => void }
const processState = globalThis as typeof globalThis & { [upgradesKey]?: Map<string, DetachedLock> }
const detached = processState[upgradesKey] ??= new Map()

export function acquireHostRoot(root: string, profile: string, pendingInstall: () => Promise<void> | undefined,
  warn: (error: unknown) => void): (() => void) | undefined {
  const key = process.platform === 'win32' ? resolve(root).toLowerCase() : resolve(root)
  const previous = detached.get(key)
  const unlock = previous?.profile === profile ? previous.unlock : acquireDataRoot(root, profile)
  if (!unlock) return undefined
  detached.delete(key)
  return () => {
    const job = pendingInstall()
    if (!job) { unlock(); return }
    const held = { profile, unlock }
    detached.set(key, held)
    const finish = () => {
      if (detached.get(key) !== held) return
      detached.delete(key)
      try { unlock() } catch (error) { warn(error) }
    }
    void job.then(finish, finish)
  }
}
