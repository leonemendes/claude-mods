import type { EngineInterface } from 'claude-code'

import { age, hover } from '../sessions'

import { card, cursorId, group } from './card'
import type { Card, Entry } from './card'
import { detail, openIssue, who } from './issues-view'
import type { Row } from './model'
import { setDesk } from './state'
import { stripTag, subjectOf } from './subject'
import { CHECK, COLOR } from './ui'
import type { DeskContext, Seg } from './ui'
import type { Group } from './types'
import type { Tab } from './card'

const TITLES: Record<Group, string> = { needs: 'Needs you', progress: 'In progress', todo: 'To do', backlog: 'Backlog' }
const ORDER: Group[] = ['needs', 'progress', 'todo', 'backlog']
const TONE: Record<Group, string> = { needs: COLOR.amber, progress: COLOR.green, todo: COLOR.text, backlog: COLOR.dim }

function issueCard(ctx: DeskContext, row: Row): Card {
  const { issue } = row
  const other = who(ctx, issue.assignee)
  const pr = row.prs[0]
  const waiting = row.agents.find(one => one.state === 'blocked')
  const working = row.agents.find(one => one.state === 'working')
  const meta: Seg[] = [
    ...(waiting ? [{ text: '◆ waiting', color: COLOR.amber }] : working ? [{ text: `● working ${age(working.activeAt ?? working.startedAt, ctx.now)}`, color: COLOR.green }] : []),
    ...(issue.priority === 1 ? [{ text: 'P1', color: COLOR.red }] : []),
    ...(issue.labels[0] === undefined ? [] : [{ text: issue.labels[0], color: COLOR.dim }]),
    ...(other === '' ? [] : [{ text: other, color: COLOR.dim }]),
    ...(pr === undefined ? [] : [{ text: `#${pr.number}`, color: COLOR.blue }]),
  ].map((one, i) => (i === 0 ? one : { ...one, text: `  ${one.text}` }))
  const check = pr === undefined ? undefined : CHECK[pr.checks]
  const lines: Seg[][] = [
    [{ text: `${issue.status} · ${issue.branch || 'no branch'}`, color: COLOR.dim }],
    ...(pr === undefined ? [] : [[{ text: `PR #${pr.number}`, color: COLOR.blue }, { text: `${pr.isDraft ? ' draft' : ''}${pr.review === 'changes' ? ' · changes requested' : ''} · checks `, color: COLOR.dim }, { text: check!.mark || '–', color: check!.color }]]),
    ...(waiting ? [[{ text: `◆ agent waiting${waiting.needs ? ` · "${waiting.needs}"` : ''}`, color: COLOR.amber }]] : working ? [[{ text: '● agent working', color: COLOR.green }]] : []),
  ]
  const title = ctx.state.groupBy === 'subject' ? stripTag(issue.title) : issue.title

  return { id: `issue:${issue.key}`, lead: [{ text: `${issue.key} `, color: row.group === 'needs' ? COLOR.amber : COLOR.text, bold: true }], title, meta, lines }
}

export function issuesTab($: EngineInterface, ctx: DeskContext): Tab {
  const { Box, Button, Text } = ctx.ui
  const { model, state } = ctx
  const rows = ORDER.flatMap(one => model.groups[one])
  const chosen = rows.find(one => `issue:${one.issue.key}` === state.selected)
  if (chosen) return { body: detail($, ctx, chosen), entries: [] }
  if (ctx.project.linear.length === 0) return { body: <Text dimColor>No Linear project set for this project.</Text>, entries: [] }
  const notice = model.issuesError !== null && <Text color={COLOR.amber}>{`connect Linear in claude.ai${model.issueCount > 0 ? ' (showing cached issues)' : ''}`}</Text>
  const bySubject = new Map<string, Row[]>()
  if (state.groupBy === 'subject') {
    for (const row of rows) {
      const subject = subjectOf(row.issue.key, row.issue.title, ctx.data.subjects)
      bySubject.set(subject, [...(bySubject.get(subject) ?? []), row])
    }
  }
  const groups =
    state.groupBy === 'subject'
      ? [...bySubject].sort((a, b) => b[1].length - a[1].length).map(([title, list]) => ({ id: title, title, color: COLOR.purple, list, isFolded: false }))
      : ORDER.map(one => ({ id: one, title: TITLES[one], color: TONE[one], list: model.groups[one], isFolded: one === 'backlog' && !state.isBacklogOpen })).filter(one => one.list.length > 0)
  const entries: Entry[] = groups.flatMap(one => (one.isFolded ? [] : one.list)).map(row => ({ id: `issue:${row.issue.key}`, open: () => openIssue($, row.issue.key) }))
  const current = cursorId(entries, state.cursor)
  if (groups.length === 0) return { body: <Box flexDirection="column">{notice}<Text dimColor>No open issues.</Text></Box>, entries }

  const body = (
    <Box flexDirection="column">
      {notice}
      {groups.map((one, i) => (
        <Box flexDirection="column">
          {one.id === 'backlog' && state.groupBy === 'status' ? (
            <Button key="backlog-toggle" plain hover={hover('backlog-toggle')} onPress={() => setDesk($, { isBacklogOpen: !state.isBacklogOpen })}>
              <Text bold color={one.color}>{`${one.title} ${state.isBacklogOpen ? '▾' : '▸'} ${one.list.length}`}</Text>
            </Button>
          ) : (
            group(ctx, one.title, one.list.length, one.color, i === 0)
          )}
          {!one.isFolded &&
            one.list.map(row => {
              const built = issueCard(ctx, row)

              return card(ctx, built, built.id === current, () => (built.id === current ? openIssue($, row.issue.key) : setDesk($, { cursor: built.id })))
            })}
        </Box>
      ))}
    </Box>
  )

  return { body, entries }
}
