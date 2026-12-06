import type { StopRecord, ToySnapshot } from './controller-types.ts'

export const REPLACED_DETAIL = '另一个页面接管了设备，本页已停止发送动作并断开连接。'
export const EXPIRED_DETAIL = '本页太久没有和后台保持联系，已停止发送动作。需要时请重新接入。'
export const REVOKE_DETAIL = '本页已停止发送并断开，但撤销授权没能保存到后台，其他页面可能仍有授权。'
export const RANGE_DETAIL = '行程限制和设备允许的范围没有重叠，这个动作没有执行。请调整行程限制。'
export const TAKEOVER_DETAIL = '已在此页接管并暂停。继续后只响应之后的新动作。'

export function reentryDetail(target: boolean, paused: boolean) {
  return (target ? '设备或控制轴变了，本页已停止发送动作。确认设备后请点「启用联动」。' : '设备连接断开了，本页已停止发送动作。重新连接后请点「启用联动」。') +
    (paused ? '重新接入后仍保持暂停，需要再点「继续设备」。' : '')
}

export function criticalStop(record: StopRecord | undefined) {
  return record?.state === 'failed' || record?.state === 'timeout' || record?.state === 'lost'
}

export function stopStatus(record: StopRecord): [string, string] {
  switch (record.state) {
    case 'local': return ['已停止发送', '本页不再发送新动作，刚发出的那一段可能还会走完。']
    case 'pending': return ['等待确认', '已发出停止指令，正在等设备服务回复。']
    case 'accepted': return ['服务已接受', '设备服务已接受停止指令，设备是否已完全静止无法确认。']
    case 'failed': return ['停止失败', `停止指令被拒绝：${record.detail}。无法确认设备已停下，请检查设备端并手动停止。`]
    case 'timeout': return ['未收到确认', `${record.detail} 秒内没有收到停止回复。无法确认设备已停下，请检查设备端并手动停止。`]
    case 'lost': return ['结果未知', '停止时连接断开了，无法确认设备是否停下，请检查设备端并手动停止。']
  }
}

/** 只解释本页状态；读取不能发包、续期或改变动作。 */
export function linkageStatus(toy: ToySnapshot, session: string, request?: 'pending' | 'conflict' | 'changed'): { label: string; detail: string } {
  const mine = toy.owner === session
  const notice = toy.noticeSession === undefined || toy.noticeSession === session ? toy.notice : ''
  const failure = toy.loadError || toy.transport.error
  const result = (label: string, detail = '') => ({ label, detail: failure || detail })
  if (toy.revokeFailed) return { label: '撤销未保存', detail: REVOKE_DETAIL }
  if (toy.replacedSession === session) return { label: '已被其他页面接管', detail: REPLACED_DETAIL }
  if (toy.transition?.session === session) {
    if (toy.transition.kind === 'expired') return { label: '联动已失效', detail: EXPIRED_DETAIL }
    return { label: '需要重新接入', detail: reentryDetail(toy.transition.kind === 'target', toy.pausedSession === session) }
  }
  if (request === 'pending') return { label: '正在确认', detail: '等后台确认，确认前不会发出动作。' }
  if (request === 'changed') return { label: '控制方已变化', detail: '控制这台设备的页面刚刚换了，请确认后再决定是否接管。' }
  if (request === 'conflict') return { label: '另一个页面正在控制', detail: '接管后那边会立即停止，这里先保持暂停，点「继续设备」才会动。' }
  if (mine && toy.takeoverPaused && toy.transport.phase !== 'ready') return { label: '已接管，未连接', detail: '已在此页接管。连上设备后仍保持暂停，点「继续设备」才会动。' }
  if (mine && toy.paused) return { label: '已暂停', detail: toy.takeoverPaused ? TAKEOVER_DETAIL : notice }
  if (toy.rangeUnavailable) return { label: '动作异常，已停止发送', detail: RANGE_DETAIL }
  if (mine && !toy.moving) {
    switch (toy.activity) {
      case 'burst-ended': return { label: '高潮已结束', detail: notice }
      case 'aftercare-ended': return { label: '温存已结束', detail: notice }
      case 'burst-cancelled': return { label: '已取消高潮，不再发送动作', detail: notice }
      case 'aftercare-cancelled': return { label: '已结束温存，不再发送动作', detail: notice }
      case 'model-stop': return { label: 'AI 要求停止，已停止发送', detail: notice || '本段要求停止，等待新的动作。' }
      case 'timeout': return { label: '保护停止', detail: notice }
      case 'error': return { label: '动作异常，已停止发送', detail: notice }
    }
  }
  if (!toy.enabled) return result('联动不可用', toy.conflict || notice || '联动已关闭')
  if (!toy.settings?.authorized) return result('尚未授权', '请先前往设置完成授权。')
  if (toy.transport.phase === 'connecting') return result('正在连接', toy.transport.message)
  if (toy.transport.phase === 'disconnected') return result('未连接', notice || '请连接设备服务。')
  if (toy.transport.phase === 'waiting') return result('等待位移设备', toy.transport.message)
  if (!mine) return result(toy.owner === undefined ? '未接入对话' : '其他会话正在联动', notice || '连接完成后，还需接入当前对话。')
  if (!toy.qqbot || !toy.segments) return result('联动服务暂不可用', !toy.qqbot ? '联动服务暂不可用' : '分段显示暂不可用')
  if (toy.moving) return result('运行中', notice)
  switch (toy.activity) {
    case 'no-motion': return result('未收到动作', '本段没有动作，也没有可沿用的动作。可以明确要求角色开始；自主性在角色设置中调整。')
    case 'invalid': return result('动作无效', notice)
    default: return result('等待动作', notice)
  }
}
