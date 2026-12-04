import type { EngineInterface } from 'claude-code'

import { wrapCell } from '../blocks'
import { hover } from '../sessions'

import { agentBox } from './agents-view'
import { cursorId } from './card'
import type { Entry, Tab } from './card'
import { FOCUS_REF } from './knowledge-actions'
import { commentLine, focusLine, learnedSection, noteBox, toggleNote } from './knowledge-view'
import { isManaging, runManagerNow } from './manager'
import { findManagerChat, startManagerChat } from './manager-chat'
import { setDesk } from './state'
import { COLOR, ageText, launchFor } from './ui'

export const wrapped = (text: string, width: number, indent: string): string => wrapCell(text, Math.max(10, width - indent.length)).join(`\n${indent}`)
import type { DeskContext } from './ui'
import type { ManagerItem } from './types'

const SECTIONS = [
  ['waiting', 'WAITING ON YOU', COLOR.amber, '◆'],
  ['moving', 'MOVING', COLOR.green, '●'],
  ['blocked', 'BLOCKED', COLOR.red, '■'],
] as const

export function openRef($: EngineInterface, ref: string) {
  if (ref.startsWith('issue:')) return setDesk($, { tab: 'issues', selected: ref, cursor: null, confirm: null, returnTab: 'manager' })
  if (ref.startsWith('pr:')) return setDesk($, { tab: 'prs', selected: ref, cursor: null, confirm: null, returnTab: 'manager' })

  return setDesk($, { tab: 'agents', selected: null, cursor: ref, confirm: null, returnTab: 'manager' })
}

export const waitingCount = (ctx: DeskContext): number => ctx.data.manager[ctx.project.name]?.summary?.waiting.length ?? 0

export function managerTab($: EngineInterface, ctx: DeskContext): Tab {
  const { Box, Button, Text } = ctx.ui
  const entry = ctx.data.manager[ctx.project.name]
  const summary = entry?.summary ?? null
  const isBusy = isManaging(ctx.project.name)
  const chat = findManagerChat(ctx.agents, ctx.project.name)
  const status = isBusy ? 'updating…' : entry ? ageText(entry.at, ctx.now, false).replace('refreshed', 'updated') : 'not run yet'
  const all = summary ? SECTIONS.flatMap(([id]) => summary[id]) : []
  const entries: Entry[] = all.map(item => ({ id: `mgr:${item.ref}`, open: () => openRef($, item.ref) }))
  const row = (item: ManagerItem, mark: string, color: string) => (
    <Box flexDirection="column">
      <Button key={`mgr:${item.ref}`} plain hover={hover(`mgr:${item.ref}`)} onPress={() => openRef($, item.ref)}>
        <Text color={color}>{`${mark} `}</Text>
        <Text color={COLOR.text}>{wrapped(item.title, ctx.width, '  ')}</Text>
      </Button>
      <Text color={COLOR.dim}>{`  ${wrapped(item.why, ctx.width, '  ')}`}</Text>
      {commentLine(ctx, item.ref)}
      {noteBox($, ctx, item.ref)}
    </Box>
  )

  const body = (
    <Box flexDirection="column">
      <Box flexDirection="row">
        <Text bold color={COLOR.purple}>OBJECTIVE</Text>
        <Box flexGrow={1} />
        <Text color={COLOR.dim}>{`${status} · `}</Text>
        <Button key="mgr-refresh" plain hover={hover('mgr-refresh')} onPress={() => runManagerNow($, ctx.project.name)}>
          <Text color={COLOR.blue}>↻ refresh</Text>
        </Button>
      </Box>
      {chat !== undefined && agentBox($, ctx, chat)}
      {entry?.error && <Text color={COLOR.red}>{wrapped(entry.error, ctx.width, '')}</Text>}
      {summary === null ? (
        <Text color={COLOR.dim}>{isBusy ? 'The manager is reading the project…' : 'No summary yet. It runs after the next refresh, or press refresh.'}</Text>
      ) : (
        <Box flexDirection="column">
          <Text bold color={COLOR.text}>{wrapped(summary.objective, ctx.width, '')}</Text>
          <Box marginTop={1}>{focusLine($, ctx)}</Box>
          {SECTIONS.filter(([id]) => summary[id].length > 0).map(([id, label, color, mark]) => (
            <Box flexDirection="column" marginTop={1}>
              <Text bold color={color}>{`${label} · ${summary[id].length}`}</Text>
              {summary[id].map(item => row(item, mark, color))}
            </Box>
          ))}
          {summary.next.length > 0 && (
            <Box flexDirection="column" marginTop={1}>
              <Text bold color={COLOR.blue}>NEXT</Text>
              {summary.next.map((one, i) => (
                <Text color={COLOR.text}>{`${i + 1}. ${wrapped(one, ctx.width, '   ')}`}</Text>
              ))}
            </Box>
          )}
          {learnedSection($, ctx, summary.learned ?? [])}
        </Box>
      )}
    </Box>
  )

  const current = cursorId(entries, ctx.state.cursor)

  return {
    body,
    entries,
    extra: [
      { id: 'mgr-refresh-key', hotkey: 'y', label: 'update', onPress: () => runManagerNow($, ctx.project.name) },
      ...(current ? [{ id: 'mgr-comment', hotkey: 'm', label: 'comment', onPress: () => toggleNote($, ctx, current.slice(4)) }] : []),
      { id: 'mgr-focus-key', hotkey: 'f', label: 'focus', onPress: () => toggleNote($, ctx, FOCUS_REF) },
      ...(chat === undefined ? [{ id: 'mgr-chat', hotkey: 'w', label: 'chat', onPress: () => startManagerChat($, launchFor(ctx, 'manager'), ctx.project, summary) }] : []),
    ],
  }
}
