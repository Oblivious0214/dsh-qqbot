import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { NO_ROLE, SessionBindings } from '../src/bindings.ts'
import { QqbotData } from '../src/content.ts'
import * as host from '../src/index.ts'
import { DEFAULT_JAILBREAK, JailbreakStore } from '../src/presets.ts'
import { assembleParts, renderRuntime } from '../src/prompt.ts'
import { runRole } from '../src/role-command.ts'
import { parseRole, RoleLibrary } from '../src/roles.ts'

const ROLE_A = '---\nid: alice\nname: 爱丽丝\ndescription: 同居室友\nvoice: v-0000000a\nmemeFrequency: high\n---\n\n爱丽丝的设定。\n'
const ROLE_B = '---\nname: 小B\n---\nB 的设定。'

function temp(): string {
  return mkdtempSync(join(tmpdir(), 'dsh-qqbot-content-'))
}

function writeRole(dir: string, entry: string, text: string): void {
  if (entry.endsWith('.md')) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, entry), text)
  } else {
    mkdirSync(join(dir, entry), { recursive: true })
    writeFileSync(join(dir, entry, 'ROLE.md'), text)
  }
}

function data(dir = temp(), warnings: string[] = []) {
  const warn = (message: string) => { warnings.push(message) }
  return new QqbotData(new RoleLibrary(join(dir, 'roles'), warn), SessionBindings.at(dir, warn), JailbreakStore.at(dir, warn), warn)
}

describe('role files', () => {
  it('parses the dsh-persona-switcher format', () => {
    expect(parseRole(ROLE_A, 'x')).toEqual({
      id: 'alice', name: '爱丽丝', description: '同居室友', persona: '爱丽丝的设定。',
      memeFrequency: 'high', voice: 'v-0000000a',
      dynamicsRevision: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
    })
    expect(parseRole('---\nmemeFrequency: often\n---\n正文', 'x')?.memeFrequency).toBeUndefined()
    expect(parseRole('---\nvoice: "v-1"\n---\n正文', 'x')?.voice).toBeUndefined()
    expect(parseRole(ROLE_B, 'bee')).toMatchObject({ id: 'bee', name: '小B', persona: 'B 的设定。' })
    expect(parseRole('---\nid: empty\n---\n  \n', 'x')).toBeUndefined()
    expect(parseRole('﻿---\r\nid: crlf\r\n---\r\n正文\r\n', 'x')).toMatchObject({ id: 'crlf', persona: '正文' })
  })

  it('scans bundle directories and flat files, skipping empty and duplicate ones', () => {
    const dir = temp()
    writeRole(dir, 'alice', ROLE_A)
    writeRole(dir, 'bee.md', ROLE_B)
    writeRole(dir, 'dup.md', '---\nid: alice\n---\n另一个')
    writeRole(dir, 'empty', '---\nid: empty\n---\n')
    mkdirSync(join(dir, 'images-only'))
    const warnings: string[] = []
    const library = new RoleLibrary(dir, m => { warnings.push(m) })
    expect(library.list().map(r => r.id)).toEqual(['alice', 'bee'])
    expect(warnings).toHaveLength(2)
  })
})

describe('jailbreak presets', () => {
  it('uses the built-in default without writing a file', () => {
    const dir = temp()
    const store = JailbreakStore.at(dir, () => {})
    expect(store.current()).toEqual(DEFAULT_JAILBREAK)
    expect(existsSync(join(dir, 'presets.json'))).toBe(false)
  })

  it('uses one current preset and survives a reload', () => {
    const dir = temp()
    const store = JailbreakStore.at(dir, () => {})
    store.save({ id: 'soft', name: '温和', head: 'H', mid: 'M', tail: 'T' }, true)
    store.setCurrent('soft')
    expect(store.current().id).toBe('soft')
    expect(store.current().id).toBe('soft')
    const reloaded = JailbreakStore.at(dir, () => {})
    expect(reloaded.current()).toEqual({ id: 'soft', name: '温和', head: 'H', mid: 'M', tail: 'T' })
  })

  it('removing a preset moves its roles and the default back, but keeps at least one', () => {
    const store = JailbreakStore.at(temp(), () => {})
    store.save({ id: 'soft', name: '温和', head: '', mid: '', tail: '' }, true)
    store.setCurrent('soft')
    store.remove('soft')
    expect(store.currentId).toBe('default')
    expect(store.snapshot()).not.toHaveProperty('roles')
    expect(() => store.remove('default')).toThrow(/至少/)
    expect(() => store.save({ id: 'Bad', name: 'x', head: '', mid: '', tail: '' }, true)).toThrow(/id/)
  })

  it('loads tolerantly and preserves a corrupt file for strict import checks', () => {
    const dir = temp()
    writeFileSync(join(dir, 'presets.json'), '{oops')
    const warnings: string[] = []
    expect(JailbreakStore.at(dir, m => { warnings.push(m) }).current()).toEqual(DEFAULT_JAILBREAK)
    expect(readFileSync(join(dir, 'presets.json'), 'utf8')).toBe('{oops')
    expect(existsSync(join(dir, 'presets.json.corrupt'))).toBe(false)
    writeFileSync(join(dir, 'presets.json'), JSON.stringify({ version: 2, current: 'gone', presets: [{ id: 'x', name: 'X', head: 'h', mid: '', tail: '' }, { id: 'BAD' }], roles: { a: 'gone' } }))
    const store = JailbreakStore.at(dir, () => {})
    expect(store.currentId).toBe('default')
    expect(store.list().map(p => p.id)).toEqual(['default'])
    expect(store.snapshot()).not.toHaveProperty('roles')
  })
})

describe('session binding', () => {
  it('a new session settles on the default role; later default changes do not move it', () => {
    const dir = temp()
    writeRole(join(dir, 'roles'), 'alice', ROLE_A)
    writeRole(join(dir, 'roles'), 'bee.md', ROLE_B)
    const content = data(dir)
    content.bindings.setDefaultRole('alice')
    expect(content.personaFor({ id: 's1' })).toBe('爱丽丝的设定。')
    content.settle({ id: 's1' })
    content.bindings.setDefaultRole('bee')
    expect(content.roleIdFor({ id: 's1' })).toBe('alice')
    expect(content.roleIdFor({ id: 's2' })).toBe('bee')
    // 重启后照样读到。
    expect(data(dir).roleIdFor({ id: 's1' })).toBe('alice')
  })

  it('an explicit "no role" is not taken over by the default', () => {
    const content = data()
    content.settle({ id: 's1' })
    expect(content.bindings.get('s1')).toBe(NO_ROLE)
    content.bindings.setDefaultRole('alice')
    expect(content.choiceFor({ id: 's1' })).toBe(NO_ROLE)
  })

  it('a deleted role leaves the session without persona but keeps the binding', () => {
    const content = data()
    content.bindings.set('s1', 'gone')
    expect(content.personaFor({ id: 's1' })).toBe('')
    expect(content.roleIdFor({ id: 's1' })).toBeUndefined()
    expect(content.bindings.get('s1')).toBe('gone')
  })

  it('records the role of each turn only when it changes, and survives a reload', () => {
    const dir = temp()
    const content = data(dir)
    // 还没定下角色的会话不记。
    content.bindings.recordTurn('s1', 1, 'alice')
    expect(content.bindings.turnsOf('s1')).toEqual([])
    content.bindings.set('s1', 'alice')
    content.bindings.recordTurn('s1', 1, 'alice')
    content.bindings.recordTurn('s1', 1, 'alice')
    content.bindings.recordTurn('s1', 2, 'alice')
    content.bindings.set('s1', 'bee')
    content.bindings.recordTurn('s1', 3, 'bee')
    content.bindings.set('s1', NO_ROLE)
    content.bindings.recordTurn('s1', 5, null)
    const expected = [{ turn: 1, role: 'alice' }, { turn: 3, role: 'bee' }, { turn: 5, role: null }]
    expect(content.bindings.turnsOf('s1')).toEqual(expected)
    expect(data(dir).bindings.turnsOf('s1')).toEqual(expected)
    expect(data(dir).bindings.get('s1')).toBe(NO_ROLE)
  })

  it('a re-run turn drops the records of later turns', () => {
    const content = data()
    content.bindings.set('s1', 'alice')
    content.bindings.recordTurn('s1', 1, 'alice')
    content.bindings.recordTurn('s1', 3, 'bee')
    content.bindings.recordTurn('s1', 4, 'alice')
    // 撤回到第 3 轮重新生成，这次用 alice。
    content.bindings.recordTurn('s1', 3, 'alice')
    expect(content.bindings.turnsOf('s1')).toEqual([{ turn: 1, role: 'alice' }])
  })

  it('loads turn records tolerantly', () => {
    const dir = temp()
    writeFileSync(join(dir, 'sessions.json'), JSON.stringify({
      version: 1,
      sessions: { s1: { role: 'bee', at: '', turns: [{ turn: 4, role: 'bee' }, { turn: 'x', role: 'a' }, { turn: 1, role: 'alice' }, { turn: 2, role: '' }, 7] } },
    }))
    expect(data(dir).bindings.turnsOf('s1')).toEqual([{ turn: 1, role: 'alice' }, { turn: 4, role: 'bee' }])
  })

  it('all role and no-role sessions follow the current preset', () => {
    const dir = temp()
    writeRole(join(dir, 'roles'), 'alice', ROLE_A)
    const content = data(dir)
    content.presets.save({ id: 'soft', name: '温和', head: 'SOFT', mid: '', tail: '' }, true)
    
    content.bindings.set('s1', 'alice')
    content.presets.setCurrent('soft')
    expect(content.jailbreakFor({ id: 's1' }).id).toBe('soft')
    expect(content.jailbreakFor({ id: 's2' }).id).toBe('soft')
  })
})

describe('/role', () => {
  const setup = () => {
    const dir = temp()
    writeRole(join(dir, 'roles'), 'alice', ROLE_A)
    return { dir, content: data(dir) }
  }
  const s1 = { id: 's1' }

  it('switches, clears and reports state', () => {
    const { content } = setup()
    expect(runRole(content, s1, '')).toMatchObject({ kind: 'success', text: expect.stringContaining('当前角色：无') })
    expect(runRole(content, s1, ' 爱丽丝')).toMatchObject({ kind: 'success', text: expect.stringContaining('已切换到 爱丽丝') })
    expect(content.personaFor(s1)).toBe('爱丽丝的设定。')
    // 也认 id，给直接改文件的用户用。
    expect(runRole(content, s1, ' alice').text).toContain('已经是')
    expect(runRole(content, s1, ' none').text).toContain('已取消角色 爱丽丝')
    expect(content.bindings.get('s1')).toBe(NO_ROLE)
  })

  it('rejects unknown roles and bad syntax without changing anything', () => {
    const { content } = setup()
    expect(runRole(content, s1, ' nobody')).toMatchObject({ kind: 'error', text: expect.stringContaining('爱丽丝') })
    expect(runRole(content, s1, ' nobody').text).not.toContain('alice')
    expect(runRole(content, s1, ' 爱丽丝 extra').kind).toBe('error')
    expect(content.bindings.get('s1')).toBeUndefined()
  })

  it('takes the whole input as the name, spaces included', () => {
    const { dir, content } = setup()
    writeRole(join(dir, 'roles'), 'c.md', '---\nname: Miss Kitty\n---\n猫。')
    expect(runRole(content, s1, ' Miss Kitty').text).toContain('已切换到 Miss Kitty')
    expect(runRole(content, s1, 'default Miss Kitty').text).toContain('默认使用 Miss Kitty')
    expect(content.bindings.defaultRole).toBe('c')
  })

  it('picks up role files edited on disk', () => {
    const { dir, content } = setup()
    writeRole(join(dir, 'roles'), 'bee.md', ROLE_B)
    expect(runRole(content, s1, ' 小B').kind).toBe('success')
    expect(content.personaFor(s1)).toBe('B 的设定。')
  })

  it('sets and clears the new-session default', () => {
    const { content } = setup()
    expect(runRole(content, s1, ' default 爱丽丝').text).toContain('默认使用 爱丽丝')
    expect(content.bindings.defaultRole).toBe('alice')
    expect(runRole(content, s1, ' default nobody').kind).toBe('error')
    runRole(content, s1, ' default none')
    expect(content.bindings.defaultRole).toBeUndefined()
  })
})

describe('host service with data', () => {
  it('reads roles from <DSH_HOME>/qqbot/roles and puts the role into persona and runtime', async () => {
    const home = temp()
    writeRole(join(home, 'qqbot', 'roles'), 'alice', ROLE_A)
    const previous = process.env['DSH_HOME']
    process.env['DSH_HOME'] = home
    const root = new Context()
    try {
      await root.plugin(host)
      const { content, store } = root.qqbot
      content.bindings.set('s1', 'alice')
      expect(assembleParts(content, store, { id: 's1' }).map(p => [p.name, p.text])).toEqual([
        ['qqbot:jb-head', DEFAULT_JAILBREAK.head],
        ['qqbot:persona', '爱丽丝的设定。'],
        ['qqbot:format-segment', expect.stringContaining('[qq]')],
        ['qqbot:format-voice', expect.stringContaining('"voice":true')],
      ])
      // 角色卡写了 high；只有 send_meme 在场时才有表情规则。
      expect(assembleParts(content, store, { id: 's1' }, { meme: true }).find(p => p.name === 'qqbot:format-meme')?.text)
        .toContain('表情频率：高')
      expect(renderRuntime(store, { id: 's1' })).toBe(`role: 爱丽丝\nvoice: ${root.qqbot.voice.promptStatus('v-0000000a')}`)
      expect(renderRuntime(store, { id: 's2' })).toBe(`voice: ${root.qqbot.voice.promptStatus(undefined)}`)
      // 外部插件按会话读当前角色；角色卡没写 proactivity 时为不限。
      expect(root.qqbot.role({ id: 's1' })).toEqual({ id: 'alice', name: '爱丽丝' })
      expect(root.qqbot.role({ id: 's2' })).toBeUndefined()
      content.bindings.setDefaultRole('alice')
      expect(root.qqbot.role({ id: 's2' })?.id).toBe('alice')
      expect(root.qqbot.role({ id: 's2' }, { boundOnly: true })).toBeUndefined()
      expect(root.qqbot.role({ id: 's1' }, { boundOnly: true })?.id).toBe('alice')
      writeRole(join(home, 'qqbot', 'roles'), 'alice', ROLE_A.replace('memeFrequency: high', 'proactivity: situational'))
      content.roles.reload()
      expect(root.qqbot.role({ id: 's1' })).toEqual({ id: 'alice', name: '爱丽丝', proactivity: 'situational' })
      writeRole(join(home, 'qqbot', 'roles'), 'alice', ROLE_A.replace('memeFrequency: high', 'motionActions: slide\nmotionRanges: upper, full'))
      content.roles.reload()
      expect(root.qqbot.role({ id: 's1' })).toEqual({ id: 'alice', name: '爱丽丝', motionActions: ['slide'], motionRanges: ['full', 'upper'] })
    } finally {
      await root.fiber.dispose()
      process.env['DSH_HOME'] = previous
    }
  })
})
