import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { key } from '../src/core/index.ts'
import { Commands, commandError } from '../src/infra/commands.ts'
import { feishuKind } from '../src/sources/feishu.ts'
import { feishu, startRuntime, type Host } from './fixtures/host.ts'

let h: Host
beforeEach(async () => { h = await startRuntime() })
afterEach(async () => { await h.stop() })
const fresh = (id: string, text: string, extra: Record<string, unknown> = {}) =>
  feishu(id, text, { create_time: String(Date.now()), ...extra })
const receipt = (id: string) => h.runtime.store.receipts.get(key('received', id))
function enable(extra: Record<string, unknown> = {}) {
  const settings = h.runtime.store.settings()
  const source = settings.sources.feishu!
  h.runtime.store.saveSettings({ ...settings, sources: { ...settings.sources,
    feishu: { ...source, config: { ...source.config, receiptReplies: true, ...extra } } } })
}

it('replies on receipt before an assessment or worker responds, without accepting work', async () => {
  enable()
  const trigger = fresh('received', '帮我查一下原因')
  h.runtime.receive(trigger)
  await h.runtime.sendReplies()
  expect(receipt(trigger.id)).toMatchObject({ status: 'sent', kind: 'received', reaction: 'OnIt', channel: trigger.channel })
  expect(receipt(trigger.id)?.text).toContain('先核对')
  expect(h.runtime.store.tickets.open()).toHaveLength(0)
  expect(h.runtime.store.triggers.disposition(trigger.id)?.acked).toBeUndefined()
})

it('acknowledges every follow-up while its worker is busy, keeping it on the same ticket', async () => {
  enable()
  const { ticket, sessionId } = await h.acceptedTicket(fresh('origin', '检查原因'))
  expect(h.agents.get(sessionId)?.status).toBe('running')
  for (const [id, text] of [['one', '已授权'], ['two', '跑完了吗']]) {
    const trigger = fresh(id!, text!, { root_id: 'om_origin', mentions: [] })
    h.runtime.receive(trigger)
    await h.runtime.sendReplies()
    expect(receipt(trigger.id)).toMatchObject({ status: 'sent', ticketId: ticket.id })
    expect(receipt(trigger.id)?.text).toContain('当前任务')
    expect(receipt(trigger.id)?.reaction).toBeUndefined()
    expect(h.runtime.store.triggers.disposition(trigger.id)?.fanout).toEqual([ticket.id])
  }
})

it('sends a receipt while processing is paused and says the request is saved', async () => {
  enable()
  await h.runtime.settings.pause(true, 'panel')
  const trigger = fresh('paused', '继续处理')
  h.runtime.receive(trigger)
  await h.runtime.sendReplies()
  expect(receipt(trigger.id)).toMatchObject({ status: 'sent' })
  expect(receipt(trigger.id)?.text).toContain('暂停')
  expect(receipt(trigger.id)?.reaction).toBeUndefined()
  expect(h.runtime.store.tickets.open()).toHaveLength(0)
})

it('keeps the existing specific acknowledgement after the transport receipt', async () => {
  enable()
  const { trigger } = await h.acceptedTicket(fresh('specific', '修一下回归'))
  expect(receipt(trigger.id)?.status).toBe('sent')
  expect(h.runtime.store.receipts.get(key('ack', trigger.id))?.text).toBe('收到，修复回归。')
})

it('deduplicates live events and history reads by the incoming message id', async () => {
  enable()
  const trigger = fresh('duplicate', '看看')
  h.runtime.receive(trigger)
  await h.runtime.sendReplies()
  const lark = vi.mocked(Commands.prototype.lark)
  lark.mockClear()
  expect(h.runtime.receive(trigger)).toBe('duplicate')
  await h.runtime.sendReplies()
  expect(lark.mock.calls).toHaveLength(0)
})

it('leaves disabled, old, unapproved, unaddressed and bot messages without transport replies', async () => {
  const disabled = fresh('disabled', '看看')
  h.runtime.receive(disabled)
  enable()
  const triggers = [
    fresh('old', '历史', { create_time: String(Date.now() - 301_000) }),
    fresh('stranger', '看看', { sender_id: 'ou_stranger' }),
    fresh('chat', '普通群消息', { mentions: [] }),
    fresh('bot', '通知', { sender_type: 'bot' }),
    fresh('outside', '看看', { chat_id: 'oc_outside' }),
  ]
  for (const trigger of triggers) h.runtime.receive(trigger)
  await h.runtime.sendReplies()
  for (const trigger of [disabled, ...triggers]) expect(receipt(trigger.id)).toBeUndefined()
})

it('keeps matching review requests and all their thread follow-ups silent', async () => {
  const settings = h.runtime.store.settings()
  h.runtime.store.saveSettings({ ...settings, policy: { ...settings.policy,
    rules: [...settings.policy.rules, { id: 'review', name: 'Review', enabled: true, instruction: 'Review silently' }] } })
  enable({ receiptSilence: [{ ruleId: 'review', pattern: 'merge_requests/\\d+' }] })
  const trigger = fresh('review', 'review https://code.byted.org/a/b/merge_requests/1')
  h.runtime.receive(trigger)
  await h.runtime.idle()
  expect(receipt(trigger.id)).toBeUndefined()
  const result = await h.route({ kind: 'accept', trigger_id: trigger.id, title: 'Review MR', worktree_name: 'review-mr',
    acknowledgement: 'accepted' })
  await h.runtime.idle()
  const ticketId = (result.ticket as { ticket_id: string }).ticket_id
  const ticket = h.runtime.store.tickets.get(ticketId)!
  // 使用真实工单的规则归属检查不带 MR 链接的催问。
  h.runtime.store.tickets.save({ ...ticket, mandate: { ...ticket.mandate,
    basis: { ...ticket.mandate.basis, rules: ['review'] } } })
  const followup = fresh('reminder', '怎么还不回复', { root_id: 'om_review', mentions: [] })
  h.runtime.receive(followup)
  await h.runtime.sendReplies()
  expect(receipt(followup.id)).toBeUndefined()
})

it('retries a failed reaction on the same original message', async () => {
  enable()
  const lark = vi.mocked(Commands.prototype.lark)
  const normal = lark.getMockImplementation()!
  let failed = false
  lark.mockImplementation(async function (this: Commands, args) {
    if (!failed && args[1] === 'reactions') { failed = true; throw commandError({ stderr: 'temporary network failure', code: 1 }) }
    return normal.call(this, args)
  })
  const trigger = fresh('retry', '收到没')
  h.runtime.receive(trigger)
  await h.runtime.sendReplies()
  expect(receipt(trigger.id)?.status).toBe('pending')
  expect(h.runtime.store.read.failingReplies()).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: key('received', trigger.id), attempts: 1 }),
  ]))
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 5000 })
  try { await h.runtime.pump(); await h.runtime.sendReplies() } finally { vi.useRealTimers() }
  expect(receipt(trigger.id)?.status).toBe('sent')
  const reactions = lark.mock.calls.filter(([args]) => args[1] === 'reactions')
  expect(reactions).toHaveLength(2)
  expect(reactions.map(([args]) => JSON.parse(args[args.indexOf('--params') + 1]!))).toEqual([
    { message_id: 'om_retry' }, { message_id: 'om_retry' },
  ])
})

it('sends a follow-up receipt while an earlier ordinary reply is still in flight', async () => {
  enable()
  const { ticket } = await h.acceptedTicket(fresh('slow-origin', '检查'))
  const lark = vi.mocked(Commands.prototype.lark)
  const normal = lark.getMockImplementation()!
  let finish!: () => void
  let began!: () => void
  const started = new Promise<void>(resolve => { began = resolve })
  const held = new Promise<void>(resolve => { finish = resolve })
  lark.mockImplementation(async function (this: Commands, args) {
    if (args.includes('slow result')) { began(); await held }
    return normal.call(this, args)
  })
  h.runtime.outbox.send({ id: 'slow', channel: fresh('slow-origin', '检查').channel!, text: 'slow result', kind: 'reply', ticketId: ticket.id })
  await started
  try {
    const trigger = fresh('during-send', '收到我的追问了吗', { root_id: 'om_slow-origin', mentions: [] })
    h.runtime.receive(trigger)
    await h.runtime.effects.idle('receipt')
    expect(receipt(trigger.id)?.status).toBe('sent')
    expect(h.runtime.store.receipts.get('slow')?.status).toBe('pending')
  } finally { finish(); await h.runtime.sendReplies() }
})

it('keeps a review follow-up silent before assessment has created its ticket', async () => {
  const settings = h.runtime.store.settings()
  h.runtime.store.saveSettings({ ...settings, policy: { ...settings.policy,
    rules: [...settings.policy.rules, { id: 'review', name: 'Review', enabled: true, instruction: 'Review silently' }] } })
  enable({ receiptSilence: [{ ruleId: 'review', pattern: 'merge_requests/\\d+' }] })
  h.runtime.receive(fresh('pending-review', 'review https://code.byted.org/a/b/merge_requests/1'))
  const trigger = fresh('pending-reminder', '继续', { root_id: 'om_pending-review', chat_type: 'p2p', mentions: [] })
  h.runtime.receive(trigger)
  await h.runtime.sendReplies()
  expect(receipt(trigger.id)).toBeUndefined()
})

it('rejects an invalid silence expression when validating source configuration', () => {
  expect(feishuKind.schema.safeParse({ receiptReplies: true, receiptSilence: [{ ruleId: 'review', pattern: '[' }] }).success).toBe(false)
})
