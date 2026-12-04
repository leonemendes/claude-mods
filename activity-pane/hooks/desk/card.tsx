import type { EngineInterface } from 'claude-code'

import { hover } from '../sessions'

import { setDesk } from './state'
import { COLOR, clip, clipSegs, padLeft, segLength } from './ui'
import type { DeskContext, Seg } from './ui'

export type Entry = { id: string; open: () => unknown }
export type Action = { id: string; label: string; color?: string; onPress: () => unknown }
export type Card = { id: string; lead: Seg[]; title: string; meta: Seg[]; lines: Seg[][]; hint?: string; actions?: Action[]; side?: Action[]; below?: unknown; trail?: unknown; trailWidth?: number }
export type KeyDef = { id: string; hotkey: string; label: string; onPress: () => unknown }

export type Tab = { body: unknown; entries: Entry[]; extra?: KeyDef[] }

const META_WIDTH = 18
const TITLE_MIN = 8
const SIDE_WIDTH = 16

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

export function group(ctx: DeskContext, title: string, count: number, color: string | undefined, isFirst: boolean, hint = '') {
  const { Box, Text } = ctx.ui

  return (
    <Box marginTop={isFirst ? 0 : 1} flexDirection="row" gap={2}>
      <Text bold color={color}>{`${title} · ${count}`}</Text>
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
  const body = side.length > 0 ? inner - SIDE_WIDTH - 1 : inner
  const actionButton = (action: Action) => (
    <Button key={`${one.id}:${action.id}`} plain hover={hover(`${one.id}:${action.id}`, 'suggestion')} onPress={action.onPress}>
      <Text backgroundColor={COLOR.card} color={action.color ?? COLOR.blue}>{action.label}</Text>
    </Button>
  )

  return (
    <Box flexDirection="column" width={ctx.width} borderStyle="round" borderColor={COLOR.cardBorder} backgroundColor={COLOR.card} paddingX={1}>
      <Box flexDirection="row" gap={1}>
        {button}
        {one.trail}
      </Box>
      <Box flexDirection="row" gap={1}>
        <Box flexDirection="column" flexGrow={1} flexShrink={1}>
          {one.lines.map(line => (
            <Text backgroundColor={COLOR.card}>{clipSegs(line, body).map(part => seg(ctx, part, COLOR.card))}</Text>
          ))}
          {one.actions !== undefined && one.actions.length > 0 ? (
            <Box flexDirection="row" gap={2} flexWrap="wrap">
              {one.actions.map(action => actionButton(action))}
            </Box>
          ) : (
            one.hint !== undefined && <Text backgroundColor={COLOR.card} color={COLOR.dim}>{clip(one.hint, body)}</Text>
          )}
        </Box>
        {side.length > 0 && (
          <Box flexDirection="column" width={SIDE_WIDTH} flexShrink={0} alignItems="flex-end">
            {side.map(action => actionButton(action))}
          </Box>
        )}
      </Box>
      {one.below}
    </Box>
  )
}

export function keyLine($: EngineInterface, ctx: DeskContext, entries: Entry[], current: string | undefined, extra: KeyDef[], onNext: () => unknown, onTab: () => unknown) {
  const { Box, Button, Text } = ctx.ui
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
  const defs: KeyDef[] = [...move, { id: 'next-tab', hotkey: ']', label: 'tab', onPress: onTab }, { id: 'next-project', hotkey: 'n', label: 'project', onPress: onNext }, ...extra]

  return (
    <Box flexDirection="column">
      <Text color={COLOR.border}>{'─'.repeat(ctx.width)}</Text>
      <Box flexDirection="row" gap={2} flexWrap="wrap">
        {defs.map(one => (
          <Button key={one.id} plain hotkey={one.hotkey} hover={hover(one.id)} onPress={one.onPress}>
            <Text color={COLOR.dim}>{one.label}</Text>
          </Button>
        ))}
      </Box>
    </Box>
  )
}
