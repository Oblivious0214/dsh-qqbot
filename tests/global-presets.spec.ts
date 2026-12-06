import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { JailbreakStore } from '../src/presets.ts'
import { serializeConfigurationPackage, parseConfigurationPackage } from '../src/config-package.ts'
const roots: string[] = []
const a = { id: 'a', name: 'A', head: ' A\r\n原文 ', mid: '中', tail: '末' }
const b = { id: 'b', name: 'B', head: 'B', mid: '', tail: '' }
const legacy = { version: 1, default: 'b', presets: [a, b], roles: { alice: 'a', orphan: 'a' } }
function setup() { const root = mkdtempSync(join(tmpdir(), 'qqbot-global-presets-')); roots.push(root); return root }
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
describe('global preset migration', () => {
  it('preserves all original bytes once, drops bindings and uses the old default on every reload', () => {
    const root = setup(), file = join(root, 'presets.json')
    const original = Buffer.from('\uFEFF' + JSON.stringify(legacy, undefined, 4) + '\r\n')
    writeFileSync(file, original)
    const store = JailbreakStore.at(root, () => {})
    expect(store.snapshot()).toEqual({ version: 2, current: 'b', presets: legacy.presets })
    expect(readFileSync(file + '.pre-v2')).toEqual(original)
    const migrated = readFileSync(file)
    store.reload(); JailbreakStore.at(root, () => {})
    expect(readFileSync(file)).toEqual(migrated)
    expect(readFileSync(file + '.pre-v2')).toEqual(original)
    store.setCurrent('a'); store.reload(); expect(store.currentId).toBe('a')
    expect(readFileSync(file + '.pre-v2')).toEqual(original)
  })
  it('does not replace an earlier migration backup on retry', () => {
    const root = setup(), file = join(root, 'presets.json')
    writeFileSync(file, JSON.stringify(legacy)); writeFileSync(file + '.pre-v2', 'earlier original')
    expect(JailbreakStore.at(root, () => {}).currentId).toBe('b')
    expect(readFileSync(file + '.pre-v2', 'utf8')).toBe('earlier original')
  })
  it.each(['broken', 'invalid-current', 'backup-failure'])('preserves disk evidence on %s', mode => {
    const root = setup(), file = join(root, 'presets.json'), warnings: string[] = []
    const original = mode === 'broken' ? '{bad' : JSON.stringify({ ...legacy, default: mode === 'invalid-current' ? 'missing' : 'b' })
    writeFileSync(file, original)
    if (mode === 'backup-failure') mkdirSync(file + '.pre-v2')
    const store = JailbreakStore.at(root, message => { warnings.push(message) })
    expect(readFileSync(file, 'utf8')).toBe(original); expect(warnings.length).toBeGreaterThan(0)
    expect(() => store.importBaseline()).toThrow()
    if (mode !== 'backup-failure') expect(existsSync(file + '.pre-v2')).toBe(false)
  })
  it('creation, copy and editing do not activate; active edits and deletion use the same current selection', () => {
    const store = JailbreakStore.at(setup(), () => {})
    store.save(a, true); store.save(b, true); expect(store.currentId).toBe('default')
    store.setCurrent('b'); store.save({ ...b, head: 'updated' }, false)
    expect(store.current().head).toBe('updated')
    store.save({ ...a, id: 'copy', name: '副本' }, true); expect(store.currentId).toBe('b')
    store.remove('b'); expect(store.currentId).toBe('default')
    store.remove('a'); store.remove('copy'); expect(() => store.remove('default')).toThrow('至少')
    expect(() => store.setCurrent('unsaved')).toThrow()
  })
  it('ignores legacy package bindings and exports no role preset or implicit dependency', () => {
    const incoming = parseConfigurationPackage({ format: 'dsh-qqbot-config', version: 1, roles: [{ name: '角色', persona: '正文', preset: '不存在' }] })
    expect(incoming.roles[0]).not.toHaveProperty('preset')
    const out = serializeConfigurationPackage({ presets: [a], roles: [{ id: 'r', name: '角色', description: '', persona: '正文', memory: '' }] }, 'roles')
    expect(out.presets).toEqual([]); expect(out.roles[0]).not.toHaveProperty('preset')
  })
})
