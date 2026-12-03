import type { EngineInterface } from 'claude-code'

import { age, copyAttach, pressStop } from '../sessions'
import { hover } from '../sessions'

import { agentLogs } from './agents'
import { loadDetail } from './refresh'
import { setDesk } from './state'
import { clip } from './ui'
import type { DeskContext } from './ui'
import type { LinkedAgent } from './types'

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
        <Button key="attach" plain hotkey="t" hover={hover('attach')} label="attach" onPress={() => copyAttach($, agent.id, ctx.e.surface)} />
        <Button key="logs" plain hotkey="l" hover={hover('logs')} label="last output" onPress={() => showLogs($, ctx, agent)} />
        <Button key="stop" plain hotkey="x" hover={hover('stop', 'error')} label={ctx.pendingStop === agent.id ? 'stop?' : 'stop'} onPress={() => pressStop($, agent)} />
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

export async function openLinked($: EngineInterface, agent: LinkedAgent, ctx: DeskContext): Promise<void> {
  if (agent.issue === null) {
    await copyAttach($, agent.id, ctx.e.surface)
    return
  }
  await setDesk($, { tab: 'issues', selected: `issue:${agent.issue}`, confirm: null })
  await loadDetail($, agent.issue)
}

