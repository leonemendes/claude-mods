import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren, RenderElement, RenderInput, SessionContextBreakdown } from 'claude-code'

import type { Agent } from '../types'

import { hash } from './blocks'
import { eventDay, eventTime, upcomingMeetings } from './agenda'
import { ANCHOR, hasAnchor, slotLeft } from './footer'

const PANE = 'sessions'
const TITLE = 'Sessions'
const REFRESH_MS = 30_000
const FRESH_MS = 25_000
const PICK_HOLD_MS = 15_000
const ID = /^[0-9a-f]{8}$/
const MODELS = ['opus', 'sonnet', 'haiku', 'fable']
const EFFORTS = ['low', 'medium', 'high', 'xhigh']
const GROUPS = [
  { state: 'blocked', icon: '?', color: 'warning', title: 'Waiting for you' },
  { state: 'working', icon: '▶', color: 'success', title: 'Working' },
  { state: 'done', icon: '✓', color: 'success', title: 'Done' },
]
const ROW_KEYS = ['model', 'effort', 'sessions', 'ctx', 'calendar']
const ACTIONS_WIDTH = '⧉ ✗ stop?'.length
const AGE_WIDTH = 'opened'.length

const agents = atom({ plugin: 'activity-pane', key: 'agents' } as const, [])
const pendingStop = atom({ plugin: 'activity-pane', key: 'pendingStop' } as const, null)
const openPopup = atom({ plugin: 'activity-pane', key: 'openPopup' } as const, null)
const isDoneShown = atom({ plugin: 'activity-pane', key: 'isDoneShown' } as const, false)
const picked = atom({ plugin: 'activity-pane', key: 'picked' } as const, null)
const turnEffort = atom({ plugin: 'activity-pane', key: 'turnEffort' } as const, null)

export function readAgents($: EngineInterface): Promise<Agent[]> {
  return read($, agents)
}

export function readPendingStop($: EngineInterface): Promise<string | null> {
  return read($, pendingStop)
}

export const hover = (key: string, color = 'suggestion') => ({ scope: `h${hash(key)}`, color, bold: true, inverse: false }) as const

type Segment = { top: number; col: number; keys: string[]; text?: string; columns?: number }

function cachePath($: EngineInterface): string {
  return `${$.plugin.root}/../../cache`
}

export async function loadAgents($: EngineInterface, isForced = false): Promise<void> {
  const path = `${cachePath($)}/agents.json`
  if (!isForced) {
    let cached: { at: number; agents: Agent[] } | null = null
    try {
      cached = JSON.parse(await $.fs.read(path))
    } catch {
      cached = null
    }
    if (cached && Date.now() - cached.at < FRESH_MS) {
      await update($, agents, () => cached.agents)
      return
    }
  }
  try {
    const ran = await $.process.run(['/bin/zsh', '-lc', 'claude agents --json'], { timeoutMs: 30_000 })
    if (ran.exitCode !== 0) return
    const list = await Promise.all((JSON.parse(ran.stdout) as Agent[]).map(one => withActivity($, one)))
    await update($, agents, () => list)
    await $.fs.write(path, JSON.stringify({ at: Date.now(), agents: list }))
  } catch {
    return
  }
}

async function layout($: EngineInterface): Promise<Segment[]> {
  try {
    const text = await $.fs.read(`${cachePath($)}/footer-layout/${await $.session.id()}.json`)
    const parsed = JSON.parse(text)
    const columns = typeof parsed.columns === "number" ? parsed.columns : undefined
    return (parsed.rows as Segment[]).filter(row => row.text && ROW_KEYS.includes(row.keys[0]!)).map(row => ({ ...row, columns }))
  } catch {
    return []
  }
}

const POPUPS: Record<string, { id: string; title: string; rows?: number }> = {
  sessions: { id: PANE, title: TITLE },
  model: { id: 'model', title: 'Model', rows: 3 },
  ctx: { id: 'context', title: 'Context', rows: 14 },
  calendar: { id: 'calendar', title: 'Calendar', rows: 12 },
}

async function shownPane($: EngineInterface): Promise<string | undefined> {
  return (await $.ui.panes().catch(() => [])).find(one => one.isShown)?.id
}

export async function closeOthers($: EngineInterface, id: string): Promise<void> {
  for (const one of await $.ui.panes().catch(() => [])) {
    if (one.id !== id) {
      await $.ui.close({ id: one.id })
      await popupClosed($, one.id)
    }
  }
}

async function togglePopup($: EngineInterface, key: string): Promise<void> {
  const popup = POPUPS[key]
  if (!popup) return
  if ((await shownPane($)) === popup.id) {
    await $.ui.close({ id: popup.id })
    await popupClosed($, popup.id)
    return
  }
  await closeOthers($, popup.id)
  await update($, pendingStop, () => null)
  await $.ui.open({ id: popup.id, title: popup.title, focus: true, closeOnEscape: true, ...(popup.rows ? { rows: popup.rows } : {}) })
  await update($, openPopup, () => popup.id)
  if (key === 'sessions') void loadAgents($, true)
}

async function runSlash($: EngineInterface, command: string, args: string, pick: { model?: string; effort?: string }): Promise<void> {
  try {
    await $.command.run({ command, args })
    await update($, picked, old => ({ ...(old !== null && Date.now() - old.at < PICK_HOLD_MS ? old : {}), ...pick, at: Date.now() }))
  } catch (error) {
    $.ui.toast(`/${command} ${args} failed: ${String(error)}`)
  }
}

export async function stopSession($: EngineInterface, id: string, done?: string): Promise<void> {
  if (!ID.test(id)) return
  try {
    const ran = await $.process.run(['/bin/zsh', '-lc', 'claude stop "$1"', 'zsh', id], { timeoutMs: 60_000 })
    const said = (ran.stdout || ran.stderr).trim().split('\n')[0] ?? ''
    $.ui.toast(ran.exitCode === 0 ? done ?? (said || `Stopped ${id}`) : `claude stop ${id}: ${said || `exit ${ran.exitCode}`}`)
  } catch (error) {
    $.ui.toast(`claude stop ${id}: ${String(error)}`)
  }
  await update($, pendingStop, () => null)
  await loadAgents($, true)
}

export async function clearStop($: EngineInterface): Promise<void> {
  if ((await read($, pendingStop)) !== null) await update($, pendingStop, () => null)
}

export async function pressStop($: EngineInterface, one: Agent): Promise<void> {
  if ((await read($, pendingStop)) === one.id) {
    await stopSession($, one.id)
  } else {
    await update($, pendingStop, () => one.id)
  }
}

export async function copyAttach($: EngineInterface, id: string, surface: Parameters<EngineInterface['ui']['copy']>[0]['surface']): Promise<void> {
  const copied = await $.ui.copy({ text: `claude attach ${id}`, surface })
  $.ui.toast(copied.isCopied ? `Copied: claude attach ${id}` : 'Could not copy')
}

export function age(startedAt: number, now: number): string {
  const minutes = Math.floor((now - startedAt) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)}h`
  return `${Math.floor(minutes / 1440)}d`
}

function clip(text: string, width: number): string {
  return text.length > width ? text.slice(0, Math.max(1, width - 1)) + '…' : text
}

export async function startSessions($: EngineInterface): Promise<void> {
  await $.command.register({ name: 'sessions', description: 'Open the Sessions pane: your background sessions, grouped by state' })
  void loadAgents($)
  $.clock.every(REFRESH_MS, () => loadAgents($))
}

export async function withRowButtons<T extends RenderChildren>($: EngineInterface, e: RenderInput<"SessionMode">, line: T): Promise<T> {
  const columns = e.viewport?.columns
  if (e.surface !== "terminal" || columns === undefined) return line
  const segments = await layout($)
  if (segments.length === 0) return line
  const { Box, Button, Text } = $.ui.resolve(e)
  const shown = await read($, openPopup)
  const menu = Object.keys(POPUPS).find(key => POPUPS[key]!.id === shown)

  return (
    <Box>
      {line}
      {hasAnchor(line) ? [] : [<Box key={ANCHOR} width={1} height={1} />]}
      {segments.map(one => (
        <Box position="absolute" top={one.top} left={slotLeft(one, columns, e.props.modes)} width={[...one.text!].length}>
          <Button key={`row:${one.keys[0]}`} plain hover={hover(`row:${one.keys[0]}`)} onPress={() => pressRow($, one.keys[0]!)}>
            <Text bold={menu === one.keys[0]} color={menu === one.keys[0] ? 'suggestion' : undefined}>
              {one.keys[0] === 'model' && one.text!.includes(' · ') ? [<Text bold>{one.text!.split(' · ')[0]}</Text>, <Text dimColor> · </Text>, one.text!.split(' · ').slice(1).join(' · ')] : one.text}
            </Text>
          </Button>
        </Box>
      ))}
    </Box>
  ) as unknown as T
}

async function pressRow($: EngineInterface, key: string): Promise<void> {
  await togglePopup($, key)
}

export async function choose($: EngineInterface, kind: 'model' | 'effort', value: string): Promise<void> {
  await runSlash($, kind, value, { [kind]: value })
}

type Choices = { model: string | undefined; effort: string | undefined }

export async function choices($: EngineInterface): Promise<Choices> {
  const pick = await read($, picked)
  const modelId = (await $.session.model().catch(() => '')).toLowerCase()
  const shownEffort = (await layout($)).find(one => one.keys[0] === 'model')?.text?.split(' · ')[1]
  const isPickFresh = pick !== null && Date.now() - pick.at < PICK_HOLD_MS

  return {
    model: (isPickFresh && pick.model) || MODELS.find(one => modelId.includes(one)),
    effort: (isPickFresh && pick.effort) || (await read($, turnEffort)) || shownEffort,
  }
}

export function sessions(on: Parameters<Register>[0]): void {
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined && typeof e.effort === 'string') void update($, turnEffort, () => e.effort as string)
    return yield* next(e)
  })

  on('command.run', { command: 'sessions' }, async $ => {
    await togglePopup($, 'sessions')

    return { text: 'Sessions pane toggled.' }
  })

  on('ui.render', { component: 'Pane', requestId: 'model' }, async ($, e) => choicePane($, e))
  on('ui.render', { component: 'Pane', requestId: 'calendar' }, async ($, e) => calendarPane($, e))

  on('ui.render', { component: 'Pane', requestId: 'context' }, async ($, e) => {
    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    const width = Math.max(20, e.props.bodyColumns)
    const breakdown = await $.session.usage({ breakdown: 'summary', columns: width }).then(usage => usage.context.breakdown, () => undefined)
    const view = contextGrid(breakdown)
    const gridWidth = view.rows[0] ? view.rows[0].length * 2 + 2 : 0
    const height = Math.max(view.rows.length, view.legend.length)

    return titled(
      ui,
      'Context',
      width,
      <Box flexDirection="column" marginTop={1}>
        {Array.from({ length: height }, (_, i) => (
          <Box flexDirection="row">
            <Box width={gridWidth} flexShrink={0}>
              <Text>
                {(view.rows[i] ?? []).map(square => (
                  <Text color={square.color}>{`${square.text} `}</Text>
                ))}
              </Text>
            </Box>
            {view.legend[i] && (
              <Text dimColor={view.legend[i]!.isDim}>
                <Text color={view.legend[i]!.icon.color}>{`${view.legend[i]!.icon.text} `}</Text>
                {view.legend[i]!.text}
              </Text>
            )}
          </Box>
        ))}
      </Box>,
      view.title,
    )
  })

  on("ui.render", { component: "Pane", requestId: PANE }, async ($, e) => titled($.ui.resolve(e), TITLE, e.props.bodyColumns, await (async () => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const list = await read($, agents)
    const pending = await read($, pendingStop)
    const isDoneOpen = await read($, isDoneShown)
    const me = await $.session.id()
    const width = Math.max(30, e.props.bodyColumns)
    const now = Date.now()
    const nameRoom = Math.max(10, width - 3 - 2 * (AGE_WIDTH + 1) - ACTIONS_WIDTH)

    const row = (one: Agent) => {
      const isMe = one.sessionId === me
      return (
        <Box flexDirection="row">
          <Text>{`  ${clip(one.name, nameRoom).padEnd(nameRoom)} `}</Text>
          <Text>{`${(one.activeAt === undefined ? '–' : age(one.activeAt, now)).padStart(AGE_WIDTH)} `}</Text>
          <Text dimColor>{`${age(one.startedAt, now).padStart(AGE_WIDTH)} `}</Text>
          <Box width={ACTIONS_WIDTH} flexShrink={0} flexDirection="row" justifyContent="flex-end" gap={1}>
            {isMe ? (
              <Text dimColor>this one</Text>
            ) : (
              [
                <Button key={`attach:${one.id}`} plain hover={hover(`attach:${one.id}`, 'claude')} label="⧉" onPress={() => copyAttach($, one.id, e.surface)} />,
                <Button key={`stop:${one.id}`} plain hover={hover(`stop:${one.id}`, 'error')} onPress={() => pressStop($, one)}>
                  <Text color="error" hover={hover(`stop:${one.id}`, 'error')}>
                    {pending === one.id ? '✗ stop?' : '✗'}
                  </Text>
                </Button>,
              ]
            )}
          </Box>
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        {list.length === 0 && <Text dimColor>No background sessions.</Text>}
        {list.length > 0 && <Text dimColor>{`${' '.repeat(nameRoom + 3)}${'active'.padStart(AGE_WIDTH)} ${'opened'.padStart(AGE_WIDTH)}`}</Text>}
        {GROUPS.map(group => {
          const members = list
            .filter(one => (group.state === 'done' ? !['blocked', 'working'].includes(one.state) : one.state === group.state))
            .sort((a, b) => (group.state === 'done' ? (b.activeAt ?? b.startedAt) - (a.activeAt ?? a.startedAt) : 0))
          if (members.length === 0) return null
          const isFolded = group.state === 'done' && !isDoneOpen
          const header = (
            <Text>
              <Text color={group.color} bold>{group.icon}</Text> <Text bold>{group.title}</Text> <Text dimColor>{String(members.length)}</Text>
              {group.state === 'done' ? (isFolded ? ' ›' : ' ⌄') : ''}
            </Text>
          )
          return (
            <Box flexDirection="column">
              {group.state === 'done' ? (
                <Button key="done-toggle" plain hover={hover("done-toggle")} onPress={() => update($, isDoneShown, open => !open)}>
                  <Text color={group.color} bold>{group.icon}</Text> {group.title} {String(members.length)}{isFolded ? ' ›' : ' ⌄'}
                </Button>
              ) : (
                header
              )}
              {!isFolded && members.map(row)}
            </Box>
          )
        })}
      </Box>
    )
  })()))
}

type Piece = { text: string; color?: string }

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 === 0 ? 0 : 1)}m`
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k`
  return String(n)
}

export type ContextGrid = { title: string; rows: Piece[][]; legend: { icon: Piece; text: string; isDim: boolean }[] }

const isBuffer = (one: { kind?: string; categoryName?: string; name?: string }) => one.kind === 'buffer' || /buffer/i.test(one.categoryName ?? one.name ?? '')
const isFree = (one: { kind?: string; categoryName?: string; name?: string }) => one.kind === 'free' || (one.categoryName ?? one.name) === 'Free space'

export function squareGlyph(square: { isFilled: boolean; squareFullness: number; categoryName: string }): string {
  if (isBuffer(square)) return '⛝'
  if (isFree(square) || !square.isFilled) return '⛶'
  return square.squareFullness < 0.7 ? '⛀' : '⛁'
}

export function contextGrid(breakdown: SessionContextBreakdown | undefined): ContextGrid {
  if (!breakdown || breakdown.maxTokens <= 0) return { title: 'Context breakdown not available yet', rows: [], legend: [] }
  const window = breakdown.rawMaxTokens || breakdown.maxTokens
  const share = (tokens: number) => `${((tokens / window) * 100).toFixed(1)}%`

  return {
    title: `${breakdown.modelLabel ?? breakdown.model} · ${formatTokens(breakdown.totalTokens)}/${formatTokens(window)} tokens (${Math.round(breakdown.percentage)}%)`,
    rows: breakdown.gridRows.map(row => row.map(square => ({ text: squareGlyph(square), color: square.color }))),
    legend: breakdown.categories
      .filter(one => one.tokens > 0)
      .map(one => ({
        icon: { text: isBuffer(one) ? '⛝' : isFree(one) ? '⛶' : '⛁', color: one.color },
        text: `${one.name}: ${formatTokens(one.tokens)} tokens (${share(one.tokens)})`,
        isDim: one.isDeferred,
      })),
  }
}

async function choicePane($: EngineInterface, e: RenderInput<'Pane'>) {
  const ui = $.ui.resolve(e)
  const { Box, Button, Text } = ui
  const current = await choices($)
  const row = (kind: 'model' | 'effort', options: string[]) => (
    <Box flexDirection="row" gap={2}>
      <Text dimColor>{kind.padEnd(6)}</Text>
      {options.map(one => (
        <Button key={`${kind}:${one}`} plain hover={hover(`${kind}:${one}`)} onPress={() => choose($, kind, one)}>
          {one === current[kind] ? <Text bold color="claude">{`[${one}]`}</Text> : one}
        </Button>
      ))}
    </Box>
  )

  return titled(ui, 'Model', e.props.bodyColumns, (
    <Box flexDirection="column">
      {row('model', MODELS)}
      {row('effort', EFFORTS)}
    </Box>
  ))
}

export function titleRule(title: string, width: number, subtitle = ''): string {
  const label = [title.toLowerCase().split('').join(' '), ...(subtitle ? [subtitle] : [])].join(' · ')
  const side = Math.max(0, width - 1 - label.length - 2)
  const left = Math.floor(side / 2)
  return `${'─'.repeat(left)} ${label} ${'─'.repeat(side - left)}`
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function titled(ui: { Box: any; Text: any }, title: string, width: number, body: unknown, subtitle = ''): RenderElement {
  const { Box, Text } = ui

  return (
    <Box flexDirection="column">
      <Text dimColor>{titleRule(title, width, subtitle)}</Text>
      {body}
    </Box>
  )
}

export async function popupClosed($: EngineInterface, id: string): Promise<void> {
  if ((await read($, openPopup)) === id) await update($, openPopup, () => null)
  if (id === PANE) await update($, pendingStop, () => null)
}

export const OWN_PANES = new Set(['activity', 'prs', 'desk', ...Object.values(POPUPS).map(one => one.id)])

// Another mod opened a pane: close ours, so its pane takes our place instead of a tab.
export async function yieldToOtherPane($: EngineInterface, id: string): Promise<void> {
  if (OWN_PANES.has(id)) return
  for (const one of await $.ui.panes().catch(() => [])) {
    await $.ui.close({ id: one.id })
    await popupClosed($, one.id)
  }
}

const openEvents = atom({ plugin: 'activity-pane', key: 'openEvents' } as const, [])

async function toggleEvent($: EngineInterface, id: string): Promise<void> {
  await update($, openEvents, list => (list.includes(id) ? list.filter(one => one !== id) : [...list, id]))
}

async function calendarPane($: EngineInterface, e: RenderInput<'Pane'>) {
  const ui = $.ui.resolve(e)
  const { Box, Button, Link, Text } = ui
  const { meetings, error } = await upcomingMeetings($)
  const open = await read($, openEvents)
  const width = Math.max(20, e.props.bodyColumns)
  const at = Date.now()
  const days: { label: string; items: typeof meetings }[] = []
  for (const meeting of meetings) {
    const label = eventDay(meeting.start, at)
    if (days.at(-1)?.label === label) days.at(-1)!.items.push(meeting)
    else days.push({ label, items: [meeting] })
  }

  const body =
    meetings.length === 0 ? (
      <Text dimColor>{error ? `Calendar unavailable: ${error}` : 'No upcoming meetings.'}</Text>
    ) : (
      <Box flexDirection="column">
        {days.map((day, d) => (
          <Box flexDirection="column" marginTop={d > 0 ? 1 : 0}>
            <Text bold>{day.label}</Text>
            {day.items.map(meeting => {
              const key = `ev:${hash(meeting.id)}`
              const isOpen = open.includes(meeting.id)
              return (
                <Box flexDirection="column">
                  <Box flexDirection="row">
                    <Button key={key} plain hover={hover(key)} onPress={() => toggleEvent($, meeting.id)}>
                      <Text dimColor>{isOpen ? '▾ ' : '▸ '}</Text>
                      <Text>{`${eventTime(meeting)}  `}</Text>
                      <Text bold={isOpen}>{clip(meeting.title, width - 24)}</Text>
                    </Button>
                    <Box flexGrow={1} />
                    {meeting.url !== null && <Link href={meeting.url} label="join ›" />}
                  </Box>
                  {isOpen && (
                    <Box flexDirection="column" marginLeft={2} marginBottom={1}>
                      {meeting.location !== undefined && <Text dimColor>{`⌖ ${meeting.location}`}</Text>}
                      {(meeting.description ?? 'No description.').split('\n').map(line => (
                        <Text dimColor>{line === '' ? ' ' : line}</Text>
                      ))}
                    </Box>
                  )}
                </Box>
              )
            })}
          </Box>
        ))}
      </Box>
    )

  return titled(ui, 'Calendar', e.props.bodyColumns, body)
}

// A background session's job file changes with its state, so its updatedAt is when it was last active.
async function withActivity($: EngineInterface, one: Agent): Promise<Agent> {
  if (!ID.test(one.id)) return one
  try {
    const state = JSON.parse(await $.fs.read(`${$.plugin.root}/../../jobs/${one.id}/state.json`)) as { updatedAt?: string }
    const at = Date.parse(state.updatedAt ?? '')
    return Number.isFinite(at) ? { ...one, activeAt: at } : one
  } catch {
    return one
  }
}
