import { expect, test } from 'claude-code/testing'

import { applyChecks, buttonLabel, formatCard, parseCard, parseSummary, stepKey } from '../hooks/register'

const reply = (title: string, current: string) => `Here you go:
{"title": "${title}", "objective": "Move SFT dataloading from JSONL to Lance",
 "doneWhen": "A run trains 500 steps from Lance",
 "steps": [{"text": "Write converter", "status": "done"},
           {"text": "${current}", "status": "doing"},
           {"text": "Benchmark throughput", "status": "todo"}],
 "decisions": ["64k rows per fragment"], "questions": ["Keep JSONL fallback?"],
 "parked": [], "lastTurn": "Swapped the reader"}`
const REPLY = reply('Lance migration', 'Swap reader')

const USAGE = { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const COMMAND = {
  command: 'compass',
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 120 },
} as const
const TURN_END = { reason: 'answer', answer: '', durationMs: 1, isAborted: false, turnId: 't' } as const

const PANE = {
  plugin: 'session-compass',
  component: 'Pane',
  requestId: 'session-compass',
  props: {
    title: 'Compass',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const BAND = {
  plugin: 'session-compass',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 6,
    bodyColumns: 80,
    scroll: { offset: 0, bodyRows: 6 },
    view: {},
  },
} as const

// Lets voided work (a refresh started by turn.complete) run before the test reads its result.
async function settle(isDone: () => boolean): Promise<void> {
  for (let i = 0; i < 1000 && !isDone(); i++) await Promise.resolve()
}

// The engine stores the row's text under the plugin's name, as a live session shows it.
const cardRow = (text: string) =>
  ({
    plugin: 'session-compass',
    component: 'CommandOutput',
    props: { command: 'compass', args: '', text: `session-compass: ${text}`, isErrored: false },
    surface: 'terminal',
  }) as const

test('parseSummary keeps valid JSON and drops garbage', () => {
  expect(parseSummary(REPLY, 3)?.steps.length).toBe(3)
  expect(parseSummary(REPLY, 3)?.turn).toBe(3)
  expect(parseSummary('no json here', 1)).toBe(null)
  expect(parseSummary('{"objective": ""}', 1)).toBe(null)
  expect(parseSummary('{"objective": "Ship it"}', 1)?.title).toBe('Ship it')
})

test('parseSummary flattens newlines so each card row stays one line', () => {
  const value = parseSummary('{"objective": "Ship", "lastTurn": "Fixed reader.\\nAdded test."}', 1)
  expect(value?.lastTurn).toBe('Fixed reader. Added test.')
  expect(parseCard(formatCard(value))?.rows).toContainEqual(['Last turn', 'Fixed reader. Added test.'])
})

test('parseCard reads back every row formatCard printed', () => {
  const card = parseCard(formatCard(parseSummary(REPLY, 4)))
  expect(card?.header).toBe('◎ Compass · after turn 4')
  expect(card?.rows.map(([label]) => label)).toEqual([
    'Title',
    'Objective',
    'Progress',
    'Last turn',
    'Next',
    'Open',
    'Decided',
  ])
  expect(parseCard('No objective yet.')).toBe(null)
  const stored = parseCard(`session-compass: ${formatCard(parseSummary(REPLY, 4))}`)
  expect(stored?.header).toBe('◎ Compass · after turn 4')
  expect(stored?.rows.length).toBe(7)
})

test('formatCard picks Next after the first todo when no step is doing, and skips status with no steps', () => {
  const todoOnly = parseSummary(
    '{"objective": "Ship", "steps": [{"text": "A", "status": "todo"}, {"text": "B", "status": "todo"}]}',
    1,
  )
  expect(formatCard(todoOnly)).toContain('Next       B')
  const noSteps = parseSummary('{"objective": "Ship"}', 1)
  expect(formatCard(noSteps)).not.toContain('all steps done')
})

test('/compass refresh forks once, then card, band and pane show the summary', async ($, on) => {
  let forks = 0
  on('command.register', () => ({ value: { command: 'compass' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('model.fork', () => {
    forks += 1
    return { value: { isAnswered: true, text: REPLY, usage: USAGE } } as const
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const card = await $.command.run({ ...COMMAND, args: 'refresh' })
  expect(forks).toBe(1)
  expect(card.text).toContain('Objective  Move SFT dataloading from JSONL to Lance')
  expect(card.text).toContain('Progress   ●○○ 1/3 · Swap reader')

  const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const bandText = (await band.find({ type: 'Text', text: /Swap reader/ }))?.text ?? ''
  expect(bandText.indexOf('Swap reader')).toBeLessThan(bandText.indexOf('Lance migration'))
  expect(bandText).toContain('1/3')
  expect((await band.find({ type: 'Text', text: /waiting/ }))?.text).toBe('  ? 1 waiting')
  expect(await band.find({ type: 'Text', text: /next/ })).toBe(undefined)
  await band.unmount()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ type: 'Text', text: /Keep JSONL/ }))?.text).toContain('Keep JSONL fallback?')
  expect(await pane.find({ type: 'Text', text: /64k rows/ })).toBe(undefined)
  expect((await pane.find({ type: 'Text', text: /^NEXT$/ }))?.text).toBe('NEXT')
  expect((await pane.find({ type: 'Text', text: /step 2 of 3/ }))?.text).toBe('step 2 of 3')
  const rule = (await pane.find({ type: 'Text', text: /c o m p a s s/ }))?.text ?? ''
  expect(rule.length).toBe(39)
  expect(rule).toContain('─ c o m p a s s ─')
  expect(await pane.find({ type: 'Text', text: /^Write converter$/ })).toBe(undefined)
  await pane.press({ key: 'all' })
  expect((await pane.find({ type: 'Text', text: /64k rows/ }))?.text).toBe('64k rows per fragment')
  expect((await pane.find({ type: 'Text', text: /^Write converter$/ }))?.text).toBe('Write converter')
  await pane.unmount()

  const output = await $.ui.mount(cardRow(card.text ?? ''))
  expect((await output.find({ type: 'Text', text: /Keep JSONL/ }))?.text).toBe('Keep JSONL fallback?')
  expect((await output.find({ type: 'Text', text: /◎ Lance migration/ }))?.text).toBe(' ◎ Lance migration ')
  expect((await output.find({ type: 'Text', text: /turn 0/ }))?.text).toBe(' turn 0 ')
  expect((await output.find({ type: 'Text', text: /open$/ }))?.text).toBe('1 open')
  expect((await output.find({ type: 'Text', text: /^NOW$/ }))?.text).toBe('NOW')
  expect((await output.find({ type: 'Text', text: /decided/ }))?.text).toBe('✓ 1 done  ◇ 1 decided')
  expect((await output.find({ type: 'Text', text: /━/ }))?.text).toContain('━━━━━')
  await output.unmount()
})

test('a subagent turn neither counts nor forks; a main turn does both', async ($, on) => {
  let forks = 0
  on('turn.complete', () => ({ text: '' }))
  on('model.fork', () => {
    forks += 1
    return { value: { isAnswered: true, text: REPLY, usage: USAGE } } as const
  })

  await $.turn.complete({ ...TURN_END, agentId: 'sub-1' })
  expect(forks).toBe(0)
  await $.turn.complete(TURN_END)
  let text = ''
  for (let i = 0; i < 50 && !text.includes('after turn'); i++) {
    text = (await $.command.run({ ...COMMAND, args: '' })).text ?? ''
  }
  expect(forks).toBe(1)
  expect(text).toContain('after turn 1')
})

test('an old /compass row keeps its own snapshot after a same-turn refresh', async ($, on) => {
  let current = 'Swap reader'
  on(
    'model.fork',
    () => ({ value: { isAnswered: true, text: reply('Lance migration', current), usage: USAGE } }) as const,
  )

  const first = await $.command.run({ ...COMMAND, args: 'refresh' })
  current = 'Benchmark first'
  await $.command.run({ ...COMMAND, args: 'refresh' })

  const old = await $.ui.mount(cardRow(first.text ?? ''))
  expect((await old.find({ type: 'Text', text: /^Swap reader$/ }))?.text).toBe('Swap reader')
  expect((await old.find({ type: 'Text', text: /━/ }))?.text).toContain('━')
  expect(await old.find({ type: 'Text', text: /Benchmark first/ })).toBe(undefined)
  await old.unmount()
})

test('a turn that ends during a fork queues one more run and the waiting caller gets it', async ($, on) => {
  let forks = 0
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  on('turn.complete', () => ({ text: '' }))
  on('model.fork', async () => {
    forks += 1
    if (forks === 1) await gate
    return { value: { isAnswered: true, text: reply('Lance migration', `step ${forks}`), usage: USAGE } } as const
  })

  const first = $.command.run({ ...COMMAND, args: 'refresh' })
  await settle(() => forks === 1)
  await $.turn.complete(TURN_END)
  release()
  const card = await first
  expect(forks).toBe(2)
  expect(card.text).toContain('step 2')
})

test('a met objective shows "New request" from a new turn until an answered turn is summarized', async ($, on) => {
  const done = '{"title": "Docs", "objective": "Ship the docs", "steps": [{"text": "Write", "status": "done"}]}'
  let forks = 0
  on('command.register', () => ({ value: { command: 'compass' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('model.fork', () => {
    forks += 1
    return { value: { isAnswered: true, text: done, usage: USAGE } } as const
  })
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({ ...COMMAND, args: 'refresh' })
  const bandText = async () => {
    const band = await $.ui.mount({ ...BAND, surface: 'terminal' })
    const text = (await band.find({ type: 'Text', text: /Objective met|New request/ }))?.text ?? ''
    await band.unmount()
    return text
  }
  const paneHas = async (pattern: RegExp) => {
    const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const found = (await pane.find({ type: 'Text', text: pattern })) !== undefined
    await pane.unmount()
    return found
  }
  expect(await bandText()).toContain('Objective met')

  // The new request's turn dies on an API error: no summary covers it, even after a manual refresh.
  await $.turn.start({ text: 'now rename the command', turnId: 'a' })
  expect(await bandText()).toContain('New request')
  await $.turn.complete({ ...TURN_END, reason: 'error', turnId: 'a' })
  await $.command.run({ ...COMMAND, args: 'refresh' })
  expect(await bandText()).toContain('New request')
  expect(await paneHas(/^New request$/)).toBe(true)

  await $.turn.start({ text: 'try again', turnId: 'b' })
  await $.turn.complete({ ...TURN_END, turnId: 'b' })
  await settle(() => forks === 3)
  await settle(() => false)
  expect(await bandText()).toContain('Objective met')
  expect(await paneHas(/^New request$/)).toBe(false)
})

test("the fork's prompt carries the turn's answer, which the replayed request lacks", async ($, on) => {
  const prompts: string[] = []
  on('turn.complete', () => ({ text: '' }))
  on('model.fork', (_, e) => {
    prompts.push(e.prompt)
    return { value: { isAnswered: true, text: REPLY, usage: USAGE } } as const
  })

  await $.turn.complete({ ...TURN_END, answer: 'Done. Should I use Postgres or SQLite?' })
  await settle(() => prompts.length === 1)
  expect(prompts[0]).toContain('Your last reply in this session:\nDone. Should I use Postgres or SQLite?')
})

test('/clear drops the summary and counters, and a fork from before it writes nothing', async ($, on) => {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let forks = 0
  on('turn.complete', () => ({ text: '' }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('model.fork', async () => {
    forks += 1
    if (forks === 2) await gate
    return { value: { isAnswered: true, text: REPLY, usage: USAGE } } as const
  })

  await $.command.run({ ...COMMAND, args: 'refresh' })
  await $.turn.complete(TURN_END)
  await settle(() => forks === 2)
  await $.session.end({ reason: 'clear', sessionId: 's', resume: { id: 's' } })
  release()
  await settle(() => false)
  expect((await $.command.run({ ...COMMAND, args: '' })).text).toContain('No objective yet')
})

test('/compass refresh while a turn-started fork runs answers at once instead of waiting on it', async ($, on) => {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let forks = 0
  on('turn.complete', () => ({ text: '' }))
  on('model.fork', async () => {
    forks += 1
    await gate
    return { value: { isAnswered: true, text: REPLY, usage: USAGE } } as const
  })

  await $.turn.complete(TURN_END)
  await settle(() => forks === 1)
  const card = await $.command.run({ ...COMMAND, args: 'refresh' })
  expect(card.text).toContain('already being written')
  release()
  await settle(() => false)
  expect(forks).toBe(1)
  expect((await $.command.run({ ...COMMAND, args: '' })).text).toContain('after turn 1')
})

test('the footer button shows progress, toggles the pane at full size, keeps the row beneath, and tells the status line its width', async ($, on) => {
  const opened: { columns?: number; rows?: number }[] = []
  const writes: { path: string; data: { buttonWidth: number; isCompact: boolean } }[] = []
  let closes = 0
  on('command.register', () => ({ value: { command: 'compass' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.id', () => ({ value: 's1' }))
  on('fs.write', (_, e) => (writes.push({ path: e.path, data: JSON.parse(e.text) }), { value: undefined }))
  on('ui.open', (_, e) => (opened.push(e), { value: { isPlaced: true } }))
  on('ui.close', () => (closes++, { value: undefined }))
  on('ui.panes', () => ({
    value:
      opened.length > closes ? [{ id: 'session-compass', title: 'Compass', isShown: true, isFocused: true, isPlaced: true }] : [],
  }))
  on('ui.render', { component: 'SessionMode' }, ($, e) => {
    const { Button } = $.ui.resolve(e)
    return <Button key="open-files" plain label="Files ›" onPress={() => undefined} />
  })
  on('model.fork', () => ({ value: { isAnswered: true, text: REPLY, usage: USAGE } }) as const)

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(buttonLabel(null)).toBe('◎ Compass ›')
  expect(writes.at(-1)?.path).toMatch(/\/cache\/session-compass-footer\/s1\.json$/)
  expect(writes.at(-1)?.data.buttonWidth).toBe('◎ Compass ›'.length)

  await $.command.run({ ...COMMAND, args: 'refresh' })
  expect(writes.at(-1)?.data.buttonWidth).toBe('◎ Compass 1/3 ›'.length)

  const footer = await $.ui.mount({
    plugin: 'session-compass',
    component: 'SessionMode',
    surface: 'terminal',
    props: { modes: [] },
  } as never)
  const buttons = await footer.findAll({ type: 'Button' })
  expect(buttons.map((one) => one.text)).toEqual(['◎ Compass 1/3 ›', 'Files ›'])

  await footer.press({ key: 'open-compass' })
  expect(opened.length).toBe(1)
  expect(opened[0]?.columns).toBe(1000)
  expect(writes.at(-1)?.data.isCompact).toBe(true)

  await footer.press({ key: 'open-compass' })
  expect(closes).toBe(1)
  expect(writes.at(-1)?.data.isCompact).toBe(false)
  await footer.unmount()
})

test('applyChecks keeps ticked steps done and moves the current step to the next open one', () => {
  const steps = [
    { text: 'Write converter', status: 'done' as const },
    { text: 'Swap reader', status: 'doing' as const },
    { text: 'Benchmark throughput', status: 'todo' as const },
  ]
  expect(applyChecks(steps, { [stepKey('Swap  reader ')]: true }).map((step) => step.status)).toEqual(['done', 'done', 'doing'])
  expect(applyChecks(steps, {}).map((step) => step.status)).toEqual(['done', 'doing', 'todo'])
})

test('a step ticked by hand in the STEPS list stays done through a refresh, and unticking reopens it', async ($, on) => {
  const prompts: string[] = []
  on('command.register', () => ({ value: { command: 'compass' } }))
  on('model.fork', (_, e) => {
    prompts.push(e.prompt)
    return { value: { isAnswered: true, text: REPLY, usage: USAGE } } as const
  })
  await $.command.run({ ...COMMAND, args: 'refresh' })

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  await pane.press({ key: 'done' })
  expect((await pane.find({ type: 'Text', text: /^1\/3$/ }))?.text).toBe('1/3')
  await pane.press({ key: 'step:1' })
  expect((await pane.find({ type: 'Text', text: /^2\/3$/ }))?.text).toBe('2/3')
  expect((await pane.find({ type: 'Text', text: /step 3 of 3/ }))?.text).toBe('step 3 of 3')

  await $.command.run({ ...COMMAND, args: 'refresh' })
  expect(prompts.at(-1)).toContain('checked these steps as done by hand')
  expect(prompts.at(-1)).toContain('- Swap reader')
  expect((await pane.find({ type: 'Text', text: /^2\/3$/ }))?.text).toBe('2/3')

  await pane.press({ key: 'step:1' })
  expect((await pane.find({ type: 'Text', text: /^1\/3$/ }))?.text).toBe('1/3')
  await $.command.run({ ...COMMAND, args: 'refresh' })
  expect(prompts.at(-1)).not.toContain('by hand')
  await pane.unmount()
})
