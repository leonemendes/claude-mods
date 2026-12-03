import type { EngineInterface } from 'claude-code'

import { openUrl } from '../prs'
import { hover } from '../sessions'

import { showLogs } from './agents-view'
import { linkPr } from './classify'
import { reviewName } from './architecture'
import { prFilesUrl, prGraphiteUrl, prUrl } from './github'
import { pressApprove, reviewPr, syncMap } from './pr-actions'
import { setDesk } from './state'
import { stripTag, subjectOf } from './subject'
import { clip } from './ui'
import type { DeskContext } from './ui'
import type { ArchState, DeskPr } from './types'

export const prKey = (pr: DeskPr): string => `${pr.repo}#${pr.number}`

const CHECK = { pass: { mark: '✓', color: 'success' }, fail: { mark: '✗', color: 'error' }, pending: { mark: '…', color: 'warning' }, none: { mark: '', color: 'subtle' } } as const
const ARCH = { unsynced: { mark: '⚠', color: 'warning' }, changed: { mark: '◆', color: 'merged' }, none: { mark: '✓', color: 'success' }, model: { mark: '●', color: 'claude' } } as const
const ARCH_KEY = '⚠ not synced  ◆ changed  ✓ no change  ● needs model'

export function openPrs(ctx: DeskContext): DeskPr[] {
  return ctx.model.openPrs
}

function mergedPrs(ctx: DeskContext): { pr: DeskPr; arch: ArchState | undefined }[] {
  return ctx.project.repos.flatMap(repo => (ctx.data.repos[repo.slug]?.merged ?? []).map(pr => ({ pr, arch: ctx.data.repos[repo.slug]?.arch?.[pr.number] })))
}

export function prRow($: EngineInterface, ctx: DeskContext, pr: DeskPr, onPress: () => unknown, arch?: ArchState) {
  const { Button, Text } = ctx.ui
  const check = CHECK[pr.checks]

  return (
    <Button key={`pr:${prKey(pr)}`} plain hover={hover(`pr:${prKey(pr)}`)} onPress={onPress}>
      {arch !== undefined && <Text color={ARCH[arch].color}>{`${ARCH[arch].mark} `}</Text>}
      <Text>{`#${pr.number} `}</Text>
      <Text dimColor>{`${pr.repo.split('/')[1]} · `}</Text>
      <Text>{clip(ctx.state.groupBy === 'subject' ? stripTag(pr.title) : pr.title, Math.max(10, ctx.width - 40))}</Text>
      {pr.isDraft && <Text dimColor> draft</Text>}
      {pr.review === 'changes' && <Text color="error"> changes requested</Text>}
      {pr.review === 'approved' && <Text color="success"> approved</Text>}
      {pr.mergedAt === undefined && check.mark !== '' && <Text color={check.color}>{` ${check.mark}`}</Text>}
    </Button>
  )
}

function findings(logs: string | undefined): number {
  return (logs ?? '').split('\n').filter(line => line.trimStart().startsWith('●')).length
}

function detail($: EngineInterface, ctx: DeskContext, pr: DeskPr) {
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
          <Button key="findings" plain hotkey="f" hover={hover('findings')} label="f read findings · nothing posted to GitHub" onPress={() => showLogs($, ctx, reviewer)} />
        </Box>
      )}
      {isOpen && (
        <Box flexDirection="row" gap={2} marginTop={1}>
          <Button key="review" plain hotkey="r" hover={hover('review')} label="r review with Claude" onPress={() => reviewPr($, ctx.launch, pr)} />
          <Button key="approve" plain hotkey="v" hover={hover('approve', 'success')} label="v approve…" onPress={() => pressApprove($, pr)} />
        </Box>
      )}
      {ctx.state.confirm === `approve:${prKey(pr)}` && <Text color="warning">{`Approve #${pr.number}? Press v again to confirm.`}</Text>}
      <Box flexDirection="row" gap={2} marginTop={1}>
        <Button key="open-pr" plain hotkey="o" hover={hover('open-pr')} label="o GitHub" onPress={() => openUrl($, prUrl(pr))} />
        <Button key="open-graphite" plain hotkey="g" hover={hover('open-graphite')} label="g Graphite" onPress={() => openUrl($, prGraphiteUrl(pr))} />
        <Button key="open-files" plain hotkey="c" hover={hover('open-files')} label="c Files changed" onPress={() => openUrl($, prFilesUrl(pr))} />
      </Box>
    </Box>
  )
}

function mergedGroup($: EngineInterface, ctx: DeskContext) {
  const { Box, Button, Text } = ctx.ui
  const rows = mergedPrs(ctx)
  if (rows.length === 0) return null
  const known = rows.some(one => one.arch !== undefined)
  const unsynced = ctx.project.repos.find(repo => Object.values(ctx.data.repos[repo.slug]?.arch ?? {}).includes('unsynced'))
  const main = unsynced === undefined ? null : ctx.data.repos[unsynced.slug]?.main ?? null

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text bold>{known ? 'Merged · architecture' : 'Merged'}</Text>
      {known && <Text dimColor>{ARCH_KEY}</Text>}
      {rows.map(({ pr, arch }) => prRow($, ctx, pr, () => setDesk($, { selected: `pr:${prKey(pr)}`, confirm: null }), arch))}
      <Box flexDirection="row" gap={2}>
        {unsynced !== undefined && main !== null && <Button key="sync" plain hotkey="s" hover={hover('sync')} label="s Sync architecture" onPress={() => syncMap($, ctx.launch, unsynced.slug, main)} />}
        {ctx.data.map !== null && <Button key="open-map" plain hotkey="m" hover={hover('open-map')} label="m open map" onPress={() => openUrl($, ctx.data.map!)} />}
      </Box>
    </Box>
  )
}

export function prsTab($: EngineInterface, ctx: DeskContext) {
  const { Box, Text } = ctx.ui
  const { state } = ctx
  const pulls = openPrs(ctx)
  const chosen = [...pulls, ...mergedPrs(ctx).map(one => one.pr)].find(one => `pr:${prKey(one)}` === state.selected)
  if (chosen) return detail($, ctx, chosen)
  const bySubject = new Map<string, DeskPr[]>()
  for (const pr of pulls.filter(one => one.mine || one.asksMe)) {
    const subject = subjectOf(`pr:${prKey(pr)}`, pr.title, ctx.data.subjects)
    bySubject.set(subject, [...(bySubject.get(subject) ?? []), pr])
  }
  const groups =
    state.groupBy === 'subject'
      ? [...bySubject].sort((a, b) => b[1].length - a[1].length).map(([title, rows]) => ({ title, rows }))
      : [
          { title: 'Needs your review', rows: pulls.filter(one => one.asksMe) },
          { title: 'Yours', rows: pulls.filter(one => one.mine && !one.asksMe) },
        ]
  const merged = mergedGroup($, ctx)
  const failures = ctx.project.repos.flatMap(repo => (ctx.data.repos[repo.slug]?.error ? [ctx.data.repos[repo.slug]!.error!] : []))
  const errors = failures.map(one => <Text dimColor>{one}</Text>)
  if (groups.every(one => one.rows.length === 0) && merged === null) return failures.length > 0 ? <Box flexDirection="column">{errors}</Box> : <Text dimColor>No watched PRs.</Text>

  return (
    <Box flexDirection="column">
      {groups.map(group =>
        group.rows.length === 0 ? null : (
          <Box flexDirection="column" marginBottom={1}>
            <Text bold>{`${group.title} · ${group.rows.length}`}</Text>
            {group.rows.map(one => prRow($, ctx, one, () => setDesk($, { selected: `pr:${prKey(one)}`, confirm: null })))}
          </Box>
        ),
      )}
      {merged}
      {errors}
    </Box>
  )
}
