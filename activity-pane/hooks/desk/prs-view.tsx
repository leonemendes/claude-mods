import type { EngineInterface } from 'claude-code'

import { hover } from '../sessions'
import { openUrl } from '../prs'

import { prGraphiteUrl, prUrl } from './github'
import { setDesk } from './state'
import { clip } from './ui'
import type { DeskContext } from './ui'
import type { DeskPr } from './types'

export const prKey = (pr: DeskPr): string => `${pr.repo}#${pr.number}`

const CHECK = { pass: { mark: '✓', color: 'success' }, fail: { mark: '✗', color: 'error' }, pending: { mark: '…', color: 'warning' }, none: { mark: '', color: 'subtle' } } as const

export function openPrs(ctx: DeskContext): DeskPr[] {
  return ctx.project.repos.flatMap(repo => ctx.data.repos[repo.slug]?.open ?? [])
}

export function prRow($: EngineInterface, ctx: DeskContext, pr: DeskPr, onPress: () => unknown) {
  const { ui } = ctx
  const { Box, Button, Text } = ui
  const check = CHECK[pr.checks]

  return (
    <Button key={`pr:${prKey(pr)}`} plain hover={hover(`pr:${prKey(pr)}`)} onPress={onPress}>
      <Text>{`#${pr.number} `}</Text>
      <Text dimColor>{`${pr.repo.split('/')[1]} · `}</Text>
      <Text>{clip(pr.title, Math.max(10, ctx.width - 40))}</Text>
      {pr.isDraft && <Text dimColor> draft</Text>}
      {pr.review === 'changes' && <Text color="error"> changes requested</Text>}
      {pr.review === 'approved' && <Text color="success"> approved</Text>}
      {check.mark !== '' && <Text color={check.color}>{` ${check.mark}`}</Text>}
    </Button>
  )
}

function detail($: EngineInterface, ctx: DeskContext, pr: DeskPr) {
  const { ui } = ctx
  const { Box, Button, Text } = ui

  return (
    <Box flexDirection="column">
      <Text bold>{`#${pr.number} ${pr.title}`}</Text>
      <Text dimColor>{`${pr.repo} · ${pr.author} · ${pr.headRefName}`}</Text>
      <Text>
        <Text color="success">{`+${pr.additions}`}</Text> <Text color="error">{`-${pr.deletions}`}</Text>{` · ${pr.changedFiles} files`}
      </Text>
      <Box flexDirection="row" gap={2} marginTop={1}>
        <Button key="open-pr" plain hotkey="o" hover={hover('open-pr')} label="o open on GitHub" onPress={() => openUrl($, prUrl(pr))} />
        <Button key="open-graphite" plain hotkey="g" hover={hover('open-graphite')} label="g open on Graphite" onPress={() => openUrl($, prGraphiteUrl(pr))} />
      </Box>
    </Box>
  )
}

export function prsTab($: EngineInterface, ctx: DeskContext) {
  const { ui, state } = ctx
  const { Box, Text } = ui
  const pulls = openPrs(ctx)
  const chosen = pulls.find(one => `pr:${prKey(one)}` === state.selected)
  if (chosen) return detail($, ctx, chosen)
  const groups = [
    { title: 'Needs your review', rows: pulls.filter(one => one.asksMe) },
    { title: 'Yours', rows: pulls.filter(one => one.mine && !one.asksMe) },
  ]
  if (groups.every(one => one.rows.length === 0)) return <Text dimColor>No watched PRs.</Text>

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
    </Box>
  )
}
