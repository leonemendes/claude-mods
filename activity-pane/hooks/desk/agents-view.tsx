import type { EngineInterface, UiPressArgument, UiPressResult, UiScrollInput, UiScrollResult } from 'claude-code'

import { age, clearStop, copyAttach, pressStop } from '../sessions'
import { hover } from '../sessions'

import { agentChat, agentLogs, markdownRows, tablesAsLists } from './agents'
import { loadDetail } from './refresh'
import { slashList } from './slash'
import { readDesk, setDesk } from './state'
import type { DeskContext } from './ui'
import type { ChatLine, LinkedAgent } from './types'

const CHAT_POLL_MS = 5_000
// shortcut: rows the desk draws around the chat (title, tabs, card, input, key line), measured by eye; re-measure if the card grows.
const CHAT_CHROME = 20
const CHAT_MIN_ROWS = 6
const CARD_INSET = 4
let chatMost = 0

const chatRows = (lines: ChatLine[], width: number): number => lines.reduce((sum, line) => sum + 2 + markdownRows(tablesAsLists(line.text), width), 0)

export async function chatScroll($: EngineInterface, e: UiScrollInput, next: (e: UiScrollInput) => Promise<UiScrollResult>): Promise<UiScrollResult> {
  const state = await readDesk($)
  if (state.reply === null || e.origin.kind !== 'person') return next(e)
  await setDesk($, { chatScroll: Math.max(0, Math.min(chatMost, state.chatScroll - e.by)) })
  return {}
}

export async function showLogs($: EngineInterface, ctx: DeskContext, agent: LinkedAgent): Promise<void> {
  await setDesk($, { logs: { ...ctx.state.logs, [agent.id]: await agentLogs($, agent.id) } })
}

async function loadChat($: EngineInterface, agent: LinkedAgent): Promise<void> {
  const lines = await agentChat($, agent.sessionId)
  const state = await readDesk($)
  const queued = (state.chats[agent.id] ?? []).filter(line => line.isQueued && !lines.some(one => one.role === 'you' && one.text.includes(line.text)))
  await setDesk($, { chats: { ...state.chats, [agent.id]: [...lines, ...queued] } })
}

const drafts = new Map<string, string>()

export async function toggleChat($: EngineInterface, ctx: DeskContext, agent: LinkedAgent): Promise<void> {
  if (ctx.state.reply?.id === agent.id) {
    await closeChat($)
    return
  }
  await setDesk($, { reply: { id: agent.id, text: drafts.get(agent.id) ?? '' }, chatScroll: 0 })
  drafts.delete(agent.id)
  await loadChat($, agent)
  const timer = $.clock.every(CHAT_POLL_MS, async () => {
    if ((await readDesk($)).reply?.id !== agent.id) return timer?.cancel()
    await loadChat($, agent)
  })
}

export async function closeChat($: EngineInterface): Promise<void> {
  const { reply } = await readDesk($)
  if (reply !== null && reply.text.trim() !== '') drafts.set(reply.id, reply.text)
  await setDesk($, { reply: null, chatScroll: 0 })
}

async function sendChat($: EngineInterface, agent: LinkedAgent, text: string): Promise<void> {
  const message = text.trim()
  if (message === '') {
    $.ui.toast('Write something first')
    return
  }
  const sent = await $.session.send({ to: { sessionId: agent.sessionId }, text: message })
  if (!sent.isDelivered) {
    $.ui.toast(`Not sent: ${sent.reason}`)
    return
  }
  const state = await readDesk($)
  await setDesk($, { reply: { id: agent.id, text: '' }, chatScroll: 0, chats: { ...state.chats, [agent.id]: [...(state.chats[agent.id] ?? []), { role: 'you', text: message, isQueued: true }] } })
}

export function chatBox($: EngineInterface, ctx: DeskContext, agent: LinkedAgent) {
  const { Box, Button, Input, Markdown, Text } = ctx.ui
  const reply = ctx.state.reply
  if (!reply || reply.id !== agent.id) return undefined
  const lines = ctx.state.chats[agent.id]
  const bodyRows = (ctx.e.props as { scroll?: { bodyRows: number } }).scroll?.bodyRows ?? 0
  const height = Math.max(CHAT_MIN_ROWS, bodyRows - CHAT_CHROME)
  chatMost = Math.max(0, chatRows(lines ?? [], ctx.width - CARD_INSET) - height)
  const offset = Math.min(ctx.state.chatScroll, chatMost)

  return (
    <Box flexDirection="column" marginTop={1}>
      <Box flexDirection="row">
        <Text dimColor>{`Chat with ${agent.name} · the wheel scrolls the chat`}</Text>
        <Box flexGrow={1} />
        <Button key="chat-close" plain hover={hover('chat-close')} onPress={() => closeChat($)}>
          <Text color="error">✕ close</Text>
        </Button>
      </Box>
      <Box height={height} overflow="hidden" flexDirection="column" justifyContent="flex-end">
        <Box flexDirection="column" flexShrink={0} position="relative" top={offset}>
          {lines === undefined && <Text dimColor>Loading…</Text>}
          {lines?.length === 0 && <Text dimColor>No messages yet.</Text>}
          {(lines ?? []).map(line => (
            <Box flexDirection="column" marginTop={1}>
              <Text color={line.role === 'you' ? 'suggestion' : 'success'} bold>
                {line.role === 'you' ? 'you' : 'agent'}
                {line.isQueued && <Text dimColor>{' · queued'}</Text>}
              </Text>
              <Markdown text={tablesAsLists(line.text)} />
            </Box>
          ))}
        </Box>
      </Box>
      {offset > 0 && <Text dimColor>{`↓ ${offset} rows to the newest`}</Text>}
      <Box marginTop={1} flexDirection="column">
        {slashList(ctx, 'agent-reply', reply.text, text => setDesk($, { reply: { id: agent.id, text } }))}
        <Input
          key="agent-reply"
          rows={3}
          autoFocus
          placeholder={`Message ${agent.name}`}
          value={reply.text}
          submitLabel="send"
          onInput={value => setDesk($, { reply: { id: agent.id, text: value } })}
          onSubmit={value => sendChat($, agent, value)}
        />
      </Box>
    </Box>
  )
}

export function primaryAgent(agents: LinkedAgent[]): LinkedAgent | undefined {
  return agents.find(one => one.state === 'blocked') ?? agents[0]
}

export function agentBox($: EngineInterface, ctx: DeskContext, agent: LinkedAgent) {
  const { Box, Button, Text } = ctx.ui
  const waiting = agent.state === 'blocked'

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text color={waiting ? 'warning' : 'success'} bold>
        {`${waiting ? '◆ Agent waiting on you' : `● Agent ${agent.state}`}  `}
        <Text dimColor>{`${agent.name} · ${age(agent.startedAt, ctx.now)}`}</Text>
      </Text>
      {agent.needs !== null && <Text>{agent.needs}</Text>}
      <Box flexDirection="row" gap={2}>
        <Button key="attach" plain hotkey="t" hover={hover('attach')} label="attach" onPress={() => copyAttach($, agent.id, ctx.e.surface)} />
        {ctx.state.reply?.id !== agent.id && <Button key="reply" plain hotkey="w" hover={hover('reply')} label="chat" onPress={() => toggleChat($, ctx, agent)} />}
        <Button key="stop" plain hotkey="x" hover={hover('stop', 'error')} label={ctx.pendingStop === agent.id ? 'stop?' : 'stop'} onPress={() => pressStop($, agent)} />
      </Box>
      {chatBox($, ctx, agent)}
    </Box>
  )
}

export async function openLinked($: EngineInterface, agent: LinkedAgent, ctx: DeskContext): Promise<void> {
  if (agent.issue === null) {
    await copyAttach($, agent.id, ctx.e.surface)
    return
  }
  await setDesk($, { tab: 'issues', selected: `issue:${agent.issue}`, confirm: null })
  await loadDetail($, agent.issue)
}


const ARMS = /(^|:)(approve|merge|stop)$|^stop:|^pr-approve$|^todo-x:/
const ARMED = /^(approve|merge|todo-x):/
const KEEPS_CHAT = /(^|:)(reply|review)$|^chat:|^slash:agent-reply:|^pr-review$/

export async function disarm($: EngineInterface, e: UiPressArgument, next: (e: UiPressArgument) => Promise<UiPressResult>): Promise<UiPressResult> {
  const { confirm, reply } = await readDesk($)
  if (reply !== null && !KEEPS_CHAT.test(e.element)) await closeChat($)
  if (!ARMS.test(e.element)) {
    if (confirm !== null && ARMED.test(confirm)) await setDesk($, { confirm: null })
    await clearStop($)
  }

  return next(e)
}
