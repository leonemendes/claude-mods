import type { EngineInterface } from 'claude-code'

import { age, copyAttach, hover, pressStop } from '../sessions'

import { openLinked, toggleChat } from './agents-view'
import { card, cursorId, group, isFolded } from './card'
import type { Card, Entry, KeyDef, Tab } from './card'
import { act } from './agents'
import { mentions } from './classify'
import { slashList } from './slash'
import { setDesk, withBusy } from './state'
import { COLOR, clip, deskName, launchFor } from './ui'
import type { DeskContext, Seg } from './ui'
import type { LinkedAgent } from './types'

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
  const lines: Seg[][] = [
    [{ text: `${folder(agent.cwd)}${agent.detail ? ` · ${agent.detail}` : ''}${tokens}`, color: COLOR.dim }],
    ...(agent.needs === null ? [] : [[{ text: `"${agent.needs}"`, color: COLOR.amber }]]),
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
    hint: agent.issue === null ? '⏎ attach  w chat  x stop' : '⏎ open  t attach  w chat  x stop',
    trail,
    trailWidth: TRAIL,
  }
}

function startAgent($: EngineInterface, ctx: DeskContext, prompt: string) {
  const repo = ctx.project.repos[ctx.state.repo] ?? ctx.project.repos[0]
  if (repo === undefined || prompt.trim() === '') return
  return withBusy($, 'new-agent', async () => {
    try {
      await act($, ['claude', '--bg', '-n', deskName(`code · ${clip(prompt.trim().replace(/\s+/g, ' '), 40)}`), ...launchFor(ctx, 'act'), prompt.trim()], repo, repo.path)
      await setDesk($, { newAgent: null })
      $.ui.toast(`Started an agent in ${repo.slug}`)
    } catch (error) {
      $.ui.toast(`Could not start the agent: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
}

function newAgentBox($: EngineInterface, ctx: DeskContext) {
  const { Box, Button, Input, Text } = ctx.ui
  const repos = ctx.project.repos
  if (repos.length === 0) return null
  const repo = repos[ctx.state.repo] ?? repos[0]!
  const draft = ctx.state.newAgent
  const name = repo.slug.split('/')[1] ?? repo.slug

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box flexDirection="row" gap={2}>
        <Button key="new-agent" plain hover={hover('new-agent')} onPress={() => setDesk($, { newAgent: draft === null ? '' : null })}>
          <Text color={COLOR.blue} bold>{draft === null ? '+ New agent' : '× Cancel'}</Text>
        </Button>
        {draft !== null && repos.length > 1 && (
          <Button key="new-agent-repo" plain hover={hover('new-agent-repo')} onPress={() => setDesk($, { repo: (repos.indexOf(repo) + 1) % repos.length })}>
            <Text color={COLOR.dim}>{`in ${name} ▸`}</Text>
          </Button>
        )}
        {draft !== null && repos.length === 1 && <Text color={COLOR.dim}>{`in ${name}`}</Text>}
      </Box>
      {draft !== null && slashList(ctx, 'new-agent-prompt', draft, text => setDesk($, { newAgent: text }))}
      {draft !== null && (
        <Input key="new-agent-prompt" rows={3} autoFocus value={draft} placeholder={clip(`What should the agent do in ${name}?`, ctx.width)} submitLabel="start" onInput={value => setDesk($, { newAgent: value })} onSubmit={value => startAgent($, ctx, value)} />
      )}
    </Box>
  )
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
  const newKey: KeyDef = { id: 'new-agent-key', hotkey: 'a', label: 'new agent', onPress: () => setDesk($, { newAgent: ctx.state.newAgent === null ? '' : null }) }
  if (groups.length === 0) return { body: <Box flexDirection="column">{newAgentBox($, ctx)}<Text dimColor>No background agents.</Text></Box>, entries: [], extra: ctx.project.repos.length > 0 ? [newKey] : [] }
  const all = groups.filter(one => !isFolded(ctx, one.title)).flatMap(one => one.rows)
  const entries: Entry[] = all.map(agent => ({ id: `agent:${agent.id}`, open: () => openLinked($, agent, ctx) }))
  const current = cursorId(entries, ctx.state.cursor)
  const agent = all.find(one => `agent:${one.id}` === current)
  const extra: KeyDef[] =
    agent === undefined
      ? []
      : [
          { id: 'attach', hotkey: 't', label: 'attach', onPress: () => copyAttach($, agent.id, ctx.e.surface) },
          { id: 'reply', hotkey: 'w', label: 'chat', onPress: () => toggleChat($, ctx, agent) },
          { id: 'stop', hotkey: 'x', label: ctx.pendingStop === agent.id ? 'stop?' : 'stop', onPress: () => pressStop($, agent) },
        ]

  const body = (
    <Box flexDirection="column">
      {newAgentBox($, ctx)}
      {groups.map((one, i) => (
        <Box flexDirection="column">
          {group($, ctx, one.title, one.rows.length, one.color, i === 0)}
          {!isFolded(ctx, one.title) && one.rows.map(row => {
            const built = {
              ...agentCard($, ctx, row),
              actions: ctx.state.reply?.id === row.id ? [] : [{ id: 'reply', label: 'chat', onPress: () => toggleChat($, ctx, row) }],
            }

            return card(ctx, built, built.id === current, () => (built.id === current ? openLinked($, row, ctx) : setDesk($, { cursor: built.id })))
          })}
        </Box>
      ))}
    </Box>
  )

  return { body, entries, extra: [...(ctx.project.repos.length > 0 ? [newKey] : []), ...extra] }
}
