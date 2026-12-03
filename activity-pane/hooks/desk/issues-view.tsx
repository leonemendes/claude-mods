import type { EngineInterface } from 'claude-code'

import { openUrl } from '../prs'
import { hover } from '../sessions'

import { actView } from './act-view'
import { agentBox, primaryAgent } from './agents-view'
import { loadDetail } from './refresh'
import { setDesk } from './state'
import type { DeskContext } from './ui'
import type { Row } from './model'


export function who(ctx: DeskContext, assignee: string | null): string {
  const email = ctx.data.me.email

  return assignee === null || (email !== null && assignee === email) ? '' : assignee.split('@')[0]!.split(' ')[0]!
}

export async function openIssue($: EngineInterface, key: string): Promise<void> {
  await setDesk($, { selected: `issue:${key}`, confirm: null })
  await loadDetail($, key)
}

export function detail($: EngineInterface, ctx: DeskContext, row: Row) {
  const { Box, Button, Text } = ctx.ui
  const { issue } = row
  const info = ctx.data.details[issue.key]
  const other = who(ctx, issue.assignee)
  const agent = primaryAgent(row.agents)
  if (ctx.state.confirm === `act:${issue.key}`) return actView($, ctx, row)

  return (
    <Box flexDirection="column">
      <Text bold>{issue.title}</Text>
      <Box flexDirection="row" gap={1}>
        <Text color="suggestion">{`[${issue.status}]`}</Text>
        {issue.labels.map(label => (
          <Text dimColor>{`[${label}]`}</Text>
        ))}
        <Text dimColor>{other !== '' ? other : issue.assignee === null ? 'unassigned' : 'you'}</Text>
        <Text dimColor>{`· ${issue.project}`}</Text>
      </Box>
      <Box flexDirection="column" marginY={1}>
        {info === undefined && <Text dimColor>Loading…</Text>}
        {info === null && <Text dimColor>Could not read the description.</Text>}
        {info && (info.description || 'No description.').split('\n').slice(0, 14).map(line => <Text>{line === '' ? ' ' : line}</Text>)}
        {info && <Text dimColor>{`${info.comments} comments ▸`}</Text>}
      </Box>
      <Text bold>Linked</Text>
      <Text dimColor>{`branch ${issue.branch || 'none'}`}</Text>
      <Text dimColor>{row.prs.length === 0 ? 'PR none yet' : `PR ${row.prs.map(one => `#${one.number}`).join(' ')}`}</Text>
      {agent !== undefined && agentBox($, ctx, agent)}
      <Box flexDirection="row" gap={2} marginTop={1}>
        <Button key="act" plain hotkey="a" hover={hover('act')} label={agent === undefined ? 'act' : 'act again'} onPress={() => setDesk($, { confirm: `act:${issue.key}`, repo: 0 })} />
        <Button key="ask" plain hotkey="k" hover={hover('ask')} label="ask in chat" onPress={() => $.prompt.submit({ text: `Look at ${issue.key}`, asUser: true })} />
        <Button key="open-issue" plain hotkey="o" hover={hover('open-issue')} label="open in Linear" onPress={() => openUrl($, issue.url)} />
      </Box>
    </Box>
  )
}

