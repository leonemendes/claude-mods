import type { EngineInterface, Register, RenderChildren } from 'claude-code'
import { atom, read, update } from 'claude-code'

import type { Sections, Step, StepStatus, Summary } from '../types'

const PANE = 'session-compass'
const STATUSES: readonly StepStatus[] = ['done', 'doing', 'todo']
const ACCENT = 'suggestion'
const DONE = 'success'
const ASK = 'warning'
const WORKING = 'claude'
const NEXT = 'merged'
const PANE_BAR_CELLS = 28
const CARD_BAR_CELLS = 16
const LABEL_COLUMNS = 11
const TWO_COLUMN_MIN = 100
const LARGEST = { rows: 1000, columns: 1000 }
const FOOTER_GAP = 1

const summary = atom({ plugin: 'session-compass', key: 'summary' } as const, null, { shape: 'summary-2' })
const sections = atom(
  { plugin: 'session-compass', key: 'sections' } as const,
  { done: false, decisions: false, parked: false },
  { shape: 'sections-3' },
)
const turn = atom({ plugin: 'session-compass', key: 'turn' } as const, 0)
// Main-loop turns started from a prompt, how many of them had ended with an answer when the
// last answered turn ended, and how many the stored summary covers. Counting at turn.start, not
// at Enter, keeps a prompt queued behind a running turn out of that turn's summary.
const prompts = atom({ plugin: 'session-compass', key: 'prompts' } as const, 0)
const answeredPrompts = atom({ plugin: 'session-compass', key: 'answeredPrompts' } as const, 0)
const coveredPrompts = atom({ plugin: 'session-compass', key: 'coveredPrompts' } as const, 0)
// The fork replays the last request, not its reply, so the turn's answer goes in the prompt.
const lastAnswer = atom({ plugin: 'session-compass', key: 'lastAnswer' } as const, '')
// Steps the user checked by hand, by stepKey; a refresh keeps them done.
const checked = atom({ plugin: 'session-compass', key: 'checked' } as const, {})
// Keeps the end of a long answer, where its questions usually are; summarize it if that misses too much.
const ANSWER_CHARS = 4000

const SUMMARY_PROMPT = `Summarize where this session stands. Reply with JSON only, no prose, in this shape:
{"title": string, "objective": string, "doneWhen": string, "steps": [{"text": string, "status": "done"|"doing"|"todo"}], "decisions": string[], "questions": string[], "parked": string[], "lastTurn": string}

Rules:
- title: the objective in 2 to 4 words, like a project name.
- objective: the user's current main goal in one short sentence (max 12 words).
- doneWhen: how the user will know the objective is met, one sentence, or "" if unclear.
- steps: 3 to 7 steps toward the objective, each under 8 words. Exactly one "doing" unless all are done.
- decisions: choices already made in this session, under 10 words each, max 4.
- questions: open questions still waiting on the user, max 3.
- parked: side tasks raised but set aside, max 3.
- lastTurn: what the last turn achieved, under 15 words.
Keep wording stable when nothing changed.`

let inflight: Promise<void> | null = null
let isPending = false
// Bumped when the conversation changes, so a fork started before a /clear does not write its old summary after it.
let generation = 0

// The card round-trips through one line per field, so a newline inside a field would split it.
function _text(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
}

function _strings(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string')
    .slice(0, limit)
    .map(_text)
}

function _steps(value: unknown): Step[] {
  if (!Array.isArray(value)) return []
  return value
    .filter(
      (item): item is { text: string; status: StepStatus } =>
        typeof item?.text === 'string' && STATUSES.includes(item?.status),
    )
    .map((item) => ({ text: _text(item.text), status: item.status }))
    .slice(0, 7)
}

function _doneCount(steps: Step[]): number {
  return steps.filter((step) => step.status === 'done').length
}

function _isComplete(steps: Step[]): boolean {
  return steps.length > 0 && _doneCount(steps) === steps.length
}

function _current(steps: Step[]): string {
  return steps.find((step) => step.status === 'doing')?.text ?? steps.find((step) => step.status === 'todo')?.text ?? ''
}

function _next(steps: Step[]): string {
  const doing = steps.findIndex((step) => step.status === 'doing')
  const start = doing !== -1 ? doing : steps.findIndex((step) => step.status === 'todo')
  if (start === -1) return ''
  return steps.slice(start + 1).find((step) => step.status === 'todo')?.text ?? ''
}

function _status(steps: Step[]): string {
  if (_isComplete(steps)) return 'all steps done'
  return _current(steps)
}

function _progressText(steps: Step[]): string {
  if (steps.length === 0) return ''
  const done = _doneCount(steps)
  return `${'●'.repeat(done)}${'○'.repeat(steps.length - done)} ${done}/${steps.length}`
}

async function _forkOnce($: EngineInterface): Promise<void> {
  // Capture before any await, so a /clear during the reads below still discards this fork.
  const started = generation
  const previous = await read($, summary)
  const turnNumber = await read($, turn)
  const seenPrompts = await read($, answeredPrompts)
  const answer = await read($, lastAnswer)
  const marks = await read($, checked)
  const marked = previous === null ? [] : previous.steps.filter((step) => marks[stepKey(step.text)]).map((step) => step.text)
  let prompt = SUMMARY_PROMPT
  if (answer !== '') prompt += `\n\nYour last reply in this session:\n${answer.slice(-ANSWER_CHARS)}`
  if (previous !== null) prompt += `\n\nPrevious summary:\n${JSON.stringify(previous)}`
  if (marked.length > 0) prompt += `\n\nThe user checked these steps as done by hand; keep them done with the same wording:\n${marked.map((text) => `- ${text}`).join('\n')}`
  const reply = await $.model.fork({ prompt })
  if (!reply.isAnswered || started !== generation) return
  const parsed = parseSummary(reply.text, turnNumber)
  if (parsed === null) return
  const next = { ...parsed, steps: applyChecks(parsed.steps, await read($, checked)) }
  await _syncFooter($, next)
  await update($, summary, () => next)
  await update($, coveredPrompts, () => seenPrompts)
}

async function _forkUntilSettled($: EngineInterface): Promise<void> {
  try {
    do {
      isPending = false
      // A failed fork must not drop the run a later turn queued.
      await _forkOnce($).catch(() => undefined)
    } while (isPending)
  } finally {
    inflight = null
  }
}

// One fork at a time. A call while a chain runs queues one more run in that chain.
function refresh($: EngineInterface): Promise<void> {
  if (inflight !== null) {
    isPending = true
    return inflight
  }
  inflight = _forkUntilSettled($)
  return inflight
}

async function _reset($: EngineInterface): Promise<void> {
  generation += 1
  isPending = false
  await update($, summary, () => null)
  await update($, turn, () => 0)
  await update($, prompts, () => 0)
  await update($, answeredPrompts, () => 0)
  await update($, coveredPrompts, () => 0)
  await update($, lastAnswer, () => '')
  await update($, checked, () => ({}))
  await _syncFooter($)
}

export function stepKey(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim()
}

// Steps the user ticked stay done; if that leaves none in progress, the first open one becomes current.
export function applyChecks(steps: Step[], marks: Record<string, boolean>): Step[] {
  const next = steps.map((step) => (marks[stepKey(step.text)] ? { ...step, status: 'done' as const } : step))
  if (!next.some((step) => step.status === 'doing')) {
    const open = next.findIndex((step) => step.status === 'todo')
    if (open !== -1) next[open] = { ...next[open]!, status: 'doing' }
  }
  return next
}

async function _toggleStep($: EngineInterface, text: string): Promise<void> {
  const value = await read($, summary)
  const step = value?.steps.find((one) => one.text === text)
  if (!value || !step) return
  const isTicking = step.status !== 'done'
  const marks = { ...(await read($, checked)) }
  delete marks[stepKey(text)]
  if (isTicking) marks[stepKey(text)] = true
  await update($, checked, () => marks)
  const steps = isTicking ? value.steps : value.steps.map((one) => (one.text === text ? { ...one, status: 'todo' as const } : one))
  const next = { ...value, steps: applyChecks(steps, marks) }
  await _syncFooter($, next)
  await update($, summary, () => next)
}

// The fork's reply is model output: take the outermost {...} and drop it if it is not valid JSON.
export function parseSummary(text: string, turnNumber: number): Summary | null {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  const objective = _text(raw.objective)
  if (objective === '') return null
  return {
    title: _text(raw.title) || objective,
    objective,
    doneWhen: _text(raw.doneWhen),
    steps: _steps(raw.steps),
    decisions: _strings(raw.decisions, 4),
    questions: _strings(raw.questions, 3),
    parked: _strings(raw.parked, 3),
    lastTurn: _text(raw.lastTurn),
    turn: turnNumber,
  }
}

// Plain text the model also reads; the CommandOutput hook draws the framed card on screen.
export function formatCard(value: Summary | null): string {
  if (value === null) return 'No objective yet. It appears after the first turn ends, or run /compass refresh.'
  const rows: [string, string][] = [
    ['Title', value.title],
    ['Objective', value.objective],
    ['Progress', [_progressText(value.steps), _status(value.steps)].filter((text) => text !== '').join(' · ')],
    ['Last turn', value.lastTurn],
    ['Next', _next(value.steps)],
    ...value.questions.map((question): [string, string] => ['Open', question]),
    ['Decided', value.decisions.join(' · ')],
  ]
  const lines = rows
    .filter(([, text]) => text !== '')
    .map(([label, text]) => `${label.padEnd(LABEL_COLUMNS - 1)} ${text}`)
  return [`◎ Compass · after turn ${value.turn}`, ...lines].join('\n')
}

// Reads a card back from the text formatCard printed, so each row redraws from its own snapshot.
export function parseCard(text: string): { header: string; rows: [string, string][] } | null {
  const [first, ...lines] = text.split('\n')
  // The engine stores a plugin command's text under its name: "session-compass: ◎ Compass · ...".
  const at = first?.indexOf('◎ Compass · after turn ') ?? -1
  if (first === undefined || at === -1) return null
  const header = first.slice(at)
  const rows = lines.map((line): [string, string] => [
    line.slice(0, LABEL_COLUMNS - 1).trim(),
    line.slice(LABEL_COLUMNS),
  ])
  return { header, rows }
}

type Ui = ReturnType<EngineInterface['ui']['resolve']>
type CardView = {
  turn: string
  title: string
  done: number
  total: number
  current: string
  lastTurn: string
  next: string
  asks: string[]
  decisions: string[]
}

// The card's fields, read back from the rows formatCard printed. Rows printed before the Title row existed fall back to the objective.
export function cardView(card: { header: string; rows: [string, string][] }): CardView {
  const get = (label: string) => card.rows.find(([name]) => name === label)?.[1] ?? ''
  const progress = /^[●○]+ (\d+)\/(\d+)(?: · (.*))?$/.exec(get('Progress'))
  const decided = get('Decided')
  return {
    turn: /after turn (\d+)/.exec(card.header)?.[1] ?? '',
    title: get('Title') || get('Objective'),
    done: Number(progress?.[1] ?? 0),
    total: Number(progress?.[2] ?? 0),
    current: progress?.[3] ?? '',
    lastTurn: get('Last turn'),
    next: get('Next'),
    asks: card.rows.filter(([name]) => name === 'Open').map(([, text]) => text),
    decisions: decided === '' ? [] : decided.split(' · '),
  }
}

// A glyph column beside a growing text column, so wrapped lines keep their indent.
function _hang(ui: Ui, glyph: RenderChildren, body: RenderChildren): RenderChildren {
  const { Box } = ui
  return (
    <Box>
      <Box width={2} flexShrink={0}>
        {glyph}
      </Box>
      <Box flexGrow={1} flexShrink={1}>
        {body}
      </Box>
    </Box>
  )
}

function _bar(ui: Ui, done: number, total: number, cells: number): RenderChildren {
  const { Text } = ui
  const filled = total === 0 ? 0 : Math.round((cells * done) / total)
  const isComplete = total > 0 && done === total
  return (
    <Text>
      <Text color={isComplete ? DONE : ACCENT}>{'━'.repeat(filled)}</Text>
      <Text dimColor>
        {'─'.repeat(cells - filled)} {done}/{total}
      </Text>
    </Text>
  )
}

// A colored caps header with a dim note on the right: the color marks the section, the body stays plain.
function _header(ui: Ui, color: string, name: string, note: string): RenderChildren {
  const { Box, Text } = ui
  return (
    <Box justifyContent="space-between">
      <Text color={color} bold>
        {name}
      </Text>
      {note !== '' && <Text dimColor>{note}</Text>}
    </Box>
  )
}

function _nowBlock(
  ui: Ui,
  isComplete: boolean,
  current: string,
  lastTurn: string,
  stepNote: string,
  isAwaiting = false,
): RenderChildren {
  const { Box, Text } = ui
  if (isAwaiting) {
    return (
      <Box flexDirection="column">
        {_header(ui, ACCENT, 'NOW', '')}
        {_hang(
          ui,
          <Text color={ACCENT} bold>
            ◎
          </Text>,
          <Text bold>New request</Text>,
        )}
        {_hang(
          ui,
          <Text dimColor>↳</Text>,
          <Text dimColor italic>
            The summary updates when a turn answers.
          </Text>,
        )}
      </Box>
    )
  }
  if (isComplete) {
    return (
      <Box flexDirection="column">
        {_header(ui, DONE, 'DONE', '')}
        {_hang(ui, <Text color={DONE}>✓</Text>, <Text>Objective met</Text>)}
      </Box>
    )
  }
  if (current === '') return null
  return (
    <Box flexDirection="column">
      {_header(ui, ACCENT, 'NOW', stepNote)}
      {_hang(
        ui,
        <Text color={ACCENT} bold>
          ◎
        </Text>,
        <Text bold>{current}</Text>,
      )}
      {lastTurn !== '' &&
        _hang(
          ui,
          <Text dimColor>↳</Text>,
          <Text dimColor italic>
            {lastTurn}
          </Text>,
        )}
    </Box>
  )
}

function _nextBlock(ui: Ui, next: string): RenderChildren {
  const { Box, Text } = ui
  if (next === '') return null
  return (
    <Box flexDirection="column">
      {_header(ui, NEXT, 'NEXT', '')}
      {_hang(ui, <Text color={NEXT}>▸</Text>, <Text>{next}</Text>)}
    </Box>
  )
}

function _askBlock(ui: Ui, asks: string[]): RenderChildren {
  const { Box, Text } = ui
  if (asks.length === 0) return null
  return (
    <Box flexDirection="column">
      {_header(ui, ASK, 'WAITING ON YOU', `${asks.length} open`)}
      {asks.map((ask) =>
        _hang(
          ui,
          <Text color={ASK} bold>
            ?
          </Text>,
          <Text>{ask}</Text>,
        ),
      )}
    </Box>
  )
}

// The card can only count steps in its own text, so every view numbers the step the same way.
function _stepNote(steps: Step[]): string {
  if (steps.length === 0 || _isComplete(steps)) return ''
  return `step ${_doneCount(steps) + 1} of ${steps.length}`
}

// A met objective followed by a prompt no summary has covered yet is old news.
async function _isAwaiting($: EngineInterface, steps: Step[]): Promise<boolean> {
  if (!_isComplete(steps)) return false
  return (await read($, prompts)) > (await read($, coveredPrompts))
}

// "──── c o m p a s s ────", quiet and centered; one column spare so the row never wraps.
function _titleRule(ui: Ui, title: string, columns: number): RenderChildren {
  const { Text } = ui
  const side = Math.max(0, columns - 1 - title.length - 2)
  const left = Math.floor(side / 2)
  return <Text dimColor>{`${'─'.repeat(left)} ${title} ${'─'.repeat(side - left)}`}</Text>
}

export function buttonLabel(value: Summary | null): string {
  const progress = value === null || value.steps.length === 0 ? '' : ` ${_doneCount(value.steps)}/${value.steps.length}`
  return `◎ Compass${progress} ›`
}

async function _isPaneShown($: EngineInterface): Promise<boolean> {
  return (await $.ui.panes().catch(() => [])).some((one) => one.id === PANE && one.isShown)
}

type Slot = { top: number; col: number }

async function _footerSlot($: EngineInterface): Promise<Slot | undefined> {
  try {
    const cache = `${await $.env.get('HOME')}/.claude/cache`
    const sid = await $.session.id()
    const layout = JSON.parse(await $.fs.read(`${cache}/footer-layout/${sid}.json`))
    const row = layout.rows.find((one: { keys: string[] }) => one.keys.includes('session-compass'))
    let col: number = row.col
    for (const before of row.keys.slice(0, row.keys.indexOf('session-compass'))) {
      const own = await $.fs.read(`${cache}/${before}-footer/${sid}.json`).then((text) => JSON.parse(text).buttonWidth, () => undefined)
      col += (own ?? layout.widths[before]) + 2
    }
    return { top: row.top, col }
  } catch {
    return undefined
  }
}

// TODO(shortcut): footer padding measured on Claude Code 2.1.322 (status text at column 2, SessionMode ends at columns - 2); re-measure if the buttons drift.
const _slotLeft = (slot: Slot, columns: number, modes: readonly string[]): number =>
  slot.col + 2 - (columns - 3 - modes.join(' & ').length)

const ANCHOR = 'footer-anchor'
const hasAnchor = (node: unknown): boolean =>
  typeof node === 'object' &&
  node !== null &&
  ((node as { props?: { key?: unknown } }).props?.key === ANCHOR || ((node as { children?: unknown[] }).children ?? []).some(hasAnchor))


async function _syncFooter($: EngineInterface, value?: Summary | null): Promise<void> {
  try {
    const path = `${$.plugin.root}/../../cache/session-compass-footer/${await $.session.id()}.json`
    const buttonWidth = buttonLabel(value === undefined ? await read($, summary) : value).length
    await $.fs.write(path, JSON.stringify({ buttonWidth, isCompact: await _isPaneShown($), at: Date.now() }))
  } catch {
    return
  }
}

async function _openPane($: EngineInterface): Promise<void> {
  await $.ui.open({ id: PANE, title: 'Compass', focus: true, ...LARGEST })
  await _syncFooter($)
}

async function _togglePane($: EngineInterface): Promise<void> {
  if (await _isPaneShown($)) {
    await $.ui.close({ id: PANE })
    await _syncFooter($)
    return
  }
  await _openPane($)
}

export const register: Register = (on) => {
  // Another mod opened a pane: close ours, so its pane takes our place instead of a tab.
  on('ui.open', async ($, e, next) => {
    const opened = await next(e)
    if (e.id !== PANE && (await $.ui.panes().catch(() => [])).some((one) => one.id === PANE)) {
      await $.ui.close({ id: PANE })
      await _syncFooter($)
    }
    return opened
  }).catch(($, e, next) => next(e))

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'compass',
      description: 'Print the session summary card. refresh: write a new summary first. pane: open the side pane',
    })
    await _syncFooter($)
    return next(e)
  })

  // /clear and /resume keep the process but change the conversation, so the summary must not carry over.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear' || e.reason === 'resume') await _reset($)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined && e.text !== '') await update($, prompts, (count) => count + 1)
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.reason !== 'answer' || e.agentId !== undefined) return result
    await update($, turn, (count) => count + 1)
    const started = await read($, prompts)
    await update($, answeredPrompts, () => started)
    await update($, lastAnswer, () => e.answer)
    void refresh($)
    return result
  })

  on('command.run', { command: 'compass' }, async ($, e) => {
    const arg = e.args.trim()
    if (arg === 'pane') {
      await _openPane($)
      return { text: 'Compass pane opened. Esc returns to the prompt.' }
    }
    // A command hook's time limit keeps running while it awaits a fork another hook started, so do not join it.
    if (arg === 'refresh' && inflight !== null) {
      return { text: 'A summary is already being written for the last turn. Run /compass in a few seconds to see it.' }
    }
    if (arg === 'refresh') await refresh($)
    return { text: formatCard(await read($, summary)) }
  })

  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const { Box, Button } = $.ui.resolve(e)
    const label = buttonLabel(await read($, summary))
    const below = await next(e)
    const button = <Button key="open-compass" plain hover={{ scope: 'compass-open', color: 'suggestion', bold: true, inverse: false }} label={label} onPress={() => _togglePane($)} />
    const slot = await _footerSlot($)
    const columns = e.viewport?.columns
    if (slot === undefined || columns === undefined) {
      return (
        <Box flexDirection="row" gap={FOOTER_GAP}>
          {button}
          {below}
        </Box>
      )
    }
    return (
      <Box>
        {below}
        {hasAnchor(below) ? [] : [<Box key={ANCHOR} width={1} height={1} />]}
        <Box position="absolute" top={slot.top} left={_slotLeft(slot, columns, e.props.modes)} width={label.length}>
          {button}
        </Box>
      </Box>
    )
  })

  // Card: a frame with the title in its top border, the pane's sections inside, two columns when wide.
  on('ui.render', { component: 'CommandOutput', props: { command: 'compass' } }, async ($, e, next) => {
    const card = parseCard(e.props.text)
    if (e.props.isErrored || card === null) return next(e)
    const ui = $.ui.resolve(e)
    const { Box, Text } = ui
    const view = cardView(card)
    const isComplete = view.total > 0 && view.done === view.total
    const isWide = (e.viewport?.columns ?? 0) >= TWO_COLUMN_MIN
    const stepNote = view.total > 0 && !isComplete ? `step ${view.done + 1} of ${view.total}` : ''
    const now = _nowBlock(ui, isComplete, view.current, view.lastTurn, stepNote)
    const nextBlock = _nextBlock(ui, view.next)
    const asks = _askBlock(ui, view.asks)
    return (
      <Box flexDirection="column" borderStyle="round" borderColor={ACCENT} paddingX={1} marginTop={1}>
        <Box position="absolute" top={-1} left={1}>
          <Text color={ACCENT} bold>
            {' '}
            ◎ {view.title}{' '}
          </Text>
        </Box>
        {view.turn !== '' && (
          <Box position="absolute" top={-1} right={1}>
            <Text dimColor> turn {view.turn} </Text>
          </Box>
        )}
        {isWide ? (
          <Box columnGap={3}>
            <Box flexDirection="column" width="50%" rowGap={1}>
              {now}
              {nextBlock}
            </Box>
            <Box flexDirection="column" width="50%">
              {asks}
            </Box>
          </Box>
        ) : (
          <Box flexDirection="column" rowGap={1}>
            {now}
            {nextBlock}
            {asks}
          </Box>
        )}
        <Box marginTop={1} justifyContent="space-between">
          {_bar(ui, view.done, view.total, CARD_BAR_CELLS)}
          <Text>
            {view.done > 0 && (
              <Text>
                <Text color={DONE}>✓</Text>
                <Text dimColor> {view.done} done</Text>
              </Text>
            )}
            {view.decisions.length > 0 && (
              <Text>
                <Text color={NEXT}>{'  '}◇</Text>
                <Text dimColor> {view.decisions.length} decided</Text>
              </Text>
            )}
          </Text>
        </Box>
      </Box>
    )
  })

  // Band: one row led by the current step; the title is cut first, and the question count stays quiet.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const value = await read($, summary)
    if (e.props.hasSurvey || value === null) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const current = _current(value.steps)
    const done = _doneCount(value.steps)
    const questionCount = value.questions.length
    const glyph = e.props.isWorking ? (
      <Text color={WORKING}>✻</Text>
    ) : (
      <Text color={ACCENT} bold>
        ◎
      </Text>
    )
    const isMet = _isComplete(value.steps)
    const isAwaiting = await _isAwaiting($, value.steps)
    return (
      <Box justifyContent="space-between">
        <Box flexShrink={1}>
          <Text wrap="truncate-end">
            {isMet && !isAwaiting && (
              <Text color={DONE} bold>
                ✓ Objective met
              </Text>
            )}
            {isAwaiting && (
              <Text>
                {glyph} <Text bold>New request</Text>
                <Text dimColor>{'  ·  '}updates when a turn answers</Text>
              </Text>
            )}
            {!isMet && current !== '' && (
              <Text>
                {glyph} <Text bold>{current}</Text>
                <Text dimColor>{'  ·  '}</Text>
                <Text color={ACCENT}>
                  {done}/{value.steps.length}
                </Text>
              </Text>
            )}
            <Text dimColor>
              {'  '}
              {value.title}
            </Text>
          </Text>
        </Box>
        {questionCount > 0 && (
          <Box flexShrink={0}>
            <Text>
              {'  '}
              <Text color={ASK} bold>
                ?
              </Text>
              <Text dimColor> {questionCount} waiting</Text>
            </Text>
          </Box>
        )}
      </Box>
    )
  })

  // Pane: sections with colored headers, current step first; finished steps, decisions and parked tasks fold.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const value = await read($, summary)
    const open = await read($, sections)
    const ui = $.ui.resolve(e)
    const { Box, Button, Text } = ui
    if (value === null) return <Text dimColor>The objective appears after the first turn ends.</Text>

    const columns = e.props.bodyColumns
    const done = _doneCount(value.steps)
    const countText = `${done}/${value.steps.length}`
    // The space before the count takes 1 column.
    const barCells = Math.max(0, Math.min(PANE_BAR_CELLS, columns - 1 - countText.length))
    const isComplete = _isComplete(value.steps)
    const folds: (keyof Sections)[] = [
      ...(value.steps.length > 0 ? ['done' as const] : []),
      ...(value.decisions.length > 0 ? ['decisions' as const] : []),
      ...(value.parked.length > 0 ? ['parked' as const] : []),
    ]
    const isAllOpen = folds.length > 0 && folds.every((key) => open[key])
    const toggle = (key: keyof Sections) => update($, sections, (current) => ({ ...current, [key]: !current[key] }))
    const setAll = (isOpen: boolean) => update($, sections, () => ({ done: isOpen, decisions: isOpen, parked: isOpen }))
    const fold = (
      key: keyof Sections,
      hotkey: string,
      color: string,
      name: string,
      note: string,
      glyph: string,
      items: string[],
    ) => (
      <Box flexDirection="column">
        <Box justifyContent="space-between">
          <Button key={key} hotkey={hotkey} plain hover={{ scope: `compass-${key}`, color: 'suggestion', bold: true, inverse: false }} onPress={() => toggle(key)}>
            <Text color={color} bold>
              {open[key] ? '▾' : '▸'} {name}
            </Text>
          </Button>
          <Text dimColor>{note}</Text>
        </Box>
        {open[key] && items.map((item) => _hang(ui, <Text color={color}>{glyph}</Text>, <Text dimColor>{item}</Text>))}
      </Box>
    )

    return (
      <Box flexDirection="column">
        {_titleRule(ui, 'c o m p a s s', columns)}
        <Box marginTop={1} flexDirection="column">
          {_header(ui, ACCENT, 'OBJECTIVE', `turn ${value.turn}`)}
          <Text bold>{value.title}</Text>
          {_bar(ui, done, value.steps.length, barCells)}
        </Box>
        <Box marginTop={1} flexDirection="column" rowGap={1}>
          {_nowBlock(
            ui,
            isComplete,
            _current(value.steps),
            value.lastTurn,
            _stepNote(value.steps),
            await _isAwaiting($, value.steps),
          )}
          {!isComplete && _nextBlock(ui, _next(value.steps))}
          {_askBlock(ui, value.questions)}
        </Box>
        {folds.length > 0 && (
          <Box marginTop={1} flexDirection="column">
            {value.steps.length > 0 && (
              <Box flexDirection="column">
                <Box justifyContent="space-between">
                  <Button key="done" hotkey="p" plain hover={{ scope: 'compass-done', color: 'suggestion', bold: true, inverse: false }} onPress={() => toggle('done')}>
                    <Text color={DONE} bold>
                      {open.done ? '▾' : '▸'} STEPS
                    </Text>
                  </Button>
                  <Text dimColor>{`${done}/${value.steps.length}`}</Text>
                </Box>
                {open.done &&
                  value.steps.map((step, i) => (
                    <Button key={`step:${i}`} plain hover={{ scope: `compass-step-${i}`, color: 'suggestion', bold: true, inverse: false }} onPress={() => _toggleStep($, step.text)}>
                      <Text color={step.status === 'done' ? DONE : undefined}>{step.status === 'done' ? '☑ ' : '☐ '}</Text>
                      <Text dimColor={step.status === 'done'} bold={step.status === 'doing'}>
                        {step.text}
                      </Text>
                    </Button>
                  ))}
              </Box>
            )}
            {value.decisions.length > 0 &&
              fold('decisions', 'd', NEXT, 'DECIDED', String(value.decisions.length), '◇', value.decisions)}
            {value.parked.length > 0 &&
              fold('parked', 'k', NEXT, 'PARKED', String(value.parked.length), '◇', value.parked)}
          </Box>
        )}
        {folds.length > 1 && (
          <Box marginTop={1}>
            <Button
              key="all"
              hotkey="a"
              plain
              hover={{ scope: 'compass-all', color: 'suggestion', bold: true, inverse: false }}
              dimColor
              label={isAllOpen ? 'collapse all' : 'expand all'}
              onPress={() => setAll(!isAllOpen)}
            />
          </Box>
        )}
      </Box>
    )
  })
}
