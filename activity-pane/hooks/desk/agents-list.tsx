import type { EngineInterface } from 'claude-code'

import { age, copyAttach, hover, pressStop } from '../sessions'

import { openLinked, replyBox, showLogs, toggleReply } from './agents-view'
import { card, cursorId, group } from './card'
import type { Card, Entry, KeyDef, Tab } from './card'
import { mentions } from './classify'
import { setDesk } from './state'
import { COLOR } from './ui'
import type { DeskContext, Seg } from './ui'
import type { LinkedAgent } from './types'

const LOG_LINES = 14
const TRAIL = 8

const folder = (path: string | undefined): string => (path ?? '').split('/').filter(Boolean).at(-1) ?? ''

function mark(agent: LinkedAgent): Seg {
  if (agent.state === 'blocked') return { text: '◆ ', color: COLOR.amber }

  return agent.state === 'working' ? { text: '● ', color: COLOR.green } : { text: '✓ ', color: COLOR.green }
}

function agentCard($: EngineInterface, ctx: DeskContext, agent: LinkedAgent): Card {
  const { Box, Button, Text } = ctx.ui
  const tokens = agent.tokens === null ? '' : ` · ${Math.round(agent.tokens / 1000)}k tokens`
  const since = age(agent.activeAt ?? agent.startedAt, ctx.now)
  const logs = ctx.state.logs[agent.id]
  const lines: Seg[][] = [
    [{ text: `${folder(agent.cwd)}${agent.detail ? ` · ${agent.detail}` : ''}${tokens}`, color: COLOR.dim }],
    ...(agent.needs === null ? [] : [[{ text: `"${agent.needs}"`, color: COLOR.amber }]]),
    ...(logs === undefined ? [] : (logs || '(no output)').split('\n').slice(0, LOG_LINES).map(line => [{ text: line, color: COLOR.dim }])),
  ]
  const trail = (
    <Box flexDirection="row" gap={1}>
      <Button key={`attach:${agent.id}`} plain hover={hover(`attach:${agent.id}`, 'claude')} label="⧉" onPress={() => copyAttach($, agent.id, ctx.e.surface)} />
      <Button key={`stop:${agent.id}`} plain hover={hover(`stop:${agent.id}`, 'error')} label={ctx.pendingStop === agent.id ? '✗ stop?' : '✗'} onPress={() => pressStop($, agent)} />
    </Box>
  )

  return {
    id: `agent:${agent.id}`,
    lead: [mark(agent)],
    title: agent.name,
    meta: [agent.state === 'blocked' ? { text: `${since} waiting`, color: COLOR.amber } : { text: since, color: COLOR.dim }],
    lines,
    hint: agent.issue === null ? '⏎ attach  l output  x stop' : '⏎ open  t attach  l output  x stop',
    trail,
    trailWidth: TRAIL,
  }
}

export function agentsTab($: EngineInterface, ctx: DeskContext): Tab {
  const { Box, Text } = ctx.ui
  const list = ctx.model.agents
  const hasPr = (agent: LinkedAgent) => agent.issue !== null && ctx.model.openPrs.some(pr => mentions(pr.headRefName, agent.issue!))
  const done = list.filter(one => one.state !== 'blocked' && one.state !== 'working')
  const groups = [
    { title: 'Waiting on you', color: COLOR.amber, rows: list.filter(one => one.state === 'blocked') },
    { title: 'Working', color: COLOR.green, rows: list.filter(one => one.state === 'working') },
    { title: 'Done, PR to review', color: COLOR.text, rows: done.filter(hasPr) },
    { title: 'Done', color: COLOR.dim, rows: done.filter(one => !hasPr(one)) },
    { title: 'Not linked to an issue', color: COLOR.dim, rows: ctx.unlinked },
  ].filter(one => one.rows.length > 0)
  if (groups.length === 0) return { body: <Text dimColor>No background agents.</Text>, entries: [] }
  const all = groups.flatMap(one => one.rows)
  const entries: Entry[] = all.map(agent => ({ id: `agent:${agent.id}`, open: () => openLinked($, agent, ctx) }))
  const current = cursorId(entries, ctx.state.cursor)
  const agent = all.find(one => `agent:${one.id}` === current)
  const extra: KeyDef[] =
    agent === undefined
      ? []
      : [
          { id: 'attach', hotkey: 't', label: 'attach', onPress: () => copyAttach($, agent.id, ctx.e.surface) },
          { id: 'logs', hotkey: 'l', label: 'chat peek', onPress: () => showLogs($, ctx, agent) },
          { id: 'stop', hotkey: 'x', label: ctx.pendingStop === agent.id ? 'stop?' : 'stop', onPress: () => pressStop($, agent) },
        ]

  const body = (
    <Box flexDirection="column">
      {groups.map((one, i) => (
        <Box flexDirection="column">
          {group(ctx, one.title, one.rows.length, one.color, i === 0)}
          {one.rows.map(row => {
            const built = {
              ...agentCard($, ctx, row),
              actions: [
                { id: 'attach', label: 'attach', color: COLOR.amber, onPress: () => copyAttach($, row.id, ctx.e.surface) },
                { id: 'logs', label: 'chat peek', onPress: () => showLogs($, ctx, row) },
                { id: 'reply', label: 'write to agent', onPress: () => toggleReply($, ctx, row) },
                { id: 'stop', label: ctx.pendingStop === row.id ? 'stop? click again' : 'stop', color: COLOR.red, onPress: () => pressStop($, row) },
              ],
              below: replyBox($, ctx, row),
            }

            return card(ctx, built, built.id === current, () => (built.id === current ? openLinked($, row, ctx) : setDesk($, { cursor: built.id })))
          })}
        </Box>
      ))}
    </Box>
  )

  return { body, entries, extra }
}
