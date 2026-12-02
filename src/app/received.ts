/** 在消息入库后发送接收回执，不等待模型，也不改变任务的准入或归属。 */
import { followupOwners, key, threadKey, type ReceiveResult, type Trigger } from '../core/index.ts'
import { allowedSender } from '../policy.ts'
import type { FeishuConfig } from '../sources/feishu.ts'
import { feishuTriggerId } from '../sources/feishu-trigger.ts'
import type { SourceRegistry } from '../sources/registry.ts'
import type { Outbox } from './outbox.ts'
import type { Store } from './store.ts'

interface ReceivedHost {
  store: Pick<Store, 'settings' | 'threads' | 'tickets' | 'triggers'>
  sources: Pick<SourceRegistry, 'instance'>
  outbox: Pick<Outbox, 'send'>
}

/**
 * 为新收到的、名单内用户的私聊、@ 或任务追问排入一次回执；历史、机器人和静默规则不回复。
 * @param host 当前配置、任务记录和可靠发送队列。
 * @param trigger 已完成话题归一化并入库的原始消息。
 * @param result 接收结果；重复消息和被过滤的消息不生成回执。
 */
export function queueReceived(host: ReceivedHost, trigger: Trigger, result: ReceiveResult): void {
  if (result !== 'stored' || trigger.source !== 'feishu' || !trigger.human || !trigger.channel) return
  const config = host.sources.instance<FeishuConfig>('feishu')
  if (!config?.enabled || !config.config.receiptReplies) return
  const settings = host.store.settings()
  if (!allowedSender(settings, trigger.actor) || Date.now() - Date.parse(trigger.at) > config.config.receiptMaxAgeSeconds * 1000) return
  const owners = followupOwners(trigger, host.store)
  if (!trigger.addressed && !owners.length) return
  const tickets = trigger.threads.flatMap(ref => host.store.threads.get(threadKey(ref))?.subscriptions ?? [])
    .map(id => host.store.tickets.get(id)).filter(ticket => ticket !== undefined)
  const roots = trigger.threads.map(ref => host.store.triggers.get(feishuTriggerId(ref.id.slice(ref.id.lastIndexOf(':') + 1))))
  // 静默请求在评估前按明确匹配式识别；同话题催问继承工单已匹配的规则。
  const silent = config.config.receiptSilence.some(rule => settings.policy.rules.some(item => item.id === rule.ruleId && item.enabled)
    && ([trigger, ...roots].some(item => item && new RegExp(rule.pattern, 'iu').test(item.text))
      || tickets.some(ticket => ticket.mandate.basis.rules?.includes(rule.ruleId))))
  if (silent) return
  const ticket = owners.length === 1 ? host.store.tickets.get(owners[0]!) : undefined
  const text = settings.paused ? '收到。DSH 当前已暂停，这条消息已保存，恢复后会继续处理。'
    : ticket ? `收到你的补充或追问。已记入当前任务「${ticket.title.slice(0, 120)}」，接下来会结合这条消息继续处理。`
    : owners.length ? '收到你的补充或追问。已记入当前任务，接下来会结合这条消息继续处理。'
    : '收到。我会先核对这条消息的上下文，再给出处理计划或答复。'
  host.outbox.send({ id: key('received', trigger.id), channel: trigger.channel, text, kind: 'received',
    ...!settings.paused && !owners.length ? { reaction: 'OnIt' as const } : {},
    ...ticket ? { ticketId: ticket.id } : {} })
}
