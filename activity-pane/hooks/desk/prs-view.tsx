import type { EngineInterface } from 'claude-code'

import { openUrl } from '../prs'
import { age, hover } from '../sessions'

import { toggleChat } from './agents-view'
import { linkPr } from './classify'
import { findReviewer } from './architecture'
import { prGraphiteUrl, prUrl } from './github'
import { pressApprove, pressMerge, reviewPr, sendNote } from './pr-actions'
import { draftPanel, sentPanel } from './review-post'
import { setDesk } from './state'
import { CHECK, COLOR, clip, launchFor } from './ui'
import type { DeskContext } from './ui'
import type { Action } from './card'
import type { ArchState, DeskPr, LinkedAgent, NoteKind } from './types'

const MERGED_MAX = 8

export const prKey = (pr: DeskPr): string => `${pr.repo}#${pr.number}`

export function mergedPrs(ctx: DeskContext): { pr: DeskPr; arch: ArchState | undefined }[] {
  return ctx.project.repos
    .flatMap(repo => (ctx.data.repos[repo.slug]?.merged ?? []).map(pr => ({ pr, arch: ctx.data.repos[repo.slug]?.arch?.[pr.number] })))
    .slice(0, MERGED_MAX)
}

const FINDINGS_SHOWN = 6
const SEVERITY: Record<string, { mark: string; color: string }> = { important: { mark: '●', color: COLOR.red }, pre_existing: { mark: '●', color: COLOR.amber }, nit: { mark: '·', color: COLOR.dim } }

const isReviewing = (agent: LinkedAgent): boolean => agent.state === 'working' || agent.state === 'blocked'

export function reviewSummary(ctx: DeskContext, reviewer: LinkedAgent): string {
  if (isReviewing(reviewer)) return 'reviewing'
  const found = ctx.reviews[reviewer.id]
  if (!found) return reviewer.state
  if (found.length === 0) return 'no findings'
  const count = (severity: string) => found.filter(one => one.severity === severity).length
  const parts: [number, string][] = [[count('important'), 'important'], [count('pre_existing'), 'pre-existing'], [count('nit'), count('nit') === 1 ? 'nit' : 'nits']]

  return parts.filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`).join(' · ')
}

export function reviewAction($: EngineInterface, ctx: DeskContext, pr: DeskPr): Action {
  const reviewer = findReviewer(ctx.agents, pr)
  if (reviewer === undefined) return { id: 'review', label: 'Review with Claude', kind: 'fill', color: COLOR.blue, onPress: () => setDesk($, { note: ctx.state.note?.key === prKey(pr) && ctx.state.note.kind === 'review' ? null : { key: prKey(pr), kind: 'review', text: '' } }) }
  const isOpen = ctx.state.reply?.id === reviewer.id
  const label = isOpen ? 'Close review' : isReviewing(reviewer) ? 'Reviewing' : 'See review'

  return { id: 'review', label, kind: 'fill', color: isReviewing(reviewer) ? COLOR.amber : COLOR.purple, onPress: () => toggleChat($, ctx, reviewer) }
}

export function detail($: EngineInterface, ctx: DeskContext, pr: DeskPr) {
  const { Box, Button, Text } = ctx.ui
  const issue = [...ctx.model.groups.needs, ...ctx.model.groups.progress, ...ctx.model.groups.todo, ...ctx.model.groups.backlog].find(row => linkPr(pr, row.issue))
  const isOpen = pr.mergedAt === undefined

  return (
    <Box flexDirection="column">
      <Text bold>{`#${pr.number} ${pr.title}`}</Text>
      <Text dimColor>{`${pr.repo} · ${pr.author} · ${pr.headRefName}`}</Text>
      <Text>
        <Text color="success">{`+${pr.additions}`}</Text> <Text color="error">{`-${pr.deletions}`}</Text>
        {` · ${pr.changedFiles} files`}
        {isOpen && pr.checks !== 'none' && <Text color={CHECK[pr.checks].color}>{` checks ${CHECK[pr.checks].mark}`}</Text>}
        {issue !== undefined && <Text color="suggestion">{` ${issue.issue.key}`}</Text>}
      </Text>
      {cardPanel($, ctx, pr)}
      {isOpen && (
        <Box flexDirection="row" gap={2} marginTop={1}>
          <Button key="review" plain hotkey="r" hover={hover('review')} label={reviewAction($, ctx, pr).label} onPress={reviewAction($, ctx, pr).onPress} />
          {!ctx.drafts[prKey(pr)] && <Button key="approve" plain hotkey="v" hover={hover('approve', 'success')} label="approve…" onPress={() => pressApprove($, pr)} />}
        </Box>
      )}
      {noteBox($, ctx, pr)}
      {ctx.state.confirm === `approve:${prKey(pr)}` && <Text color="warning">{`Approve #${pr.number}? Press v again to confirm.`}</Text>}
      <Box flexDirection="row" gap={2} marginTop={1}>
        <Button key="open-pr" plain hotkey="o" hover={hover('open-pr')} label="GitHub" onPress={() => openUrl($, prUrl(pr))} />
        <Button key="open-graphite" plain hotkey="g" hover={hover('open-graphite')} label="Graphite" onPress={() => openUrl($, prGraphiteUrl(pr))} />
      </Box>
    </Box>
  )
}

export function prSide($: EngineInterface, ctx: DeskContext, pr: DeskPr): Action[] {
  const key = prKey(pr)
  const isMerging = ctx.state.confirm === `merge:${key}`
  const open = (kind: NoteKind) => () => setDesk($, { note: ctx.state.note?.key === key && ctx.state.note.kind === kind ? null : { key, kind, text: '', openedAt: Date.now() } })

  const merge: Action = { id: 'merge', label: isMerging ? 'Merge? press again' : 'Merge', kind: 'outline', color: isMerging ? COLOR.amber : COLOR.purple, onPress: () => pressMerge($, pr) }
  if (ctx.drafts[key]) return [merge]

  return [
    { id: 'request', label: 'Request changes', kind: 'outline', color: COLOR.amber, onPress: open('request') },
    { id: 'comment', label: 'Comment', kind: 'outline', color: COLOR.blue, onPress: open('comment') },
    merge,
  ]
}

export function noteBox($: EngineInterface, ctx: DeskContext, pr: DeskPr) {
  const { Box, Input, Markdown, Text } = ctx.ui
  const note = ctx.state.note
  if (!note || note.key !== prKey(pr)) return undefined
  if (note.kind !== 'review' && ctx.drafts[note.key]) return undefined
  if (note.kind !== 'review' && (note.openedAt ?? 0) < (ctx.sent[note.key]?.at ?? 0)) return undefined
  const draft = note.kind === 'review' ? undefined : ctx.drafts[note.key]
  const what = note.kind === 'request' ? 'Request changes' : 'Comment'
  const label =
    note.kind === 'review'
      ? 'Note for Claude · optional, never posted · Enter starts the review'
      : draft
        ? `${what} · not sent yet · Enter posts Claude's review below with its ${draft.comments.length} inline comments as you`
        : `${what} · not sent yet · Enter posts it as you`

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text color={note.kind === 'review' ? COLOR.dim : COLOR.amber} backgroundColor={COLOR.card}>{label}</Text>
      {draft && (
        <Box borderStyle="round" borderColor={COLOR.border} paddingX={1} flexDirection="column">
          <Markdown text={draft.body} />
        </Box>
      )}
      <Box borderStyle="round" borderColor={COLOR.blue} flexDirection="column">
      <Input
        key="pr-note"
        rows={3}
        value={note.text}
        submitLabel={note.kind === 'review' ? 'start review' : note.kind === 'request' ? 'request changes' : 'comment'}
        onInput={value => setDesk($, { note: { ...note, text: value } })}
        placeholder={note.kind === 'review' ? 'What should Claude look at?' : draft ? 'Optional note from you, posted above Claude\'s comment' : undefined}
        onSubmit={value => (note.kind === 'review' ? reviewPr($, launchFor(ctx, 'review'), pr, value) : sendNote($, note.kind, pr, value))}
      />
      </Box>
    </Box>
  )
}

export function prActions($: EngineInterface, ctx: DeskContext, pr: DeskPr): Action[] {
  const isConfirming = ctx.state.confirm === `approve:${prKey(pr)}`

  if (ctx.drafts[prKey(pr)]) return [reviewAction($, ctx, pr)]

  return [
    reviewAction($, ctx, pr),
    { id: 'approve', label: isConfirming ? 'Approve? press again' : 'Approve', kind: 'fill', color: isConfirming ? COLOR.amber : COLOR.green, onPress: () => pressApprove($, pr) },
  ]
}

export function prLinks($: EngineInterface, pr: DeskPr): Action[] {
  return [
    { id: 'github', label: 'GitHub ↗', onPress: () => openUrl($, prUrl(pr)) },
    { id: 'graphite', label: 'Graphite ↗', onPress: () => openUrl($, prGraphiteUrl(pr)) },
  ]
}

export function cardPanel($: EngineInterface, ctx: DeskContext, pr: DeskPr) {
  const reviewer = findReviewer(ctx.agents, pr)

  const chat = reviewer && (() => toggleChat($, ctx, reviewer))

  return draftPanel($, ctx, pr, chat) ?? sentPanel($, ctx, pr, chat) ?? reviewPanel($, ctx, pr)
}

export function reviewPanel($: EngineInterface, ctx: DeskContext, pr: DeskPr) {
  const reviewer = findReviewer(ctx.agents, pr)
  if (reviewer === undefined) return undefined
  const { Box, Button, Text } = ctx.ui
  const found = ctx.reviews[reviewer.id] ?? []
  const room = ctx.width - 8
  const isChatOpen = ctx.state.reply?.id === reviewer.id

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={COLOR.border} backgroundColor={COLOR.pane} paddingX={1} marginTop={1}>
      <Box flexDirection="row">
        <Text bold color={COLOR.purple} backgroundColor={COLOR.pane}>{`Claude review · ${reviewSummary(ctx, reviewer)}`}</Text>
        <Box flexGrow={1} />
        <Text color={COLOR.dim} backgroundColor={COLOR.pane}>{`${reviewer.state} · ${age(reviewer.startedAt, ctx.now)}`}</Text>
      </Box>
      {reviewer.detail !== null && <Text color={COLOR.dim} backgroundColor={COLOR.pane}>{clip(reviewer.detail, room)}</Text>}
      {found.slice(0, FINDINGS_SHOWN).map(one => {
        const look = SEVERITY[one.severity] ?? SEVERITY.important!
        return (
          <Text backgroundColor={COLOR.pane}>
            <Text color={look.color} backgroundColor={COLOR.pane}>{`${look.mark} `}</Text>
            <Text color={COLOR.text} backgroundColor={COLOR.pane}>{clip(one.text, room - 2)}</Text>
          </Text>
        )
      })}
      {found.length > FINDINGS_SHOWN && <Text color={COLOR.dim} backgroundColor={COLOR.pane}>{`+ ${found.length - FINDINGS_SHOWN} more in the chat`}</Text>}
      <Box flexDirection="row" gap={2}>
        {!isChatOpen && (
          <Button key={`chat:${prKey(pr)}`} plain hover={hover(`chat:${prKey(pr)}`)} onPress={() => toggleChat($, ctx, reviewer)}>
            <Text color={COLOR.purple} backgroundColor={COLOR.pane}>chat with review</Text>
          </Button>
        )}
        <Text color={COLOR.dim} backgroundColor={COLOR.pane}>nothing posted to GitHub</Text>
      </Box>
    </Box>
  )
}

export function reviewTag(ctx: DeskContext, reviewer: LinkedAgent): { text: string; color: string } {
  if (isReviewing(reviewer)) return { text: '◌ reviewing', color: COLOR.amber }
  const found = ctx.reviews[reviewer.id]
  if (!found) return { text: '◆ reviewed', color: COLOR.purple }
  const important = found.filter(one => one.severity === 'important').length

  return { text: important > 0 ? `◆ ${important} important` : found.length > 0 ? `◆ ${found.length} minor` : '◆ clean', color: important > 0 ? COLOR.red : COLOR.purple }
}
