import type { EngineInterface } from 'claude-code'

import { openUrl } from '../prs'
import { hover } from '../sessions'

import { actView } from './act-view'
import { agentBox, primaryAgent } from './agents-view'
import { prKey, prRow } from './prs-view'
import { loadDetail } from './refresh'
import { stripTag, subjectOf } from './subject'
import { setDesk } from './state'
import { clip } from './ui'
import type { DeskContext } from './ui'
import type { Group } from './types'
import type { Row } from './model'

const TITLES: Record<Group, string> = { needs: 'Needs you', progress: 'In progress', todo: 'To do', backlog: 'Backlog' }
const ORDER: Group[] = ['needs', 'progress', 'todo', 'backlog']
const TONE: Record<Group, string | undefined> = { needs: 'warning', progress: 'success', todo: undefined, backlog: undefined }

function who(ctx: DeskContext, assignee: string | null): string {
  const email = ctx.data.me.email

  return assignee === null || email === null || assignee === email ? '' : assignee.split('@')[0]!
}

function issueRow($: EngineInterface, ctx: DeskContext, row: Row) {
  const { Box, Button, Text } = ctx.ui
  const { issue } = row
  const other = who(ctx, issue.assignee)
  const pr = row.prs[0]
  const waiting = row.agents.find(one => one.state === 'blocked')

  return (
    <Box flexDirection="column">
      <Button key={`issue:${issue.key}`} plain hover={hover(`issue:${issue.key}`)} onPress={() => openIssue($, issue.key)}>
        <Text bold color={TONE[row.group]}>{`${issue.key} `}</Text>
        <Text>{clip(ctx.state.groupBy === 'subject' ? stripTag(issue.title) : issue.title, Math.max(10, ctx.width - 50))}</Text>
        {issue.priority === 1 ? <Text color="error"> P1</Text> : issue.labels[0] !== undefined && <Text dimColor>{` ${issue.labels[0]}`}</Text>}
        {other !== '' && <Text dimColor>{` ${other}`}</Text>}
        {pr !== undefined && <Text color="suggestion">{` #${pr.number}`}</Text>}
      </Button>
      {waiting !== undefined && <Text color="warning">{clip(`  ◆ agent waiting${waiting.needs ? ` · "${waiting.needs}"` : ''}`, ctx.width - 2)}</Text>}
    </Box>
  )
}

async function openIssue($: EngineInterface, key: string): Promise<void> {
  await setDesk($, { selected: `issue:${key}`, confirm: null })
  await loadDetail($, key)
}

function detail($: EngineInterface, ctx: DeskContext, row: Row) {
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
        <Button key="act" plain hotkey="a" hover={hover('act')} label={agent === undefined ? 'a act' : 'a act again'} onPress={() => setDesk($, { confirm: `act:${issue.key}`, repo: 0 })} />
        <Button key="ask" plain hotkey="k" hover={hover('ask')} label="k ask in chat" onPress={() => $.prompt.submit({ text: `Look at ${issue.key}`, asUser: true })} />
        <Button key="open-issue" plain hotkey="o" hover={hover('open-issue')} label="o open in Linear" onPress={() => openUrl($, issue.url)} />
      </Box>
    </Box>
  )
}

export function issuesTab($: EngineInterface, ctx: DeskContext) {
  const { Box, Button, Text } = ctx.ui
  const { model, state } = ctx
  const rows = ORDER.flatMap(group => model.groups[group])
  const chosen = rows.find(one => `issue:${one.issue.key}` === state.selected)
  if (chosen) return detail($, ctx, chosen)
  if (ctx.project.linear.length === 0) return <Text dimColor>No Linear project set for this project.</Text>
  const notice = model.issuesError !== null && (
    <Text color="warning">{`connect Linear in claude.ai${model.issueCount > 0 ? ' (showing cached issues)' : ''}`}</Text>
  )

  if (state.groupBy === 'subject') {
    const bySubject = new Map<string, Row[]>()
    for (const row of rows) {
      const subject = subjectOf(row.issue.key, row.issue.title, ctx.data.subjects)
      bySubject.set(subject, [...(bySubject.get(subject) ?? []), row])
    }

    return (
      <Box flexDirection="column">
        {notice}
        {[...bySubject].sort((a, b) => b[1].length - a[1].length).map(([subject, list]) => (
          <Box flexDirection="column" marginBottom={1}>
            <Text bold>{`${subject} · ${list.length}`}</Text>
            {list.map(row => issueRow($, ctx, row))}
          </Box>
        ))}
      </Box>
    )
  }

  return (
    <Box flexDirection="column">
      {notice}
      {ORDER.map(group => {
        const list = model.groups[group]
        const extra = group === 'needs' ? [...model.loose, ...model.review] : []
        if (list.length + extra.length === 0) return null
        const count = list.length + extra.length
        if (group === 'backlog') {
          return (
            <Box flexDirection="column" marginBottom={1}>
              <Button key="backlog-toggle" plain hover={hover('backlog-toggle')} onPress={() => setDesk($, { isBacklogOpen: !state.isBacklogOpen })}>
                <Text bold>{`${TITLES[group]} ${state.isBacklogOpen ? '▾' : '▸'} ${count}`}</Text>
              </Button>
              {state.isBacklogOpen && list.map(row => issueRow($, ctx, row))}
            </Box>
          )
        }

        return (
          <Box flexDirection="column" marginBottom={1}>
            <Text bold>{`${TITLES[group]} · ${count}`}</Text>
            {list.map(row => issueRow($, ctx, row))}
            {extra.map(pr => prRow($, ctx, pr, () => setDesk($, { tab: 'prs', selected: `pr:${prKey(pr)}` })))}
          </Box>
        )
      })}
    </Box>
  )
}
