import type { EngineInterface, RenderChildren } from 'claude-code'

import { hover } from '../sessions'

import { setDesk } from './state'
import { COLOR, clip, clipSegs, padLeft, segLength } from './ui'
import type { DeskContext, Seg } from './ui'

export type Entry = { id: string; open: () => unknown }
export type Action = { id: string; label: string; color?: string; kind?: 'fill' | 'outline' | 'link'; onPress: () => unknown }
export type Card = { id: string; lead: Seg[]; title: string; meta: Seg[]; lines: Seg[][]; hint?: string; actions?: Action[]; panel?: RenderChildren; side?: Action[]; below?: RenderChildren; trail?: RenderChildren; trailWidth?: number }
export type KeyDef = { id: string; hotkey: string; label: string; onPress: () => unknown }

export type Tab = { body: RenderChildren; entries: Entry[]; extra?: KeyDef[]; isFill?: boolean }

const META_WIDTH = 18
const TITLE_MIN = 8

export const cursorId = (entries: Entry[], cursor: string | null): string | undefined => (entries.find(one => one.id === cursor) ?? entries[0])?.id

function seg(ctx: DeskContext, one: Seg, background?: string) {
  const { Text } = ctx.ui

  return (
    <Text color={one.color} bold={one.bold} backgroundColor={background}>
      {one.text}
    </Text>
  )
}

function headLine(ctx: DeskContext, one: Card, inner: number, background?: string) {
  const { Text } = ctx.ui
  const lead = segLength(one.lead)
  const meta = padLeft(one.meta, Math.min(META_WIDTH, Math.max(0, inner - lead - TITLE_MIN - 1)))
  const room = Math.max(1, inner - lead - segLength(meta) - (meta.length > 0 ? 1 : 0))

  return (
    <Text backgroundColor={background}>
      {one.lead.map(part => seg(ctx, part, background))}
      <Text backgroundColor={background}>{clip(one.title, room).padEnd(room)}</Text>
      {meta.length > 0 && <Text backgroundColor={background}> </Text>}
      {meta.map(part => seg(ctx, part, background))}
    </Text>
  )
}

const foldKey = (ctx: DeskContext, title: string): string => `${ctx.state.tab}:${title}`

export const isFolded = (ctx: DeskContext, title: string): boolean => ctx.state.folded.includes(foldKey(ctx, title))

export function group($: EngineInterface, ctx: DeskContext, title: string, count: number, color: string | undefined, isFirst: boolean, hint = '') {
  const { Box, Button, Text } = ctx.ui
  const key = foldKey(ctx, title)
  const folded = ctx.state.folded.includes(key)

  return (
    <Box marginTop={isFirst ? 0 : 1} flexDirection="row" gap={2}>
      <Button key={`fold:${title}`} plain hover={hover(`fold:${title}`)} onPress={() => setDesk($, { folded: folded ? ctx.state.folded.filter(one => one !== key) : [...ctx.state.folded, key] })}>
        <Text bold color={color}>{`${folded ? '▸' : '▾'} ${title} · ${count}`}</Text>
      </Button>
      {hint !== '' && <Text color={COLOR.dim}>{hint}</Text>}
    </Box>
  )
}

export function card(ctx: DeskContext, one: Card, isCursor: boolean, onPress: () => unknown) {
  const { Box, Button, Text } = ctx.ui
  const inner = ctx.width - 4
  const background = isCursor ? COLOR.card : undefined
  const button = (
    <Button key={one.id} plain hover={hover(one.id)} onPress={onPress}>
      {headLine(ctx, one, inner - (one.trailWidth === undefined ? 0 : one.trailWidth + 1), background)}
    </Button>
  )
  if (!isCursor) {
    return (
      <Box marginLeft={2} flexDirection="row" gap={1} hover={{ scope: hover(one.id).scope, backgroundColor: COLOR.card }}>
        {button}
        {one.trail}
      </Box>
    )
  }
  const side = one.side ?? []
  const sideWidth = Math.max(0, ...side.map(action => [...action.label].length))
  const body = side.length > 0 ? inner - sideWidth - 1 : inner
  const actionButton = (action: Action) => (
    <Button key={`${one.id}:${action.id}`} plain hover={hover(`${one.id}:${action.id}`, 'suggestion')} onPress={action.onPress}>
      {action.kind === 'fill' ? (
        <Text backgroundColor={action.color ?? COLOR.blue} color={COLOR.ink} bold>{` ${action.label} `}</Text>
      ) : action.kind === 'outline' ? (
        <Text backgroundColor={COLOR.pane} color={action.color ?? COLOR.blue}>{` ${action.label} `}</Text>
      ) : (
        <Text backgroundColor={COLOR.card} color={action.color ?? COLOR.blue} underline={action.kind === 'link'}>{action.label}</Text>
      )}
    </Button>
  )

  return (
    <Box flexDirection="column" width={ctx.width} borderStyle="round" borderColor={COLOR.blue} backgroundColor={COLOR.card} paddingX={1}>
      <Box flexDirection="row" gap={1}>
        {button}
        {one.trail}
      </Box>
      <Box flexDirection="row" gap={1}>
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          {one.lines.map(line => (
            <Text backgroundColor={COLOR.card}>{clipSegs(line, body).map(part => seg(ctx, part, COLOR.card))}</Text>
          ))}
          {one.panel}
        </Box>
        {side.length > 0 && (
          <Box flexDirection="column" width={sideWidth} flexShrink={0} alignItems="flex-end">
            {side.map(action => actionButton(action))}
          </Box>
        )}
      </Box>
      {one.actions !== undefined && one.actions.length > 0 ? (
        <Box flexDirection="row" gap={one.actions.some(action => action.kind !== undefined) ? 1 : 2} flexWrap="wrap" marginTop={one.panel === undefined ? 0 : 1}>
          {one.actions.map(action => actionButton(action))}
        </Box>
      ) : (
        one.hint !== undefined && <Text backgroundColor={COLOR.card} color={COLOR.dim}>{clip(one.hint, inner)}</Text>
      )}
      {one.below}
    </Box>
  )
}

export function keyDefs($: EngineInterface, entries: Entry[], current: string | undefined, extra: KeyDef[], onNext: () => unknown, onTab: () => unknown): KeyDef[] {
  const at = Math.max(0, entries.findIndex(one => one.id === current))
  const step = (by: number) => () => setDesk($, { cursor: entries[(at + by + entries.length) % entries.length]!.id })
  const move: KeyDef[] =
    entries.length === 0
      ? []
      : [
          { id: 'down', hotkey: 'j', label: '↓', onPress: step(1) },
          { id: 'up', hotkey: 'u', label: '↑', onPress: step(-1) },
          { id: 'open-row', hotkey: 'o', label: 'open', onPress: () => entries[at]!.open() },
        ]

  return [...move, { id: 'next-tab', hotkey: ']', label: 'tab', onPress: onTab }, { id: 'next-project', hotkey: 'n', label: 'project', onPress: onNext }, ...extra]
}

export function keyRows(defs: KeyDef[], width: number): number {
  let rows = 1
  let used = -2
  for (const one of defs) {
    const size = [...`${one.hotkey}: ${one.label}`].length
    if (used + 2 + size > width && used > 0) {
      rows += 1
      used = size
    } else {
      used += 2 + size
    }
  }

  return rows
}

export function keyLine(ctx: DeskContext, defs: KeyDef[]) {
  const { Box, Button, Text } = ctx.ui

  return (
    <Box flexDirection="row" columnGap={2} flexWrap="wrap">
        {defs.map(one => (
          <Button key={one.id} plain hotkey={one.hotkey} hover={hover(one.id)} onPress={one.onPress}>
            <Text color={COLOR.dim}>{one.label}</Text>
          </Button>
        ))}
    </Box>
  )
}
