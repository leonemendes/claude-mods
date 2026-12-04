import type { EngineInterface } from 'claude-code'

import { openUrl } from '../prs'
import { hover } from '../sessions'

import { findReviewer } from './architecture'
import { card, cursorId, group, isFolded } from './card'
import type { Action, Card, Entry, KeyDef, Tab } from './card'
import { linkPr } from './classify'
import { cardPanel, detail, mergedPrs, noteBox, prActions, prKey, prLinks, prSide, reviewAction, reviewTag } from './prs-view'
import { pressApprove, syncMap } from './pr-actions'
import { setDesk } from './state'
import { stripTag, subjectOf } from './subject'
import { CHECK, COLOR, clip, launchFor } from './ui'
import type { DeskContext, Seg } from './ui'
import type { ArchState, DeskPr } from './types'

const ARCH = { unsynced: { mark: '⚠', color: COLOR.amber }, changed: { mark: '◆', color: COLOR.purple }, none: { mark: '✓', color: COLOR.green }, model: { mark: '●', color: COLOR.purple } } as const
const ARCH_KEY = '⚠ not synced  ◆ changed  ✓ no change  ● needs model'

const MERGED_SHOWN = 3

export function stackParent(pr: DeskPr, open: DeskPr[]): DeskPr | undefined {
  if (!pr.baseRefName) return undefined

  return open.find(one => one.repo === pr.repo && one.number !== pr.number && one.headRefName === pr.baseRefName)
}

function stackSize(pr: DeskPr, open: DeskPr[], seen: DeskPr[] = []): number {
  if (seen.includes(pr)) return 0

  return 1 + open.filter(one => stackParent(one, open) === pr).reduce((sum, one) => sum + stackSize(one, open, [...seen, pr]), 0)
}

export function stackOrder<T extends { pr: DeskPr }>(rows: T[], open: DeskPr[]): (T & { depth: number })[] {
  const parentOf = (row: T) => rows.find(one => one.pr === stackParent(row.pr, open))
  const out: (T & { depth: number })[] = []
  const visit = (row: T, depth: number) => {
    if (out.some(one => one.pr === row.pr)) return
    out.push({ ...row, depth })
    rows.filter(one => parentOf(one) === row).forEach(one => visit(one, depth + 1))
  }
  rows.filter(one => parentOf(one) === undefined).forEach(one => visit(one, 0))
  rows.forEach(one => visit(one, 0))

  return out
}

export function prCard(ctx: DeskContext, pr: DeskPr, arch?: ArchState, depth?: number): Card {
  const parent = stackParent(pr, ctx.model.openPrs)
  const size = parent === undefined ? stackSize(pr, ctx.model.openPrs) : 0
  const check = CHECK[pr.checks]
  const issue = Object.values(ctx.model.groups).flat().find(row => linkPr(pr, row.issue))
  const isOpen = pr.mergedAt === undefined
  const tone = pr.review === 'changes' || (isOpen && pr.checks === 'fail') ? COLOR.red : pr.review === 'approved' ? COLOR.green : pr.isDraft ? COLOR.dim : COLOR.text
  const meta: Seg[] = !isOpen
    ? []
    : pr.review === 'changes'
      ? [{ text: 'changes requested', color: COLOR.red }]
      : pr.checks === 'fail'
        ? [{ text: `checks ${check.mark}`, color: check.color }]
        : pr.review === 'approved'
          ? [{ text: 'approved', color: COLOR.green }]
          : pr.isDraft
            ? [{ text: 'draft', color: COLOR.dim }]
            : check.mark !== ''
              ? [{ text: `checks ${check.mark}`, color: check.color }]
              : []
  const lines: Seg[][] = [
    [
      { text: `${pr.repo.split('/')[1] ?? pr.repo}  by ${pr.author}  `, color: COLOR.dim },
      { text: `+${pr.additions}`, color: COLOR.green },
      { text: ` −${pr.deletions}`, color: COLOR.red },
      { text: ` · ${pr.changedFiles} files`, color: COLOR.dim },
      ...(issue === undefined ? [] : [{ text: `  ${issue.issue.key}`, color: COLOR.blue }]),
      ...(parent !== undefined ? [{ text: `  on #${parent.number}`, color: COLOR.purple }] : size > 1 ? [{ text: `  stack of ${size}`, color: COLOR.purple }] : []),
    ],
  ]
  const lead: Seg[] = [...(depth === undefined ? [] : depth > 0 ? [{ text: `${'  '.repeat(depth - 1)}└ `, color: COLOR.purple }] : size > 1 ? [{ text: '┌ ', color: COLOR.purple }] : []), ...(arch === undefined ? [] : [{ text: `${ARCH[arch].mark} `, color: ARCH[arch].color }]), { text: `#${pr.number} `, color: tone, bold: true }]
  const title = stripTag(pr.title)

  return { id: `pr:${prKey(pr)}`, lead, title, meta, lines, hint: '⏎ review, approve, links' }
}

function syncAction($: EngineInterface, ctx: DeskContext, pr: DeskPr): Action[] {
  const main = ctx.data.repos[pr.repo]?.main ?? null

  return main === null ? [] : [{ id: 'sync', label: 'Sync architecture', kind: 'fill' as const, color: COLOR.amber, onPress: () => syncMap($, launchFor(ctx, 'sync'), pr.repo, main) }]
}

function mergedExtra($: EngineInterface, ctx: DeskContext): KeyDef[] {
  const unsynced = ctx.project.repos.find(repo => Object.values(ctx.data.repos[repo.slug]?.arch ?? {}).includes('unsynced'))
  const main = unsynced === undefined ? null : ctx.data.repos[unsynced.slug]?.main ?? null
  const map = ctx.data.map

  return [
    ...(unsynced !== undefined && main !== null ? [{ id: 'sync', hotkey: 's', label: 'sync architecture', onPress: () => syncMap($, launchFor(ctx, 'sync'), unsynced.slug, main) }] : []),
    ...(map === null ? [] : [{ id: 'open-map', hotkey: 'm', label: 'open map', onPress: () => openUrl($, map) }]),
  ]
}

export function prsTab($: EngineInterface, ctx: DeskContext): Tab {
  const { Box, Button, Text } = ctx.ui
  const { state } = ctx
  const merged = mergedPrs(ctx)
  const chosen = [...ctx.model.watched, ...ctx.model.reviewed, ...ctx.model.team, ...ctx.model.mentions, ...merged.map(one => one.pr)].find(one => `pr:${prKey(one)}` === state.selected)
  if (chosen) return { body: detail($, ctx, chosen), entries: [] }
  const open = (pr: DeskPr) => () => setDesk($, { selected: `pr:${prKey(pr)}`, confirm: null })
  const bySubject = new Map<string, DeskPr[]>()
  for (const pr of ctx.model.openPrs) {
    const subject = subjectOf(`pr:${prKey(pr)}`, pr.title, ctx.data.subjects)
    bySubject.set(subject, [...(bySubject.get(subject) ?? []), pr])
  }
  const groups =
    state.groupBy === 'subject'
      ? [...bySubject].sort((a, b) => b[1].length - a[1].length).map(([title, rows]) => ({ title, color: COLOR.purple, rows: rows.map(pr => ({ pr, arch: undefined as ArchState | undefined })) }))
      : [
          { title: 'Needs your review', color: COLOR.amber, rows: ctx.model.watched.filter(one => one.asksMe).map(pr => ({ pr, arch: undefined as ArchState | undefined })) },
          { title: 'Yours', color: COLOR.text, rows: ctx.model.watched.filter(one => one.mine && !one.asksMe).map(pr => ({ pr, arch: undefined as ArchState | undefined })) },
          { title: 'Reviewed by you', color: COLOR.dim, rows: ctx.model.reviewed.map(pr => ({ pr, arch: undefined as ArchState | undefined })) },
          { title: 'Team', color: COLOR.text, rows: ctx.model.team.filter(one => state.isTeamDraftsOpen || !one.isDraft).map(pr => ({ pr, arch: undefined as ArchState | undefined })) },
        ]
  const teamDrafts = state.groupBy === 'subject' ? 0 : ctx.model.team.filter(one => one.isDraft).length
  const known = merged.some(one => one.arch !== undefined)
  const hidden = Math.max(0, merged.length - MERGED_SHOWN)
  const mentionGroup = { title: 'Mentions this project', color: COLOR.dim, rows: ctx.model.mentions.map(pr => ({ pr, arch: undefined as ArchState | undefined })) }
  const stacked = [...groups, mentionGroup].map(one => ({ ...one, rows: stackOrder(one.rows, ctx.model.openPrs) }))
  const all = [...stacked, ...(merged.length === 0 ? [] : [{ title: known ? 'Merged · architecture' : 'Merged', color: COLOR.text, rows: (state.isMergedOpen ? merged : merged.slice(0, MERGED_SHOWN)).map(one => ({ ...one, depth: 0 })) }])].filter(one => one.rows.length > 0 || (one.title === 'Team' && teamDrafts > 0))
  const failures = ctx.project.repos.flatMap(repo => (ctx.data.repos[repo.slug]?.error ? [ctx.data.repos[repo.slug]!.error!] : []))
  const errors = failures.map(one => <Text color={COLOR.dim}>{one}</Text>)
  if (all.length === 0) return { body: failures.length > 0 ? <Box flexDirection="column">{errors}</Box> : <Text dimColor>No watched PRs.</Text>, entries: [] }
  const entries: Entry[] = all.filter(one => !isFolded(ctx, one.title)).flatMap(one => one.rows).map(({ pr }) => ({ id: `pr:${prKey(pr)}`, open: open(pr) }))
  const current = cursorId(entries, state.cursor)

  const body = (
    <Box flexDirection="column">
      {all.map((one, i) => (
        <Box flexDirection="column">
          {group($, ctx, one.title, one.title.startsWith("Merged") ? merged.length : one.title === 'Team' ? ctx.model.team.length : one.rows.length, one.color, i === 0)}
          {one.title.startsWith('Merged') && known && <Text color={COLOR.dim}>{clip(ARCH_KEY, ctx.width)}</Text>}
          {!isFolded(ctx, one.title) && one.rows.map(({ pr, arch, depth }) => {
            const actions = prActions($, ctx, pr)
            const reviewer = findReviewer(ctx.agents, pr)
            const archActions = arch === 'unsynced' ? syncAction($, ctx, pr) : []
            const tag = ctx.drafts[prKey(pr)] ? { text: '◆ review ready', color: COLOR.green } : ctx.sent[prKey(pr)] ? { text: '✓ review posted', color: COLOR.green } : reviewer === undefined ? undefined : reviewTag(ctx, reviewer)
            const built = { ...prCard(ctx, pr, arch, depth), trail: tag && <Text color={tag.color}>{tag.text}</Text>, trailWidth: tag?.text.length, actions: arch === undefined ? [...actions, ...prSide($, ctx, pr)] : archActions, side: prLinks($, pr).map(link => ({ ...link, kind: 'link' as const })), panel: cardPanel($, ctx, pr), below: noteBox($, ctx, pr) }

            return card(ctx, built, built.id === current, () => (built.id === current ? open(pr)() : setDesk($, { cursor: built.id })))
          })}
          {one.title === 'Team' && teamDrafts > 0 && !isFolded(ctx, one.title) && (
            <Button key="team-drafts-toggle" plain hover={hover('team-drafts-toggle')} onPress={() => setDesk($, { isTeamDraftsOpen: !state.isTeamDraftsOpen })}>
              <Text color={COLOR.dim}>{state.isTeamDraftsOpen ? '  ▾ hide drafts' : `  ▸ ${teamDrafts} drafts`}</Text>
            </Button>
          )}
          {one.title.startsWith('Merged') && hidden > 0 && !isFolded(ctx, one.title) && (
            <Button key="merged-toggle" plain hover={hover('merged-toggle')} onPress={() => setDesk($, { isMergedOpen: !state.isMergedOpen })}>
              <Text color={COLOR.dim}>{state.isMergedOpen ? '  ▾ show fewer' : `  ▸ ${hidden} more merged`}</Text>
            </Button>
          )}
        </Box>
      ))}
      {errors}
    </Box>
  )

  const picked = all.flatMap(one => one.rows).find(({ pr }) => `pr:${prKey(pr)}` === current)
  const prKeys: KeyDef[] =
    picked === undefined || picked.arch !== undefined
      ? []
      : [
          { id: 'pr-review', hotkey: 'r', label: 'review', onPress: reviewAction($, ctx, picked.pr).onPress },
          { id: 'pr-approve', hotkey: 'v', label: 'approve', onPress: () => pressApprove($, picked.pr) },
        ]

  return { body, entries, extra: [...prKeys, ...mergedExtra($, ctx)] }
}
