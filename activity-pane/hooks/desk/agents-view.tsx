import type { EngineInterface } from 'claude-code'

import { age, copyAttach, pressStop } from '../sessions'
import { hover } from '../sessions'

import { agentLogs } from './agents'
import { mentions } from './classify'
import { loadDetail } from './refresh'
import { setDesk } from './state'
import { clip } from './ui'
import type { DeskContext } from './ui'
import type { LinkedAgent } from './types'

const ICON = { blocked: { mark: '◆', color: 'warning' }, working: { mark: '●', color: 'success' } } as const

const folder = (path: string | undefined): string => (path ?? '').split('/').filter(Boolean).at(-1) ?? ''

export async function showLogs($: EngineInterface, ctx: DeskContext, agent: LinkedAgent): Promise<void> {
  await setDesk($, { logs: { ...ctx.state.logs, [agent.id]: await agentLogs($, agent.id) } })
}

export function primaryAgent(agents: LinkedAgent[]): LinkedAgent | undefined {
  return agents.find(one => one.state === 'blocked') ?? agents[0]
}

export function agentBox($: EngineInterface, ctx: DeskContext, agent: LinkedAgent) {
  const { Box, Button, Text } = ctx.ui
  const waiting = agent.state === 'blocked'
  const logs = ctx.state.logs[agent.id]

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text color={waiting ? 'warning' : 'success'} bold>
        {`${waiting ? '◆ Agent waiting on you' : `● Agent ${agent.state}`}  `}
        <Text dimColor>{`${agent.name} · ${age(agent.startedAt, ctx.now)}`}</Text>
      </Text>
      {agent.needs !== null && <Text>{agent.needs}</Text>}
      <Box flexDirection="row" gap={2}>
        <Button key="attach" plain hotkey="t" hover={hover('attach')} label="t attach" onPress={() => copyAttach($, agent.id, ctx.e.surface)} />
        <Button key="logs" plain hotkey="l" hover={hover('logs')} label="l last output" onPress={() => showLogs($, ctx, agent)} />
        <Button key="stop" plain hotkey="x" hover={hover('stop', 'error')} label={ctx.pendingStop === agent.id ? 'x stop?' : 'x stop'} onPress={() => pressStop($, agent)} />
      </Box>
      {logs !== undefined && (
        <Box flexDirection="column" marginTop={1}>
          {(logs || '(no output)').split('\n').map(line => (
            <Text dimColor>{line === '' ? ' ' : clip(line, ctx.width - 4)}</Text>
          ))}
        </Box>
      )}
    </Box>
  )
}

async function openLinked($: EngineInterface, agent: LinkedAgent, ctx: DeskContext): Promise<void> {
  if (agent.issue === null) {
    await copyAttach($, agent.id, ctx.e.surface)
    return
  }
  await setDesk($, { tab: 'issues', selected: `issue:${agent.issue}`, confirm: null })
  await loadDetail($, agent.issue)
}

function agentRow($: EngineInterface, ctx: DeskContext, agent: LinkedAgent) {
  const { Box, Button, Text } = ctx.ui
  const icon = agent.state in ICON ? ICON[agent.state as keyof typeof ICON] : { mark: '✓', color: 'success' }
  const tokens = agent.tokens === null ? '' : ` · ${Math.round(agent.tokens / 1000)}k tokens`

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" gap={2}>
        <Button key={`agent:${agent.id}`} plain hover={hover(`agent:${agent.id}`)} onPress={() => openLinked($, agent, ctx)}>
          <Text color={icon.color}>{`${icon.mark} `}</Text>
          <Text>{clip(agent.name, Math.max(10, ctx.width - 30))}</Text>
          <Text dimColor>{` ${age(agent.activeAt ?? agent.startedAt, ctx.now)}`}</Text>
        </Button>
        <Button key={`attach:${agent.id}`} plain hover={hover(`attach:${agent.id}`, 'claude')} label="⧉" onPress={() => copyAttach($, agent.id, ctx.e.surface)} />
        <Button key={`stop:${agent.id}`} plain hover={hover(`stop:${agent.id}`, 'error')} label={ctx.pendingStop === agent.id ? '✗ stop?' : '✗'} onPress={() => pressStop($, agent)} />
      </Box>
      <Text dimColor>{clip(`  ${folder(agent.cwd)}${agent.detail ? ` · ${agent.detail}` : ''}${tokens}`, ctx.width - 2)}</Text>
      {agent.needs !== null && <Text color="warning">{clip(`  "${agent.needs}"`, ctx.width - 2)}</Text>}
    </Box>
  )
}

export function agentsTab($: EngineInterface, ctx: DeskContext) {
  const { Box, Text } = ctx.ui
  const list = ctx.model.agents
  const hasPr = (agent: LinkedAgent) => agent.issue !== null && ctx.model.openPrs.some(pr => mentions(pr.headRefName, agent.issue!))
  const done = list.filter(one => one.state !== 'blocked' && one.state !== 'working')
  const groups = [
    { title: 'Waiting on you', rows: list.filter(one => one.state === 'blocked') },
    { title: 'Working', rows: list.filter(one => one.state === 'working') },
    { title: 'Done, PR to review', rows: done.filter(hasPr) },
    { title: 'Done', rows: done.filter(one => !hasPr(one)) },
    { title: 'Not linked to an issue', rows: ctx.unlinked },
  ]
  if (groups.every(one => one.rows.length === 0)) return <Text dimColor>No background agents.</Text>

  return (
    <Box flexDirection="column">
      {groups.map(group =>
        group.rows.length === 0 ? null : (
          <Box flexDirection="column" marginBottom={1}>
            <Text bold>{`${group.title} · ${group.rows.length}`}</Text>
            {group.rows.map(one => agentRow($, ctx, one))}
          </Box>
        ),
      )}
    </Box>
  )
}
