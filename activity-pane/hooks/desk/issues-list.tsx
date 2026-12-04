import type { EngineInterface } from 'claude-code'

import { age, copyAttach, hover } from '../sessions'

import { card, cursorId, group } from './card'
import type { Card, Entry, KeyDef, Tab } from './card'
import { detail, openIssue, who } from './issues-view'
import type { Row } from './model'
import { prCard } from './prs-list'
import { prActions, prKey, prLinks } from './prs-view'
import { openUrl } from '../prs'
import type { Action } from './card'
import { setDesk } from './state'
import { stripTag, subjectOf } from './subject'
import { CHECK, COLOR } from './ui'
import type { DeskContext, Seg } from './ui'
import type { DeskPr, Group } from './types'

const TITLES: Record<Group, string> = { needs: 'Needs you', progress: 'In progress', todo: 'To do', backlog: 'Backlog' }
const ORDER: Group[] = ['needs', 'progress', 'todo', 'backlog']
const TONE: Record<Group, string> = { needs: COLOR.amber, progress: COLOR.green, todo: COLOR.text, backlog: COLOR.dim }
const TYPE_LABEL = /^(bug|feature|improvement)$/i

type Item = { id: string; build: () => Card; open: () => unknown }

function issueMeta(ctx: DeskContext, row: Row): Seg[] {
  const { issue } = row
  const other = who(ctx, issue.assignee)
  const pr = row.prs[0]
  const waiting = row.agents.find(one => one.state === 'blocked')
  const working = row.agents.find(one => one.state === 'working')
  const type = issue.labels.find(one => TYPE_LABEL.test(one))
  if (waiting) return [{ text: '◆ waiting', color: COLOR.amber }]
  if (working) return [{ text: `● working ${age(working.activeAt ?? working.startedAt, ctx.now)}`, color: COLOR.green }]
  if (pr) return [{ text: `${other === '' ? '' : `${other} · `}#${pr.number}`, color: COLOR.blue }]
  if (other !== '') return [{ text: other, color: COLOR.dim }]
  if (issue.assignee !== null && issue.assignee === ctx.data.me.email) return [{ text: 'you', color: COLOR.dim }]
  if (issue.priority >= 1 && issue.priority <= 4) return [{ text: `P${issue.priority}`, color: issue.priority === 1 ? COLOR.red : COLOR.dim }]

  return type === undefined ? [] : [{ text: type, color: COLOR.dim }]
}

function issueActions($: EngineInterface, ctx: DeskContext, row: Row): Action[] {
  const { key } = row.issue
  const agent = row.agents[0]

  return [
    { id: 'act', label: agent === undefined ? 'Act' : 'Act again', kind: 'fill', color: COLOR.green, onPress: async () => { await openIssue($, key); await setDesk($, { confirm: `act:${key}`, repo: 0 }) } },
    { id: 'ask', label: 'Ask in chat', kind: 'outline', color: COLOR.blue, onPress: () => $.prompt.submit({ text: `Look at ${key}`, asUser: true }) },
    ...(agent === undefined ? [] : [{ id: 'attach', label: 'Attach', kind: 'outline' as const, color: COLOR.amber, onPress: () => copyAttach($, agent.id, ctx.e.surface) }]),
  ]
}

function issueCard(ctx: DeskContext, row: Row): Card {
  const { issue } = row
  const pr = row.prs[0]
  const waiting = row.agents.find(one => one.state === 'blocked')
  const working = row.agents.find(one => one.state === 'working')
  const check = pr === undefined ? undefined : CHECK[pr.checks]
  const detailLine: Seg[] = [
    { text: `${issue.status} · ${issue.branch || 'no branch'}`, color: COLOR.dim },
    ...(pr === undefined ? [] : [{ text: ` · #${pr.number}${pr.isDraft ? ' draft' : ''}${pr.review === 'changes' ? ' · changes requested' : ''} · checks `, color: COLOR.dim }, { text: check!.mark || '–', color: check!.color }]),
    ...(working && !waiting ? [{ text: ' · ● agent working', color: COLOR.green }] : []),
  ]
  const lines: Seg[][] = [detailLine, ...(waiting ? [[{ text: `◆ agent waiting${waiting.needs ? ` · "${waiting.needs}"` : ''}`, color: COLOR.amber }]] : [])]
  const hint = `⏎ open  a act  k ask${row.agents.length > 0 ? '  t attach' : ''}`

  return { id: `issue:${issue.key}`, lead: [{ text: `${issue.key} `, color: row.group === 'needs' ? COLOR.amber : COLOR.text, bold: true }], title: stripTag(issue.title), meta: issueMeta(ctx, row), lines, hint }
}

function issueKeys($: EngineInterface, ctx: DeskContext, row: Row): KeyDef[] {
  const { issue } = row
  const agent = row.agents.find(one => one.state === 'blocked') ?? row.agents[0]

  return [
    { id: 'act-row', hotkey: 'a', label: 'act', onPress: () => setDesk($, { selected: `issue:${issue.key}`, confirm: `act:${issue.key}`, repo: 0 }) },
    { id: 'ask-row', hotkey: 'k', label: 'ask', onPress: () => $.prompt.submit({ text: `Look at ${issue.key}`, asUser: true }) },
    ...(agent === undefined ? [] : [{ id: 'attach-row', hotkey: 't', label: 'attach', onPress: () => copyAttach($, agent.id, ctx.e.surface) }]),
  ]
}

export function issuesTab($: EngineInterface, ctx: DeskContext): Tab {
  const { Box, Button, Text } = ctx.ui
  const { model, state } = ctx
  const rows = ORDER.flatMap(one => model.groups[one])
  const chosen = rows.find(one => `issue:${one.issue.key}` === state.selected)
  if (chosen) return { body: detail($, ctx, chosen), entries: [] }
  if (ctx.project.linear.length === 0) return { body: <Text dimColor>No Linear project set for this project.</Text>, entries: [] }
  const notice = model.issuesError !== null && <Text color={COLOR.amber}>{`connect Linear in claude.ai${model.issueCount > 0 ? ' (showing cached issues)' : ''}`}</Text>
  const issueItem = (row: Row): Item => ({ id: `issue:${row.issue.key}`, build: () => ({ ...issueCard(ctx, row), actions: issueActions($, ctx, row), side: [{ id: 'linear', label: 'Linear ↗', kind: 'link' as const, onPress: () => openUrl($, row.issue.url) }] }), open: () => openIssue($, row.issue.key) })
  const prItem = (pr: DeskPr): Item => ({ id: `pr:${prKey(pr)}`, build: () => ({ ...prCard(ctx, pr), actions: prActions($, ctx, pr), side: prLinks($, pr).map(link => ({ ...link, kind: 'link' as const })) }), open: () => setDesk($, { tab: 'prs', selected: `pr:${prKey(pr)}`, confirm: null }) })
  const bySubject = new Map<string, Row[]>()
  if (state.groupBy === 'subject') {
    for (const row of rows) {
      const subject = subjectOf(row.issue.key, row.issue.title, ctx.data.subjects)
      bySubject.set(subject, [...(bySubject.get(subject) ?? []), row])
    }
  }
  const groups =
    state.groupBy === 'subject'
      ? [...bySubject].sort((a, b) => b[1].length - a[1].length).map(([title, list]) => ({ id: title, title, color: COLOR.purple, items: list.map(issueItem), isFolded: false }))
      : ORDER.map(one => ({
          id: one,
          title: TITLES[one],
          color: TONE[one],
          items: [...model.groups[one].map(issueItem), ...(one === 'needs' ? model.loose.map(prItem) : [])],
          isFolded: one === 'backlog' && !state.isBacklogOpen,
        })).filter(one => one.items.length > 0)
  const entries: Entry[] = groups.flatMap(one => (one.isFolded ? [] : one.items)).map(({ id, open }) => ({ id, open }))
  const current = cursorId(entries, state.cursor)
  if (groups.length === 0) return { body: <Box flexDirection="column">{notice}<Text dimColor>No open issues.</Text></Box>, entries }
  const currentRow = rows.find(one => `issue:${one.issue.key}` === current)

  const body = (
    <Box flexDirection="column">
      {notice}
      {groups.map((one, i) => (
        <Box flexDirection="column">
          {one.id === 'backlog' && state.groupBy === 'status' ? (
            <Box marginTop={i === 0 ? 0 : 1}>
              <Button key="backlog-toggle" plain hover={hover('backlog-toggle')} onPress={() => setDesk($, { isBacklogOpen: !state.isBacklogOpen })}>
                <Text bold color={one.color}>{`${one.title} ${state.isBacklogOpen ? '▾' : '▸'} ${one.items.length}`}</Text>
              </Button>
            </Box>
          ) : (
            group(ctx, one.title, one.items.length, one.color, i === 0)
          )}
          {!one.isFolded &&
            one.items.map(item => {
              const built = item.build()

              return card(ctx, built, built.id === current, () => (built.id === current ? item.open() : setDesk($, { cursor: built.id })))
            })}
        </Box>
      ))}
    </Box>
  )

  return { body, entries, extra: currentRow === undefined ? [] : issueKeys($, ctx, currentRow) }
}
