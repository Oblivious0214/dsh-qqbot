import { describe, expect, it } from 'vitest'
import type { Message } from '@deepseek-ai/dsh-llm'
import { dynamicsUpdate, visibleDynamics } from '../../src/role-dynamics/updates.ts'
import { digest } from '../../src/role-dynamics/history.ts'
import { RoleDynamicsService } from '../../src/role-dynamics/service.ts'
import { initialValues } from '../../src/role-dynamics/validate.ts'
import { candidate, end, example, fixture, openTurn, operation, result } from './fixtures.ts'

describe('atomic transactions, sources and lifecycle', () => {
  it('static roles create no files, projection, turn or host flush', async () => {
    const f = fixture(); f.configs.set('r', undefined)
    expect(await f.service.readSnapshot(f.target)).toBeUndefined()
    expect(await f.service.projectModel(f.target)).toBeUndefined()
    expect(await f.service.beginTurn(f.target, 0)).toBeUndefined()
    expect(f.store.saves).toBe(0)
  })
  it('one invalid batch item changes nothing; successful write notifies immutable snapshot', async () => {
    const f = fixture(); const snapshot = (await f.service.readSnapshot(f.target))!; const notices: unknown[] = []
    f.service.subscribe(f.target, value => { notices.push(value); expect(Object.isFrozen(value.values)).toBe(true) })
    await expect(f.service.commit(f.target, operation(snapshot, f.owner, 'bad', [{ name: '好感', value: 31 }, { name: '心情', value: '错误' }]))).rejects.toThrow()
    expect((await f.service.readSnapshot(f.target))!.values['好感']).toBe(20); expect(notices).toHaveLength(0)
    const next = await f.service.commit(f.target, operation(snapshot, f.owner))
    expect(next.snapshot.revision).toBe(1); expect(notices).toHaveLength(1)
    expect(() => { next.snapshot.values['好感'] = 70 }).toThrow()
  })
  it('idempotent receipts survive service restart and cache cleanup; mismatch conflicts', async () => {
    const f = fixture(); const snapshot = (await f.service.readSnapshot(f.target))!
    const op = operation(snapshot, f.owner); const first = await f.service.commit(f.target, op)
    f.service.clearCaches(); expect(await f.service.commit(f.target, op)).toEqual(first)
    await expect(f.service.commit(f.target, { ...op, changes: [{ name: '好感', value: 32 }] })).rejects.toThrow(/不同内容/)
    const restarted = new RoleDynamicsService(f.options); const owner = restarted.createOwnerSource()
    expect(await restarted.commit(f.target, { ...op, source: owner })).toEqual(first)
  })
  it('no-change has a durable receipt and does not notify or increase revision', async () => {
    const f = fixture(); const snapshot = (await f.service.readSnapshot(f.target))!; let notices = 0
    f.service.subscribe(f.target, () => notices++)
    const op = operation(snapshot, f.owner, 'same', [{ name: '好感', value: 20 }])
    expect((await f.service.commit(f.target, op)).status).toBe('no-change')
    await f.service.commit(f.target, operation(snapshot, f.owner, 'next'))
    expect((await f.service.commit(f.target, op)).snapshot.revision).toBe(0); expect(notices).toBe(1)
  })
  it('concurrent CAS commits exactly once; duplicate normalized names reject', async () => {
    const f = fixture(); const snapshot = (await f.service.readSnapshot(f.target))!
    const responses = await Promise.allSettled([f.service.commit(f.target, operation(snapshot, f.owner, 'a')), f.service.commit(f.target, operation(snapshot, f.owner, 'b'))])
    expect(responses.map(value => value.status).sort()).toEqual(['fulfilled', 'rejected'])
    const current = (await f.service.readSnapshot(f.target))!
    await expect(f.service.commit(f.target, operation(current, f.owner, 'duplicate', [{ name: '好感', value: 40 }, { name: ' 好感 ', value: 50 }]))).rejects.toThrow(/重复/)
  })
  it('roles and sessions have separate progress and plugin sources cannot impersonate owners', async () => {
    const f = fixture(); const first = (await f.service.readSnapshot(f.target))!
    f.history.make('other'); f.selected.set('other', 'r')
    const other = { sessionId: 'other', roleId: 'r' }; const snapshot = (await f.service.readSnapshot(other))!
    expect(snapshot.progressId).not.toBe(first.progressId)
    await expect(f.service.commit(other, operation(first, f.owner))).rejects.toThrow(/代次/)
    await f.service.commit(other, operation(snapshot, f.owner)); expect((await f.service.readSnapshot(f.target))!.values['好感']).toBe(20)
    f.configs.set('r2', example()); f.selected.set('s', 'r2')
    const second = (await f.service.readSnapshot({ sessionId: 's', roleId: 'r2' }))!
    expect(second.values['好感']).toBe(20)
    await expect(f.service.commit(f.target, operation(first, f.owner))).rejects.toThrow(/选择/)
  })
})

describe('frozen turns and final success', () => {
  it('只复用能在模型历史里逐项核对的已结算值，跨阶段仍明确更新设定', async () => {
    const f = fixture()
    let turn = await openTurn(f)
    for (const [index, value] of [21, 30].entries()) {
      const before = visibleDynamics(turn)
      const message = { id: 'a-' + index, role: 'assistant', content: [{ type: 'tool-call', id: 'call',
        name: 'qqbot_update_state', arguments: JSON.stringify({ changes: [{ name: '好感', value }] }) }] }
      f.history.event('s', 'assistant/message', { turn: index + 1, message })
      const seq = await candidate(f, turn, value, 'call', 'op-' + index)
      const reply = { id: 'r-' + index, role: 'tool', source: { kind: 'tool', callId: 'call' }, toolCallId: 'call',
        content: [{ type: 'text', text: '{"accepted":true}' }], isError: false }
      f.history.event('s', 'tool/result', { turn: index + 1, message: reply }, { sourceEventSeqs: [seq] })
      end(f, 'completed', true, index + 1)
      const receipt = await f.service.settleTurn(turn)
      expect(receipt.status).toBe('committed')
      if (index === 1) {
        await f.service.commit(f.target, operation(receipt.snapshot, f.owner, 'manual-name', [{ name: '称呼', value: '同学' }]))
      }
      turn = await openTurn(f, index + 2)
      const history = [message, reply] as unknown as Message[]
      const update = dynamicsUpdate(before, turn, history)
      expect(update.evidence).toEqual(history)
      const stage = index === 0 ? '' : '\n此前的动态设定已失效。\n新生效的动态设定：\n熟悉正文'
      expect(update.text).toBe(index === 0 ? '' : '当前状态：{"称呼":"同学"}' + stage)
      const missing = dynamicsUpdate(before, turn, history.slice(0, 1))
      expect(missing.text).toBe(index === 0 ? '当前状态：{"好感":21}' : '当前状态：{"好感":30,"称呼":"同学"}' + stage)
      expect(dynamicsUpdate(before, { ...turn, settled: [] }, history)).toEqual(missing)
      expect(dynamicsUpdate(before, turn, [{ ...message, content: [] }, reply] as unknown as Message[])).toEqual(missing)
    }
  })
  it('same turn steps/retry share frozen identity and projection; same target twice does not increment twice', async () => {
    const f = fixture(); const handle = await openTurn(f)
    const first = await candidate(f, handle, 31); result(f, first)
    expect((await f.service.readSnapshot(f.target))!.values['好感']).toBe(20)
    const again = (await f.service.beginTurn(f.target, 0))!
    expect(again).toEqual(handle)
    const second = await candidate(f, handle, 31, 'call2'); result(f, second, 'call2')
    expect(again.projection.texts).toEqual(['初识正文'])
    end(f); const settled = await f.service.settleTurn(handle)
    expect(settled.status).toBe('committed'); expect(settled.snapshot.values['好感']).toBe(31); expect(settled.snapshot.revision).toBe(1)
    f.service.clearCaches()
    expect(await f.service.settleTurn(handle)).toEqual(settled)
    expect((await f.service.projectModel(f.target))!.texts).toEqual(['熟悉正文'])
    expect(handle.projection.texts).toEqual(['初识正文'])
  })
  it('evicts terminal receipts while a held old handle still resolves from disk', async () => {
    const f = fixture()
    const handle = await openTurn(f)
    end(f)
    const original = await f.service.settleTurn(handle)
    for (let i = 0; i < 128; i++) {
      const roleId = 'r' + i, sessionId = 's' + i
      f.history.make(sessionId); f.configs.set(roleId, example()); f.selected.set(sessionId, roleId)
      const start = f.history.event(sessionId, 'turn/start', { turn: 1 })
      const next = (await f.service.beginTurn({ roleId, sessionId }, start))!
      f.history.event(sessionId, 'turn/end', { turn: 1, reason: { kind: 'error' } })
      await f.service.settleTurn(next)
    }
    expect(f.service['receipts'].size).toBe(128)
    expect(f.service['receipts'].has(handle.token)).toBe(false)
    expect(await f.service.settleTurn(handle)).toEqual(original)
    f.service.invalidateTarget('r', 's')
    await expect(f.service.settleTurn(handle)).rejects.toThrow()
  })
  it('successful calls merge in event order; failed calls do not override', async () => {
    const f = fixture(); const handle = await openTurn(f)
    const first = await candidate(f, handle, 40, 'one'); result(f, first, 'one')
    const second = await candidate(f, handle, 60, 'two'); result(f, second, 'two')
    const third = await candidate(f, handle, 90, 'three'); result(f, third, 'three', true)
    end(f); expect((await f.service.settleTurn(handle)).snapshot.values['好感']).toBe(60)
  })
  it.each(['error', 'forked'])('%s ending discards', async kind => {
    const f = fixture(); const handle = await openTurn(f); const seq = await candidate(f, handle); result(f, seq); end(f, kind)
    const settled = await f.service.settleTurn(handle)
    expect(settled.status).toBe('discarded'); expect(settled.snapshot.values['好感']).toBe(20)
    expect((await f.service.readSnapshot(f.target))!.revision).toBe(0)
  })
  it.each(['no-end', 'failed-tool', 'wrong-source'])('%s cannot commit', async mode => {
    const f = fixture(); const handle = await openTurn(f); const seq = await candidate(f, handle)
    if (!['missing-result', 'wrong-source'].includes(mode)) result(f, seq, 'call', mode === 'failed-tool')
    if (mode === 'wrong-source') result(f, seq + 99)
    if (mode === 'duplicate-result') result(f, seq)
    if (mode === 'tool-error-metadata') f.history.cuts.get('s')!.events.at(-1)!.data.error = { message: 'post policy failed' }
    if (mode === 'interrupted-message') f.history.event('s', 'assistant/message', { turn: 1, interrupted: true })
    if (mode !== 'no-end') end(f, 'completed', !['no-message', 'interrupted-message'].includes(mode))
    const settled = await f.service.settleTurn(handle)
    expect(settled.status).toBe(mode === 'no-end' ? 'pending' : 'discarded')
    expect(settled.snapshot.values['好感']).toBe(20)
  })
  it('manual edit keeps frozen view but invalidates entire AI batch at final CAS', async () => {
    const f = fixture(); const handle = await openTurn(f); const seq = await candidate(f, handle); result(f, seq)
    await f.service.commit(f.target, operation(handle.snapshot, f.owner, 'manual', [{ name: '好感', value: 80 }]))
    expect((await f.service.beginTurn(f.target, 0))!.projection).toEqual(handle.projection)
    end(f); const settled = await f.service.settleTurn(handle)
    expect(settled.status).toBe('conflict'); expect(settled.snapshot.values['好感']).toBe(80)
    const next = await openTurn(f, 2)
    expect(dynamicsUpdate(visibleDynamics(handle), next, []).text).toBe('当前状态：{"好感":80}\n此前的动态设定已失效。\n新生效的动态设定：\n亲近正文')
  })
  it('工具接收后手动改回原值，只在下一轮澄清一次', async () => {
    const f = fixture(), turn = await openTurn(f)
    const seq = await candidate(f, turn, 21)
    result(f, seq); end(f)
    const settled = await f.service.settleTurn(turn)
    await f.service.commit(f.target, operation(settled.snapshot, f.owner, 'back', [{ name: '好感', value: 20 }]))
    const next = await openTurn(f, 2)
    expect(next.settled).toBeUndefined()
    expect(dynamicsUpdate(visibleDynamics(turn), next, []).text).toBe('当前状态：{"好感":20}')
    expect(dynamicsUpdate(visibleDynamics(next), next, []).text).toBe('')
  })
  it('flush failure blocks subsequent reads and preserves retryable candidates', async () => {
    const f = fixture(); const handle = await openTurn(f); const seq = await candidate(f, handle); result(f, seq); end(f)
    f.history.flushFault = async () => { throw new Error('host flush') }
    expect((await f.service.settleTurn(handle)).status).toBe('pending')
    await expect(f.service.readSnapshot(f.target)).rejects.toThrow(/host flush/)
    f.history.flushFault = undefined
    expect((await f.service.settleTurn(handle)).snapshot.values['好感']).toBe(31)
  })
})

describe('branch replay and event evidence', () => {
  it('manual tail survives reopen, old-cut fork excludes it, next-event fork includes it in order', async () => {
    const f = fixture(); f.history.event('s', 'user/message', { text: 'first' })
    let snapshot = (await f.service.readSnapshot(f.target))!
    snapshot = (await f.service.commit(f.target, operation(snapshot, f.owner, 'a', [{ name: '好感', value: 40 }]))).snapshot
    await f.service.commit(f.target, operation(snapshot, f.owner, 'b', [{ name: '好感', value: 80 }]))
    const restarted = new RoleDynamicsService(f.options)
    expect((await restarted.readSnapshot(f.target))!.values['好感']).toBe(80)
    f.history.fork('s', 'old', 1); f.selected.set('old', 'r')
    expect((await restarted.readSnapshot({ sessionId: 'old', roleId: 'r' }))!.values['好感']).toBe(20)
    f.history.event('s', 'user/message', { text: 'next' })
    f.history.fork('s', 'new', 2); f.selected.set('new', 'r')
    const child = (await restarted.readSnapshot({ sessionId: 'new', roleId: 'r' }))!
    expect(child.values['好感']).toBe(80)
    await restarted.commit({ sessionId: 'new', roleId: 'r' }, operation(child, restarted.createOwnerSource(), 'child', [{ name: '好感', value: 90 }]))
    expect((await restarted.readSnapshot(f.target))!.values['好感']).toBe(80)
  })
  it('completed cutoff reconstructs pending candidates; open cutoff never inherits them', async () => {
    const f = fixture(); const handle = await openTurn(f); const seq = await candidate(f, handle); result(f, seq)
    f.history.fork('s', 'open'); f.selected.set('open', 'r')
    f.history.event('open', 'turn/end', { turn: 1, reason: { kind: 'forked' } })
    expect((await f.service.readSnapshot({ sessionId: 'open', roleId: 'r' }))!.values['好感']).toBe(20)
    end(f); f.history.fork('s', 'done'); f.selected.set('done', 'r')
    const child = (await f.service.readSnapshot({ sessionId: 'done', roleId: 'r' }))!
    expect(child.values['好感']).toBe(31)
    f.history.fork('done', 'grandchild'); f.selected.set('grandchild', 'r')
    expect((await f.service.readSnapshot({ sessionId: 'grandchild', roleId: 'r' }))!.values['好感']).toBe(31)
    expect((await f.service.settleTurn(handle)).snapshot.revision).toBe(1)
  })
  it('fork old stage does not use parent future; same turn number has distinct identity', async () => {
    const f = fixture(); const handle = await openTurn(f); const seq = await candidate(f, handle); result(f, seq); const endSeq = end(f)
    await f.service.settleTurn(handle)
    const snapshot = (await f.service.readSnapshot(f.target))!
    await f.service.commit(f.target, operation(snapshot, f.owner, 'future', [{ name: '好感', value: 90 }]))
    f.history.event('s', 'user/message', { text: 'future marker' })
    f.history.fork('s', 'past', endSeq + 1); f.selected.set('past', 'r')
    const past = (await f.service.readSnapshot({ sessionId: 'past', roleId: 'r' }))!
    expect(past.values['好感']).toBe(31); expect(past.progressId).not.toBe(snapshot.progressId)
    f.history.make('same-turn'); f.selected.set('same-turn', 'r'); f.history.event('same-turn', 'turn/start', { turn: 1 })
    const other = (await f.service.beginTurn({ sessionId: 'same-turn', roleId: 'r' }, 0))!
    expect(other.snapshot.values['好感']).toBe(20); expect(other.token).not.toBe(handle.token)
  })
  it('compaction is a new event, not rollback; real shortened history creates new generation', async () => {
    const f = fixture(); f.history.event('s', 'user/message', { text: 'a' })
    let snapshot = (await f.service.readSnapshot(f.target))!
    snapshot = (await f.service.commit(f.target, operation(snapshot, f.owner))).snapshot
    f.history.event('s', 'compaction', { surface: [] })
    expect((await f.service.readSnapshot(f.target))!.values['好感']).toBe(31)
    const cut = f.history.cuts.get('s')!; cut.events = cut.events.slice(0, 1); cut.seq = 1
    const rewind = (await f.service.readSnapshot(f.target))!
    expect(rewind.values['好感']).toBe(20); expect(rewind.generation).not.toBe(snapshot.generation)
    await expect(f.service.commit(f.target, operation(snapshot, f.owner))).rejects.toThrow(/代次/)
  })
  it('corrupt journal never resets to initial state', async () => {
    const f = fixture(); await f.service.readSnapshot(f.target)
    const corrupt: any = f.store.data.get('r'); corrupt.progress[0].records[0].snapshot.values['好感'] = 'broken'
    const before = structuredClone(corrupt)
    await expect(f.service.readSnapshot(f.target)).rejects.toThrow(/日志损坏/)
    expect(f.store.data.get('r')).toEqual(before)
  })
})

describe('configuration lifecycle', () => {
  it('approved compatible edit migrates once, preserves initial values, invalidates frozen candidates', async () => {
    const f = fixture(); const handle = await openTurn(f); const seq = await candidate(f, handle); result(f, seq)
    const next = example(); next.fields[0]!.initial = 99
    next.fields.push({ name: '新增', type: 'boolean', initial: true, visible: false, aiWritable: false })
    await f.service.approveEvolution('r', next); f.configs.set('r', next); end(f)
    const snapshot = (await f.service.readSnapshot(f.target))!
    expect(snapshot.values).toMatchObject({ 好感: 20, 新增: true })
    expect((await f.service.settleTurn(handle)).status).toBe('conflict')
    const turnStart = f.history.event('s', 'turn/start', { turn: 2 }); const nextTurn = (await f.service.beginTurn(f.target, turnStart))!
    const nextCall = await candidate(f, nextTurn, 50, 'next'); result(f, nextCall, 'next'); end(f, 'completed', true, 2)
    expect((await f.service.settleTurn(nextTurn)).snapshot.values['好感']).toBe(50)
  })
  it('all historical snapshots constrain narrowing, explicit rename keeps values, disabled retains progress', async () => {
    const f = fixture(); let snapshot = (await f.service.readSnapshot(f.target))!
    snapshot = (await f.service.commit(f.target, operation(snapshot, f.owner, 'high', [{ name: '好感', value: 80 }]))).snapshot
    f.history.event('s', 'user/message', { text: 'marker' })
    await f.service.commit(f.target, operation(snapshot, f.owner, 'low', [{ name: '好感', value: 20 }]))
    const narrow = example(); (narrow.fields[0] as any).max = 50
    expect(f.service.planConfiguration('r', narrow).compatible).toBe(false)
    await expect(f.service.approveEvolution('r', narrow)).rejects.toThrow(/重置/)
    const rename = example(); rename.fields[2]!.name = '昵称'; await f.service.approveEvolution('r', rename, { 称呼: '昵称' }); f.configs.set('r', rename)
    expect((await f.service.readSnapshot(f.target))!.values['昵称']).toBe('朋友')
    const disabled = structuredClone(rename); disabled.enabled = false
    await f.service.approveEvolution('r', disabled); f.configs.set('r', disabled)
    expect(await f.service.projectModel(f.target)).toEqual({ fields: [], texts: [] })
    expect((await f.service.readSnapshot(f.target))!.values['好感']).toBe(20)
    await f.service.approveEvolution('r', rename); f.configs.set('r', rename)
    expect((await f.service.readSnapshot(f.target))!.values['昵称']).toBe('朋友')
  })
  it('reset establishes new generation and retained old fork snapshot remains recoverable', async () => {
    const f = fixture(); f.history.event('s', 'user/message', { text: 'first' })
    const snapshot = (await f.service.readSnapshot(f.target))!
    await f.service.commit(f.target, operation(snapshot, f.owner, 'high', [{ name: '好感', value: 80 }]))
    f.history.event('s', 'user/message', { text: 'second' }); await f.service.readSnapshot(f.target)
    f.history.event('s', 'user/message', { text: 'third' }); await f.service.resetRole('r')
    expect((await f.service.readSnapshot(f.target))!.values).toEqual(initialValues(example()))
    f.history.fork('s', 'old-before-reset', 2); f.selected.set('old-before-reset', 'r')
    expect((await f.service.readSnapshot({ sessionId: 'old-before-reset', roleId: 'r' }))!.values['好感']).toBe(80)
  })
  it('reset to incompatible config blocks the half transaction until ROLE definition matches', async () => {
    const f = fixture(); await f.service.readSnapshot(f.target)
    const next = example(); next.fields[2] = { name: '称呼', type: 'boolean', initial: true, visible: true, aiWritable: false }
    await f.service.resetRole('r', next)
    await expect(f.service.readSnapshot(f.target)).rejects.toThrow(/尚未对齐/)
    f.configs.set('r', next)
    expect((await f.service.readSnapshot(f.target))!.values['称呼']).toBe(true)
  })
})
