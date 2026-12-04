import type { EngineInterface } from 'claude-code'

import { openUrl } from '../prs'
import { hover } from '../sessions'

import { reviewName } from './architecture'
import { card, cursorId, group } from './card'
import type { Card, Entry, KeyDef, Tab } from './card'
import { linkPr } from './classify'
import { detail, findings, mergedPrs, noteBox, prActions, prKey, prSide } from './prs-view'
import { syncMap } from './pr-actions'
import { setDesk } from './state'
import { stripTag, subjectOf } from './subject'
import { CHECK, COLOR, clip } from './ui'
import type { DeskContext, Seg } from './ui'
import type { ArchState, DeskPr } from './types'

const ARCH = { unsynced: { mark: '⚠', color: COLOR.amber }, changed: { mark: '◆', color: COLOR.purple }, none: { mark: '✓', color: COLOR.green }, model: { mark: '●', color: COLOR.purple } } as const
const ARCH_KEY = '⚠ not synced  ◆ changed  ✓ no change  ● needs model'

const MERGED_SHOWN = 3

export function prCard(ctx: DeskContext, pr: DeskPr, arch?: ArchState): Card {
  const check = CHECK[pr.checks]
  const reviewer = ctx.agents.find(one => one.name === reviewName(pr))
  const logs = reviewer === undefined ? undefined : ctx.state.logs[reviewer.id]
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
    [{ text: `${pr.repo} · by ${pr.author} · `, color: COLOR.dim }, { text: `+${pr.additions}`, color: COLOR.green }, { text: ` −${pr.deletions}`, color: COLOR.red }, { text: ` · ${pr.changedFiles} files`, color: COLOR.dim }],
    [{ text: pr.headRefName, color: COLOR.dim }, ...(issue === undefined ? [] : [{ text: `  ${issue.issue.key}`, color: COLOR.blue }])],
    ...(reviewer === undefined ? [] : [[{ text: `Claude review · ${logs === undefined ? reviewer.state : `${findings(logs)} findings`}`, color: COLOR.purple }]]),
  ]
  const lead: Seg[] = [...(arch === undefined ? [] : [{ text: `${ARCH[arch].mark} `, color: ARCH[arch].color }]), { text: `#${pr.number} `, color: tone, bold: true }]
  const title = `${pr.repo.split('/')[1]} · ${stripTag(pr.title)}`

  return { id: `pr:${prKey(pr)}`, lead, title, meta, lines, hint: '⏎ review, approve, links' }
}

function mergedExtra($: EngineInterface, ctx: DeskContext): KeyDef[] {
  const unsynced = ctx.project.repos.find(repo => Object.values(ctx.data.repos[repo.slug]?.arch ?? {}).includes('unsynced'))
  const main = unsynced === undefined ? null : ctx.data.repos[unsynced.slug]?.main ?? null
  const map = ctx.data.map

  return [
    ...(unsynced !== undefined && main !== null ? [{ id: 'sync', hotkey: 's', label: 'sync architecture', onPress: () => syncMap($, ctx.launch, unsynced.slug, main) }] : []),
    ...(map === null ? [] : [{ id: 'open-map', hotkey: 'm', label: 'open map', onPress: () => openUrl($, map) }]),
  ]
}

export function prsTab($: EngineInterface, ctx: DeskContext): Tab {
  const { Box, Button, Text } = ctx.ui
  const { state } = ctx
  const merged = mergedPrs(ctx)
  const chosen = [...ctx.model.watched, ...ctx.model.mentions, ...merged.map(one => one.pr)].find(one => `pr:${prKey(one)}` === state.selected)
  if (chosen) return { body: detail($, ctx, chosen), entries: [] }
  const open = (pr: DeskPr) => () => setDesk($, { selected: `pr:${prKey(pr)}`, confirm: null })
  const bySubject = new Map<string, DeskPr[]>()
  for (const pr of ctx.model.watched) {
    const subject = subjectOf(`pr:${prKey(pr)}`, pr.title, ctx.data.subjects)
    bySubject.set(subject, [...(bySubject.get(subject) ?? []), pr])
  }
  const groups =
    state.groupBy === 'subject'
      ? [...bySubject].sort((a, b) => b[1].length - a[1].length).map(([title, rows]) => ({ title, color: COLOR.purple, rows: rows.map(pr => ({ pr, arch: undefined as ArchState | undefined })) }))
      : [
          { title: 'Needs your review', color: COLOR.amber, rows: ctx.model.watched.filter(one => one.asksMe).map(pr => ({ pr, arch: undefined as ArchState | undefined })) },
          { title: 'Yours', color: COLOR.text, rows: ctx.model.watched.filter(one => one.mine && !one.asksMe).map(pr => ({ pr, arch: undefined as ArchState | undefined })) },
        ]
  const known = merged.some(one => one.arch !== undefined)
  const hidden = Math.max(0, merged.length - MERGED_SHOWN)
  const mentionGroup = { title: 'Mentions this project', color: COLOR.dim, rows: ctx.model.mentions.map(pr => ({ pr, arch: undefined as ArchState | undefined })) }
  const all = [...groups, mentionGroup, ...(merged.length === 0 ? [] : [{ title: known ? 'Merged · architecture' : 'Merged', color: COLOR.text, rows: state.isMergedOpen ? merged : merged.slice(0, MERGED_SHOWN) }])].filter(one => one.rows.length > 0)
  const failures = ctx.project.repos.flatMap(repo => (ctx.data.repos[repo.slug]?.error ? [ctx.data.repos[repo.slug]!.error!] : []))
  const errors = failures.map(one => <Text color={COLOR.dim}>{one}</Text>)
  if (all.length === 0) return { body: failures.length > 0 ? <Box flexDirection="column">{errors}</Box> : <Text dimColor>No watched PRs.</Text>, entries: [] }
  const entries: Entry[] = all.flatMap(one => one.rows).map(({ pr }) => ({ id: `pr:${prKey(pr)}`, open: open(pr) }))
  const current = cursorId(entries, state.cursor)

  const body = (
    <Box flexDirection="column">
      {all.map((one, i) => (
        <Box flexDirection="column">
          {group(ctx, one.title, one.title.startsWith("Merged") ? merged.length : one.rows.length, one.color, i === 0)}
          {one.title.startsWith('Merged') && known && <Text color={COLOR.dim}>{clip(ARCH_KEY, ctx.width)}</Text>}
          {one.rows.map(({ pr, arch }) => {
            const actions = prActions($, ctx, pr)
            const built = { ...prCard(ctx, pr, arch), actions: arch === undefined ? actions : actions.filter(one => one.id !== 'review' && one.id !== 'approve'), side: arch === undefined ? prSide($, ctx, pr) : [], below: noteBox($, ctx, pr) }

            return card(ctx, built, built.id === current, () => (built.id === current ? open(pr)() : setDesk($, { cursor: built.id })))
          })}
          {one.title.startsWith('Merged') && hidden > 0 && (
            <Button key="merged-toggle" plain hover={hover('merged-toggle')} onPress={() => setDesk($, { isMergedOpen: !state.isMergedOpen })}>
              <Text color={COLOR.dim}>{state.isMergedOpen ? '  ▾ show fewer' : `  ▸ ${hidden} more merged`}</Text>
            </Button>
          )}
        </Box>
      ))}
      {errors}
    </Box>
  )

  return { body, entries, extra: mergedExtra($, ctx) }
}
