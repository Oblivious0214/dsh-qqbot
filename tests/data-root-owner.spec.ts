import { createHash } from 'node:crypto'
import { fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { apply } from '../src/index.ts'
import { acquireHostRoot } from '../src/data-root-owner.ts'
import { TransactionDomain } from '../src/data-transactions.ts'
import { DATA_ROOT_BUSY, MAINTENANCE_PATH } from '../src/maintenance-types.ts'

function snapshot(root: string) {
  const files: Record<string, string> = {}
  function visit(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) { files[path] = 'directory'; visit(path) }
      else files[path] = statSync(path, { bigint: true }).mtimeNs + ':' + createHash('sha256').update(readFileSync(path)).digest('hex')
    }
  }
  visit(root)
  return files
}

it('rejects a second host before recovery, takes over after process death', async () => {
  const home = mkdtempSync(join(tmpdir(), 'qqbot-owner-'))
  const children: ChildProcess[] = []
  function start(mode: string) {
    const child = fork(new URL('./fixtures/data-root-host.mjs', import.meta.url), [mode], {
      env: { ...process.env, DSH_HOME: home }, execArgv: ['--experimental-transform-types'],
    })
    children.push(child)
    const exit = once(child, 'exit')
    function message() {
      return Promise.race([once(child, 'message').then(([value]) => value), exit.then(() => { throw Error('host exited before reply') })])
    }
    return { child, exit, message }
  }
  try {
    const first = start('hold')
    const initial = await first.message()
    expect(initial.state).toBe('prepared')
    const root = join(home, 'qqbot')
    const before = snapshot(root)
    const blocked = start('probe')
    expect(await blocked.message()).toEqual({ code: 'DATA_ROOT_BUSY', message: DATA_ROOT_BUSY, routes: [MAINTENANCE_PATH] })
    await blocked.exit
    expect(snapshot(root)).toEqual(before)
    const committed = first.message()
    first.child.send('commit')
    expect(await committed).toBe(initial.before + '\nafter')
    await first.exit

    const crashed = start('hold')
    const interrupted = await crashed.message()
    expect(interrupted.state).toBe('prepared')
    crashed.child.kill('SIGKILL')
    await crashed.exit
    const successor = start('probe')
    expect(await successor.message()).toBe(interrupted.before)
    await successor.exit
    const cleared = start('clear')
    expect(await cleared.message()).toBe('cleared')
    const afterClear = start('probe')
    expect((await afterClear.message()).message).toBe(DATA_ROOT_BUSY)
    await afterClear.exit
    cleared.child.send('close')
    await cleared.exit
  } finally {
    await Promise.all(children.filter(c => c.exitCode === null && c.signalCode === null).map(c => {
      const done = once(c, 'exit'); c.kill('SIGKILL'); return done
    }))
  }
}, 30000)

it('recovers archives at startup only and preserves incomplete directories', () => {
  const root = mkdtempSync(join(tmpdir(), 'qqbot-archives-'))
  const archives = join(root, 'role-transactions')
  for (let i = 0; i < 256; i++) {
    const dir = join(archives, String(i))
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ version: 1, stamp: String(i), state: 'committed', paths: [] }))
  }
  const partial = join(archives, 'unfinished backup')
  mkdirSync(partial)
  writeFileSync(join(partial, 'original-0'), 'keep')
  const domain = new TransactionDomain(root, 'role-transactions')
  writeFileSync(join(archives, '17', 'manifest.json'), 'corrupt')
  const tx = domain.prepare([], {})
  expect(() => domain.prepare([], {})).toThrow()
  tx.commit()
  domain.prepare([], {}).rollback()
  expect(() => domain.reload()).toThrow()
  expect(() => domain.prepare([], {})).toThrow()
  expect(readFileSync(join(partial, 'original-0'), 'utf8')).toBe('keep')
})

it('holds the root while children drain and unlocks after rejected and throwing disposers', async () => {
  const home = mkdtempSync(join(tmpdir(), 'qqbot-disposal-'))
  vi.stubEnv('DSH_HOME', home)
  const ctx = new Context()
  const warn = vi.fn()
  const gate = Promise.withResolvers<void>()
  let disposed = 0
  const plugin = () => ({ dispose() {
    if (++disposed === 1) return gate.promise
    if (disposed === 2) throw Error('sync cleanup')
  } })
  const take = () => acquireHostRoot(join(home, 'qqbot'), 'test', () => undefined, warn)
  try {
    let cleanup!: () => unknown
    const stub = {
      get: () => undefined, plugin, logger: { warn },
      effect(fn: () => Generator<() => void>) { cleanup = ctx.effect(fn) },
    }
    apply(stub as unknown as Context)
    const closing = cleanup()
    expect(take()).toBeUndefined()
    gate.reject(Error('async cleanup'))
    await closing
    expect(warn).toHaveBeenCalledTimes(2)
    const replacement = take()
    expect(replacement).toBeTypeOf('function')
    replacement!()
  } finally {
    vi.unstubAllEnvs()
    rmSync(home, { recursive: true, force: true })
  }
})

it('pins the root for a detached native upgrade and transfers it once to its replacement', async () => {
  const root = mkdtempSync(join(tmpdir(), 'qqbot-upgrade-'))
  let finish!: () => void
  let job: Promise<void> | undefined = new Promise(resolve => { finish = resolve })
  const take = (profile: string) => acquireHostRoot(root, profile, () => job, error => { throw error })
  const first = take('desktop')!
  expect(take('desktop')).toBeUndefined()
  first()
  expect(take('other')).toBeUndefined()
  const replacement = take('desktop')!
  finish()
  await job
  job = undefined
  try { expect(take('other')).toBeUndefined() } finally { replacement() }
  const next = take('other')
  expect(next).toBeTypeOf('function')
  next!()
})
