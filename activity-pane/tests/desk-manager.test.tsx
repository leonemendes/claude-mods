import { expect, test } from 'claude-code/testing'

import { MANAGER_GAP_MS, isDue, packHash, parseSummary } from '../hooks/desk/manager'

import { CONFIG_PATH, fakes, ghFake, hasText, issueJson, linearFake, mountLoaded, prJson, wait } from './desk-fakes'

const SUMMARY = {
  objective: 'Ship the sample export',
  waiting: [{ ref: 'pr:acme/app#9', title: 'Review asked on #9', why: 'sam asked for your review' }],
  moving: [{ ref: 'issue:ACME-12', title: 'Sample issue ACME-12', why: 'in progress' }],
  blocked: [],
  next: ['Review #9'],
}

const config = (runs: Record<string, unknown> = {}) => JSON.stringify({ projects: [{ name: 'App', repos: [{ slug: 'acme/app', path: '/repo' }], linear: ['App'] }], launch: [], runs })

function managerFakes(on: any, runs: Record<string, unknown> = {}, text = JSON.stringify(SUMMARY)) {
  const f = fakes(on, { files: { [CONFIG_PATH]: config(runs) } })
  f.run = ghFake([prJson(9, { reviewRequests: [{ login: 'sam' }] })], [prJson(9)])
  f.mcp = linearFake([[issueJson('ACME-12', { description: 'SECRET BODY' })]])
  const calls: any[] = []
  on('model.complete', (_: unknown, e: any) => (calls.push(e), { value: { isAnswered: true, text, usage: {} } }))
  return { f, calls }
}

test('parseSummary keeps known refs once, drops invented ones, and rejects a reply with no objective', () => {
  const known = new Set(['issue:A-1', 'pr:o/r#2'])
  const text = JSON.stringify({ objective: 'x', waiting: [{ ref: 'issue:A-1', title: 't', why: 'w' }], moving: [{ ref: 'issue:A-1', title: 't', why: 'w' }, { ref: 'issue:MADE-UP', title: 't', why: 'w' }], blocked: [], next: ['a', 'b', 'c', 'd'] })
  const summary = parseSummary(`noise ${text} tail`, known)!
  expect(summary.waiting.map(one => one.ref)).toEqual(['issue:A-1'])
  expect(summary.moving).toEqual([])
  expect(summary.next).toHaveLength(3)
  expect(parseSummary('{"waiting":[]}', known)).toBe(null)
  expect(packHash('a')).toBe(packHash('a'))
  expect(packHash('a')).not.toBe(packHash('b'))
})

test('the Manager reruns only when the pack changed and 10 minutes passed', () => {
  const entry = { hash: 'h1', at: 0, summary: null, error: null }
  expect(isDue(undefined, 'h1', 0)).toBe(true)
  expect(isDue(entry, 'h1', MANAGER_GAP_MS * 9)).toBe(false)
  expect(isDue(entry, 'h2', MANAGER_GAP_MS - 1)).toBe(false)
  expect(isDue(entry, 'h2', MANAGER_GAP_MS)).toBe(true)
})

test('a refresh runs the Manager once on sonnet medium with titles only, and the tab shows the summary with the waiting count', async ($, on) => {
  const { f, calls } = managerFakes(on)
  const ui = await mountLoaded($, f)
  await wait(60)
  expect(calls).toHaveLength(1)
  expect(calls[0].model).toBe('sonnet')
  expect(calls[0].effort).toBe('medium')
  expect(calls[0].prompt).toContain('issue:ACME-12')
  expect(calls[0].prompt).not.toContain('SECRET BODY')
  expect(await hasText(ui, /^ 1 ●$/)).toBe(true)
  await ui.press({ key: 'tab:manager' })
  expect(await hasText(ui, /Ship the sample export/)).toBe(true)
  expect(await hasText(ui, /WAITING ON YOU · 1/)).toBe(true)
  expect(await hasText(ui, /MOVING · 1/)).toBe(true)
  await ui.press({ key: 'mgr-refresh' })
  expect(calls).toHaveLength(2)
  await ui.press({ key: 'mgr:issue:ACME-12' })
  expect(await hasText(ui, /Sample issue ACME-12/)).toBe(true)
  await ui.unmount()
})

test('the Manager uses the model and effort picked in Settings', async ($, on) => {
  const { f, calls } = managerFakes(on, { manager: { model: 'haiku', effort: 'low' } })
  const ui = await mountLoaded($, f)
  await wait(60)
  expect(calls[0].model).toBe('haiku')
  expect(calls[0].effort).toBe('low')
  await ui.unmount()
})

test('a reply that is not a summary shows an error and no sections', async ($, on) => {
  const { f } = managerFakes(on, {}, 'sorry')
  const ui = await mountLoaded($, f)
  await wait(60)
  await ui.press({ key: 'tab:manager' })
  expect(await hasText(ui, /the reply was not a summary/)).toBe(true)
  expect(await hasText(ui, /WAITING ON YOU/)).toBe(false)
  await ui.unmount()
})

function chatFakes(on: any, name: string) {
  const f = fakes(on, { files: { [CONFIG_PATH]: config(), '*/cache/agents.json': JSON.stringify({ at: 0, agents: [{ id: 'a1', sessionId: 's1', name, state: 'working', startedAt: 0 }] }) } })
  const forks: any[] = []
  on('turn.complete', () => ({ text: '' }))
  on('model.fork', (_: unknown, e: any) => (forks.push(e), { value: { isAnswered: true, text: '{"goal":"fix export","done":"tests","now":"push","waiting":""}', usage: {} } }))
  return { f, forks }
}

test('a work chat forks itself with no model or effort, writes its chat file, and waits 10 minutes before the next', async ($, on) => {
  const { f, forks } = chatFakes(on, 'code · ACME-12')
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: false })
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await wait(60)
  expect(forks).toHaveLength(1)
  expect(forks[0].model).toBeUndefined()
  expect(forks[0].effort).toBeUndefined()
  const file = JSON.parse(f.files['/home/u/.claude/issue-desk-manager/chats/s1.json']!)
  expect(file).toMatchObject({ sessionId: 's1', name: 'code · ACME-12', goal: 'fix export', now: 'push' })
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await wait(60)
  expect(forks).toHaveLength(1)
})

test('review chats and sessions that are not desk agents make no fork', async ($, on) => {
  const { forks } = chatFakes(on, 'review · app#9')
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: false })
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await wait(60)
  expect(forks).toHaveLength(0)
})

test('a new chat missing from the agents cache is found through claude agents --json and still reports its first turn', async ($, on) => {
  const { f, forks } = chatFakes(on, 'code · ACME-12')
  f.files['*/cache/agents.json'] = JSON.stringify({ at: 0, agents: [] })
  const base = f.run
  f.run = argv => (argv.join(' ') === '/bin/zsh -lc claude agents --json' ? { exitCode: 0, stdout: JSON.stringify([{ id: 'a1', sessionId: 's1', name: 'code · ACME-12', state: 'working', startedAt: 0 }]) } : base(argv))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: false })
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  await wait(60)
  expect(forks).toHaveLength(1)
  expect(f.files['/home/u/.claude/issue-desk-manager/chats/s1.json']).toBeDefined()
})

test('long Manager texts wrap onto new lines instead of being cut', async ($, on) => {
  const long = 'Ship the sample export with PDF, Word and Text output, the phone app, the screen gate fixes and the new sign in flow for every tester'
  const { f } = managerFakes(on, {}, JSON.stringify({ ...SUMMARY, objective: long }))
  const ui = await mountLoaded($, f, 100)
  await wait(60)
  await ui.press({ key: 'tab:manager' })
  const texts: string[] = (await ui.findAll({ type: 'Text' })).map((one: any) => String(one.text))
  const objective = texts.find(one => one.startsWith('Ship the sample export'))!
  expect(objective).toContain('\n')
  expect(objective.replace(/\n/g, ' ')).toBe(long)
  expect(texts.some(one => one.includes('…'))).toBe(false)
  await ui.unmount()
})

test('an item opened from the Manager offers Back to Manager, and Back returns there', async ($, on) => {
  const { f } = managerFakes(on)
  const ui = await mountLoaded($, f)
  await wait(60)
  await ui.press({ key: 'tab:manager' })
  await ui.press({ key: 'mgr:issue:ACME-12' })
  expect(JSON.stringify(await ui.find({ type: 'Button', key: 'back' } as never))).toContain('◂ Manager')
  await ui.press({ key: 'back' })
  expect(await hasText(ui, /OBJECTIVE/)).toBe(true)
  await ui.press({ key: 'mgr:pr:acme/app#9' })
  await ui.press({ key: 'project:App' })
  expect(JSON.stringify((await ui.find({ type: 'Button', key: 'back' } as never)) ?? null)).not.toContain('◂ Manager')
  await ui.unmount()
})
