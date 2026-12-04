import type { EngineInterface, UiPressArgument, UiPressResult, UiScrollInput, UiScrollResult } from 'claude-code'

import { age, clearStop, copyAttach, pressStop } from '../sessions'
import { hover } from '../sessions'

import { DESK_NOTE, agentChat, agentLogs, markdownRows, tablesAsLists } from './agents'
import { hideDraft } from './page-scroll'
import { loadDetail } from './refresh'
import { slashList } from './slash'
import { readDesk, setDesk } from './state'
import { COLOR, DESK_TAG, clip } from './ui'
import type { DeskContext } from './ui'
import type { ChatLine, LinkedAgent } from './types'

const CHAT_POLL_MS = 5_000
// shortcut: rows around the chat page (title, tabs, header, status, input box, hint, key line); only bounds the scroll.
const CHAT_CHROME = 14
const CHAT_MIN_ROWS = 6
// shortcut: columns the host's "⏎ send · \\⏎ new line" hint takes beside the field, measured in tmux on 2.1.337; re-measure if the hint changes.
const INPUT_HINT_COLS = 20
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
  const sent = await $.session.send({ to: { sessionId: agent.sessionId }, text: `${DESK_NOTE}${message}` })
  if (!sent.isDelivered) {
    $.ui.toast(`Not sent: ${sent.reason}`)
    return
  }
  const state = await readDesk($)
  await setDesk($, { reply: { id: agent.id, text: '' }, chatScroll: 0, chats: { ...state.chats, [agent.id]: [...(state.chats[agent.id] ?? []), { role: 'you', text: message, isQueued: true }] } })
}

export function chatPage($: EngineInterface, ctx: DeskContext, agent: LinkedAgent) {
  const { Box, Button, Input, Markdown, Progress, Text } = ctx.ui
  const reply = ctx.state.reply ?? { id: agent.id, text: '' }
  const lines = ctx.state.chats[agent.id]
  const bodyRows = (ctx.e.props as { scroll?: { bodyRows: number } }).scroll?.bodyRows ?? 0
  chatMost = Math.max(0, chatRows(lines ?? [], ctx.width) - Math.max(CHAT_MIN_ROWS, bodyRows - CHAT_CHROME))
  const offset = Math.min(ctx.state.chatScroll, chatMost)
  const name = agent.name.startsWith(DESK_TAG) ? agent.name.slice(DESK_TAG.length) : agent.name
  const waiting = agent.state === 'blocked'
  const isDraftHidden = reply.text.split('\n').some(line => [...line].length > ctx.width - 2 - INPUT_HINT_COLS)
  const status = waiting ? '◆ waiting on you' : agent.state === 'working' ? '● working' : `✓ ${agent.state}`

  return (
    <Box flexDirection="column" flexGrow={1} flexShrink={1} minHeight={0} overflow="hidden">
      <Box flexDirection="row" flexShrink={0}>
        <Text bold color={COLOR.text}>{clip(name, Math.max(10, ctx.width - status.length - 6))}</Text>
        <Box flexGrow={1} />
        <Text color={waiting ? COLOR.amber : COLOR.dim}>{`${status}  `}</Text>
        <Button key="chat-close" plain hover={hover('chat-close', 'error')} onPress={() => closeChat($)}>
          <Text color={COLOR.red}>✕</Text>
        </Button>
      </Box>
      <Box flexShrink={0}>
        <Text color={COLOR.border}>{'─'.repeat(ctx.width)}</Text>
      </Box>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} minHeight={0} overflow="hidden" justifyContent="flex-end">
        <Box flexDirection="column" flexShrink={0} position="relative" top={offset}>
          {lines === undefined && <Text color={COLOR.dim}>Loading…</Text>}
          {lines?.length === 0 && <Text color={COLOR.dim}>No messages yet.</Text>}
          {(lines ?? []).map(line => (
            <Box flexDirection="column" marginTop={1}>
              <Text bold color={line.role === 'you' ? COLOR.blue : COLOR.green}>
                {line.role === 'you' ? 'you' : 'agent'}
                {line.isQueued && <Text color={COLOR.dim}>{' · queued'}</Text>}
              </Text>
              <Markdown text={tablesAsLists(line.text)} />
            </Box>
          ))}
          {agent.state === 'working' && (
            <Box marginTop={1}>
              <Progress label="working…" color={COLOR.green} />
            </Box>
          )}
        </Box>
      </Box>
      <Box flexShrink={0}>
        <Text color={COLOR.dim}>{clip(offset > 0 ? `↓ ${offset} rows to the newest · the wheel scrolls` : 'the wheel scrolls up · ✕ or b closes', ctx.width)}</Text>
      </Box>
      {slashList(ctx, 'agent-reply', reply.text, text => setDesk($, { reply: { id: agent.id, text } }))}
      <Box borderStyle="round" borderColor={COLOR.blue} flexDirection="column" flexShrink={0}>
        {isDraftHidden && (
          <Box flexDirection="column" marginBottom={1}>
            <Text color={COLOR.text}>{reply.text}</Text>
          </Box>
        )}
        <Input
          key="agent-reply"
          rows={3}
          autoFocus
          placeholder="Message the agent"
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


const ARMS = /(^|:)(approve|merge|stop)$|^stop:|^pr-approve$|^todo-x:|^draft:.*:post:/
const ARMED = /^(approve|merge|todo-x|post):/
const KEEPS_CHAT = /(^|:)(reply|review)$|^chat:|^slash:agent-reply:|^pr-review$/

export async function disarm($: EngineInterface, e: UiPressArgument, next: (e: UiPressArgument) => Promise<UiPressResult>): Promise<UiPressResult> {
  const { confirm, reply, openDraft } = await readDesk($)
  if (reply !== null && !KEEPS_CHAT.test(e.element)) await closeChat($)
  if (openDraft !== null && !e.element.startsWith('draft:')) await hideDraft($)
  if (!ARMS.test(e.element)) {
    if (confirm !== null && ARMED.test(confirm)) await setDesk($, { confirm: null })
    await clearStop($)
  }

  return next(e)
}
