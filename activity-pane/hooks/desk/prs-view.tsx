import type { EngineInterface } from 'claude-code'

import { openUrl } from '../prs'
import { copyAttach, hover } from '../sessions'

import { showLogs } from './agents-view'
import { linkPr } from './classify'
import { reviewName } from './architecture'
import { prGraphiteUrl, prUrl } from './github'
import { pressApprove, pressMerge, reviewPr, sendNote } from './pr-actions'
import { setDesk } from './state'
import { CHECK, COLOR, clip } from './ui'
import type { DeskContext } from './ui'
import type { Action } from './card'
import type { ArchState, DeskPr, NoteKind } from './types'

const MERGED_MAX = 8

export const prKey = (pr: DeskPr): string => `${pr.repo}#${pr.number}`

export function mergedPrs(ctx: DeskContext): { pr: DeskPr; arch: ArchState | undefined }[] {
  return ctx.project.repos
    .flatMap(repo => (ctx.data.repos[repo.slug]?.merged ?? []).map(pr => ({ pr, arch: ctx.data.repos[repo.slug]?.arch?.[pr.number] })))
    .slice(0, MERGED_MAX)
}

export function findings(logs: string | undefined): number {
  return (logs ?? '').split('\n').filter(line => line.trimStart().startsWith('●')).length
}

export function detail($: EngineInterface, ctx: DeskContext, pr: DeskPr) {
  const { Box, Button, Text } = ctx.ui
  const reviewer = ctx.agents.find(one => one.name === reviewName(pr))
  const issue = [...ctx.model.groups.needs, ...ctx.model.groups.progress, ...ctx.model.groups.todo, ...ctx.model.groups.backlog].find(row => linkPr(pr, row.issue))
  const isOpen = pr.mergedAt === undefined
  const logs = reviewer === undefined ? undefined : ctx.state.logs[reviewer.id]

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
      {reviewer !== undefined && (
        <Box flexDirection="column" marginTop={1}>
          <Text color="merged" bold>{`Claude review · ${logs === undefined ? reviewer.state : `${findings(logs)} findings`}`}</Text>
          {logs !== undefined && logs.split('\n').filter(line => line.trimStart().startsWith('●')).map(line => <Text>{clip(line.trim(), ctx.width - 4)}</Text>)}
          <Button key="findings" plain hotkey="f" hover={hover('findings')} label="read findings · nothing posted to GitHub" onPress={() => showLogs($, ctx, reviewer)} />
        </Box>
      )}
      {isOpen && (
        <Box flexDirection="row" gap={2} marginTop={1}>
          <Button key="review" plain hotkey="r" hover={hover('review')} label="review with Claude" onPress={() => reviewPr($, ctx.launch, pr)} />
          <Button key="approve" plain hotkey="v" hover={hover('approve', 'success')} label="approve…" onPress={() => pressApprove($, pr)} />
        </Box>
      )}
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
  const open = (kind: NoteKind) => () => setDesk($, { note: ctx.state.note?.key === key && ctx.state.note.kind === kind ? null : { key, kind, text: '' } })

  return [
    { id: 'request', label: 'request changes', color: COLOR.amber, onPress: open('request') },
    { id: 'comment', label: 'comment', color: COLOR.blue, onPress: open('comment') },
    { id: 'merge', label: isMerging ? 'merge? again' : 'merge', color: isMerging ? 'warning' : COLOR.purple, onPress: () => pressMerge($, pr) },
  ]
}

export function noteBox($: EngineInterface, ctx: DeskContext, pr: DeskPr) {
  const { Box, Input, Text } = ctx.ui
  const note = ctx.state.note
  if (note === null || note.key !== prKey(pr)) return undefined
  const label = note.kind === 'request' ? 'Request changes · posted as your review' : 'Comment · posted as you'

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text color={COLOR.dim} backgroundColor={COLOR.card}>{label}</Text>
      <Input
        key="pr-note"
        rows={3}
        value={note.text}
        submitLabel={note.kind === 'request' ? 'request changes' : 'comment'}
        onInput={value => setDesk($, { note: { ...note, text: value } })}
        onSubmit={value => sendNote($, note.kind, pr, value)}
      />
    </Box>
  )
}

export function prActions($: EngineInterface, ctx: DeskContext, pr: DeskPr): Action[] {
  const isConfirming = ctx.state.confirm === `approve:${prKey(pr)}`
  const reviewer = ctx.agents.find(one => one.name === reviewName(pr))
  const review: Action[] =
    reviewer === undefined
      ? [{ id: 'review', label: 'review with Claude', onPress: () => reviewPr($, ctx.launch, pr) }]
      : [
          { id: 'review-attach', label: 'attach to review', color: COLOR.purple, onPress: () => copyAttach($, reviewer.id, ctx.e.surface) },
          { id: 'review-output', label: 'review output', color: COLOR.purple, onPress: () => showLogs($, ctx, reviewer) },
        ]

  return [
    ...review,
    { id: 'approve', label: isConfirming ? 'approve? click again' : 'approve', color: isConfirming ? 'warning' : COLOR.green, onPress: () => pressApprove($, pr) },
    { id: 'github', label: 'GitHub ↗', onPress: () => openUrl($, prUrl(pr)) },
    { id: 'graphite', label: 'Graphite ↗', onPress: () => openUrl($, prGraphiteUrl(pr)) },
  ]
}

