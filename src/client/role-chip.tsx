/**
 * qqbot 会话的角色菜单：开聊前和对话空闲时可切换，下一轮生效。
 */

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { IconChevronDownOutlineRegular, IconUserOutlineRegular, Menu, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-agent/types'
import { PRESET_ID } from '../view-types.ts'
import type { OpenEditor } from './library-editor.tsx'
import type { UiState } from './ui-state.ts'
import { ActionDialog } from './action-dialog.tsx'

/** 样式都在这个根 class 下（CLAUDE.md 隔离原则第 3 条）。 */
export const ROLE_CHIP_CLASS = 'dsh-qqbot-role'

export const ROLE_CHIP_CSS = `
/* 宿主 heroOptions 用 auto 外边距靠右；只在 qqbot 的角色菜单出现时让它紧跟 Agent 预设，并允许收缩。 */
[data-qqbot] div:has(> [data-slot="conversation.hero.options"] .${ROLE_CHIP_CLASS}[data-place="hero"]) { margin-left: 0; flex: 0 1 auto; }
.${ROLE_CHIP_CLASS} { display: inline-flex; min-width: 0; max-width: 100%; }
.${ROLE_CHIP_CLASS} .qr-trigger { appearance: none; display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 200px; min-height: 28px; padding: 0 8px;
  border: 0; border-radius: var(--dsw-radius-sm, 8px); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 20px; font-weight: 500; white-space: nowrap; cursor: pointer; }
.${ROLE_CHIP_CLASS}[data-place="input"] .qr-trigger { min-height: 30px; color: var(--dsw-alias-label-secondary); font-weight: 400; }
@container (max-width: 380px) {
  .${ROLE_CHIP_CLASS}[data-place="input"] .qr-trigger { max-width: 100px; }
}
@container (max-width: 340px) {
  .${ROLE_CHIP_CLASS}[data-place="input"] .qr-trigger {
    min-width: 44px; max-width: 56px; min-height: 44px; padding-inline: 4px; justify-content: center;
  }
  .${ROLE_CHIP_CLASS}[data-place="input"] .qr-trigger > svg { display: none; }
}
.${ROLE_CHIP_CLASS} .qr-trigger[aria-expanded="true"] { background: var(--dsw-alias-interactive-bg-hover); }
@media (hover: hover) { .${ROLE_CHIP_CLASS} .qr-trigger:not(:disabled):hover { background: var(--dsw-alias-interactive-bg-hover); } }
.${ROLE_CHIP_CLASS} .qr-trigger:disabled { cursor: default; color: var(--dsw-alias-label-quaternary); }
.${ROLE_CHIP_CLASS} .qr-trigger > svg { flex: none; }
.${ROLE_CHIP_CLASS} .qr-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.${ROLE_CHIP_CLASS}-item { display: flex; flex-direction: column; min-width: 0; max-width: 280px; }
.${ROLE_CHIP_CLASS}-notice {
  position: fixed; z-index: 1600; right: 16px; top: max(52px, env(safe-area-inset-top));
  width: min(336px, calc(100vw - 32px)); box-sizing: border-box; padding: 14px 16px;
  background: var(--dsw-alias-bg-layer-3, Canvas); color: var(--dsw-alias-label-primary, CanvasText);
  border: 1px solid var(--dsw-alias-border-l4, #8885); border-radius: 14px; box-shadow: 0 6px 28px #0002;
  font-size: 14px; line-height: 1.55; white-space: normal; pointer-events: none;
}
body:has(.dsh-qqbot-library .ql-close) .${ROLE_CHIP_CLASS}-notice {
  top: max(12px, env(safe-area-inset-top)); right: 50%; transform: translateX(50%);
  width: min(360px, calc(100vw - 112px));
}
.${ROLE_CHIP_CLASS}-notice strong { display: block; padding-right: 56px; margin-bottom: 4px; }
.${ROLE_CHIP_CLASS}-notice button {
  position: absolute; top: 5px; right: 6px; padding: 8px; cursor: pointer; color: inherit; pointer-events: auto;
  background: transparent; border: none; border-radius: 7px; font: inherit; font-size: 13px;
}
.${ROLE_CHIP_CLASS}-notice button:hover { background: var(--dsw-alias-interactive-bg-hover); }
`

const NONE_ID = '\u0000none'
const MANAGE_ID = '\u0000manage'

export interface RoleChipInjected {
  readonly ui: UiState
  readonly openEditor: OpenEditor
  readonly currentSession: { subscribe(listener: () => void): () => void; getSnapshot(): string | undefined }
}

type HeroProps = PropsRuntime<'conversation.hero.options'> & InjectFace<RoleChipInjected>
type InputProps = PropsRuntime<'conversation.input.left'> & InjectFace<RoleChipInjected>

/** 新会话页：只在空白的 qqbot 会话里出现。 */
export function HeroRoleChip(props: HeroProps) {
  const state = useSessionState(props)
  if (state !== 'blank') return null
  return <SessionRoleChip key={props.sessionId} {...props} place="hero" />
}

/** 输入栏：qqbot 会话发过消息以后出现。 */
export function InputRoleChip(props: InputProps) {
  const state = useSessionState(props)
  if (state !== 'started') return null
  return <SessionRoleChip key={props.sessionId} {...props} place="input" />
}

function SessionRoleChip(props: (HeroProps | InputProps) & { place: 'hero' | 'input' }) {
  const blocked = props.useSession(value => value.running || value.removed || value.openState !== 'open' || value.pendingSubmissions.length > 0)
  const inbox = props.useProjection('inbox')
  const queued = (inbox?.['next-turn'].length ?? 0) > 0 || (inbox?.['next-step'].length ?? 0) > 0
  const roleCommand = props.useInput(value => value.claim?.name === 'role' || /^\/role(?:\s|$)/.test(value.draft))
  const wasRoleCommand = useRef(false)
  useEffect(() => {
    if (wasRoleCommand.current && !roleCommand) props.ui.refreshRole(props.sessionId)
    wasRoleCommand.current = roleCommand
  }, [props.ui, props.sessionId, roleCommand])
  useEffect(() => {
    if (blocked || queued) props.ui.dismissNotice(props.sessionId)
  }, [props.ui, props.sessionId, blocked, queued])
  return <RoleChip sessionId={props.sessionId} ui={props.ui} openEditor={props.openEditor} currentSession={props.currentSession}
    place={props.place} blocked={blocked || queued} />
}

/** 不是 qqbot 会话时为 undefined。 */
function useSessionState({ sessionId, useSessions }: HeroProps | InputProps): 'blank' | 'started' | undefined {
  return useSessions((state) => {
    const summary = state.byId[sessionId]
    const preset = summary?.projectionValues?.agentPreset
    if (summary === undefined || preset !== PRESET_ID) return undefined
    return summary.blank ? 'blank' : 'started'
  })
}

function RoleChip({ sessionId, ui, openEditor, currentSession, place, blocked }: { readonly sessionId: string; place: 'hero' | 'input'; blocked: boolean } & RoleChipInjected) {
  useSyncExternalStore(ui.subscribe, ui.getVersion)
  const active = useSyncExternalStore(currentSession.subscribe, currentSession.getSnapshot)
  const view = ui.session(sessionId)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | undefined>()

  // 角色可能在编辑器或另一个窗口里改过：每次打开菜单重读一次。
  useEffect(() => { if (open) ui.refreshRole(sessionId) }, [open, sessionId, ui])
  useEffect(() => { if (blocked) setOpen(false) }, [blocked])

  const current = view?.role ?? null
  const notice = place === 'input' && !blocked && active === sessionId ? ui.contextNotice(sessionId) : undefined
  const label = view === undefined ? '角色' : current === null ? '不用角色' : current.name
  const items: MenuEntry[] = [
    { id: NONE_ID, label: <span className={`${ROLE_CHIP_CLASS}-item`}><span>不用角色</span></span> },
    ...(view?.roster ?? []).map(role => ({
      id: role.id,
      label: <span className={`${ROLE_CHIP_CLASS}-item`}>
        <span>{role.name}</span>
      </span>,
    })),
    { type: 'separator', id: 'qr-separator' },
    { id: MANAGE_ID, label: '管理角色…' },
  ]

  const pick = (id: string) => {
    if (busy) return
    setOpen(false)
    if (blocked) return
    if (id === MANAGE_ID) {
      openEditor({ tab: 'roles', ...current === null ? {} : { id: current.id } })
      return
    }
    const role = id === NONE_ID ? null : id
    if (role === (current?.id ?? null)) return
    setBusy(true)
    setError(undefined)
    ui.setRole(sessionId, role).then(
      () => { setBusy(false) },
      (reason: unknown) => { setBusy(false); setError(reason instanceof Error ? reason.message : String(reason)) },
    )
  }

  return <span className={ROLE_CHIP_CLASS} data-place={place}>
    {notice && createPortal(<aside className={`${ROLE_CHIP_CLASS}-notice`} role="status" aria-live="polite">
      <strong>{notice.kind === 'persona' ? '已切换到较长的人设' : '角色记忆已大幅更新'}</strong>
      继续这段对话可能会增加提示词用量。建议新建对话，也可以留在这里继续聊。
      <button type="button" onClick={() => ui.dismissNotice(sessionId)}>知道了</button>
    </aside>, document.body)}
    <Menu open={open && !blocked} onClose={() => { setOpen(false) }} items={items} selectedId={current?.id ?? NONE_ID}
      onSelect={pick} align="start" side="bottom" portal
      anchor={<button type="button" className="qr-trigger" aria-haspopup="menu" aria-expanded={open} title="这个会话用的角色"
        disabled={busy || blocked} onClick={() => { setOpen(value => !value) }}>
        <IconUserOutlineRegular size={16} />
        <span className="qr-label">{label}</span>
        <IconChevronDownOutlineRegular size={14} />
      </button>} />
    {error !== undefined && <ActionDialog title="角色没有切换" cancelLabel="知道了" onCancel={() => { setError(undefined) }}>
      {error}
    </ActionDialog>}
  </span>
}
