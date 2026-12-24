import { useEffect, useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { ActionDialog } from './action-dialog.tsx'
import type { MaintenanceClient } from './maintenance.ts'
import type { CleanupKind } from '../maintenance-types.ts'
import { CONFIG_MAX_BYTES, CONFIG_PATH } from '../config-types.ts'
import { writeHeaders } from './cleanup-epoch.ts'
import type { LibraryView } from '../library-types.ts'
import { sealMemories, type MemoryEntry } from '../memory-transfer.ts'

export function DataSettings({ onImport, maintenance, onBusy, readLibrary }: {
  onImport(): void; maintenance?: MaintenanceClient | undefined; onBusy(busy: boolean): void; readLibrary(): Promise<LibraryView>
}) {
  const [error, setError] = useState('')
  const [exporting, setExporting] = useState(false)
  const [memories, setMemories] = useState<MemoryEntry[]>([])
  const [selection, setSelection] = useState('all')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const close = () => { setPassword(''); setRepeat(''); setMemories([]); setSelection('all'); setError('') }
  async function prepare() {
    setExporting(true); onBusy(true); setError('')
    try {
      if (!globalThis.crypto?.subtle) throw new Error('当前页面无法加密，请在桌面端打开。')
      const rows = (await readLibrary()).roles.filter(r => r.memory?.trim()).map(r => ({ name: r.name, memory: r.memory! }))
      if (!rows.length) throw new Error('还没有已保存的角色记忆。')
      setMemories(rows)
    } catch (e) { setError(e instanceof Error ? e.message : '读取记忆失败。') }
    finally { setExporting(false); onBusy(false) }
  }
  async function exportMemory() {
    if (exporting || password !== repeat || password.trim().length < 8) return
    setExporting(true); onBusy(true)
    try {
      const selected = selection === 'all' ? memories : [memories[Number(selection)]!]
      const envelope = await sealMemories(selected, password)
      saveFile('memory', envelope)
      close()
    } catch { setError('导出失败，请检查记忆内容或选择单个角色重试。') }
    finally { setExporting(false); onBusy(false) }
  }
  async function download(kind: 'roles' | 'presets' | 'all') {
    setExporting(true)
    try {
      const response = await fetch(CONFIG_PATH, { method: 'POST', headers: writeHeaders(), body: JSON.stringify({ action: 'export', kind }) })
      const config = await response.json()
      if (!response.ok) throw new Error(config.message ?? '导出失败。')
      saveFile(kind, config)
      setError('')
    } catch (e) { setError(e instanceof Error ? e.message : '导出失败。') }
    finally { setExporting(false) }
  }
  function saveFile(kind: string, config: unknown) {
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' })
    if (blob.size > CONFIG_MAX_BYTES) throw new Error('配置超过 10 MB，无法导出为可导入文件。')
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `QQBot-${kind}-${new Date().toISOString().slice(0, 10)}.json`
    document.body.append(link); link.click(); link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <div className="ql-main"><div className="ql-form">
    <section className="ql-data-section">
      <strong>导入配置</strong>
      <Button size="sm" variant="outline" onClick={onImport}>导入配置</Button>
    </section>
    <section className="ql-data-section">
      <strong>导出配置</strong>
      <p className="ql-note">角色配置包含角色画图资料。合并导出还包含全局画图提示词与可分享设置。密钥和本机连接信息保留在本机。</p>
      <div className="qq-settings-actions">
        <Button size="sm" variant="outline" disabled={exporting} onClick={() => void download('roles')}>导出角色配置</Button>
        <Button size="sm" variant="outline" disabled={exporting} onClick={() => void download('presets')}>导出预设</Button>
        <Button size="sm" variant="outline" disabled={exporting} onClick={() => void download('all')}>合并导出配置</Button>
      </div>
    </section>
    <section className="ql-data-section">
      <strong>迁移到抚物工具箱</strong>
      <p className="ql-note">角色卡与记忆分开保存。请先导出角色配置，再单独导出长期记忆。不会导出逐句聊天记录或连接设置。</p>
      <Button size="sm" variant="outline" disabled={exporting} onClick={() => void prepare()}>导出记忆</Button>
    </section>
    {memories.length > 0 && <ActionDialog title="导出记忆" confirmLabel="加密导出" busy={exporting} onCancel={close}
      onConfirm={() => void exportMemory()} confirmDisabled={password.trim().length < 8 || password !== repeat} error={error || undefined}>
      <div className="qv-role-choice">
        <select aria-label="导出范围" value={selection} onChange={e => setSelection(e.target.value)} disabled={exporting}>
          <option value="all">全部有记忆的角色（{memories.length}）</option>
          {memories.map((item, i) => <option key={i} value={i}>{i + 1}. {item.name}</option>)}
        </select>
        <label className="qc-password">迁移密码（至少 8 个字符）<input type="password" autoComplete="new-password" maxLength={256}
          value={password} onChange={e => setPassword(e.target.value)} disabled={exporting} /></label>
        <label className="qc-password">再次输入密码<input type="password" autoComplete="new-password" maxLength={256}
          value={repeat} onChange={e => setRepeat(e.target.value)} disabled={exporting} /></label>
        <small>{repeat && password !== repeat ? '两次输入的密码不同。' : '请记好密码。工具箱导入时需要它，忘记后须重新导出。'}</small>
      </div>
    </ActionDialog>}
    {error && !memories.length && <p role="alert" className="ql-warn">{error}</p>}
    {maintenance && <CleanupSettings maintenance={maintenance} onBusy={onBusy} />}
  </div></div>
}

function CleanupSettings({ maintenance, onBusy }: { maintenance: MaintenanceClient; onBusy(busy: boolean): void }) {
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState(maintenance.notice)
  const submitting = useRef(false)
  useEffect(() => () => { onBusy(false) }, [onBusy])
  const clear = async (kind: CleanupKind) => {
    if (submitting.current) return
    submitting.current = true; setBusy(true); onBusy(true); setError(undefined); setNotice('')
    try {
      await maintenance.clear(kind)
      setConfirm(false); setNotice(maintenance.notice)
    } catch (error) { setError(error instanceof Error ? error.message : '清理未完成，请重试。') }
    finally { submitting.current = false; setBusy(false); onBusy(false) }
  }
  return <>
    <section className="ql-data-section">
      <strong>缓存</strong>
      <p className="ql-note">清理已生成的语音和页面临时缓存，保留角色与设置。</p>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => { void clear('cache') }}>清理缓存</Button>
    </section>
    <section className="ql-data-section">
      <strong>全部数据</strong>
      <p className="ql-note">删除 QQ Bot 的全部资料并恢复初始配置，保留 DSH 聊天记录。</p>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => { setError(undefined); setConfirm(true) }}>清理全部数据</Button>
    </section>
    {busy && !confirm && <p className="ql-note" role="status">正在清理…</p>}
    {notice && <p className="ql-note" role="status">{notice}</p>}
    {error && !confirm && <p className="ql-warn" role="alert">{error}</p>}
    {confirm && <ActionDialog title="清理全部 QQ Bot 数据？" confirmLabel="清理全部数据" busy={busy} error={error}
      onCancel={() => { setConfirm(false); setError(undefined) }} onConfirm={() => { void clear('all') }}>
      角色、破限预设、记忆、头像与背景、语音连接及密钥、接话和联动设置都会删除，设备授权会撤回。清理后恢复初始配置，无法撤销。DSH 聊天记录保留。
    </ActionDialog>}
  </>
}
