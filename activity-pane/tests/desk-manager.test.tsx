import { expect, test } from 'claude-code/testing'

import { DELTA_PROMPT, FULL_MS, isDue, managerRequest, packHash, parseSummary } from '../hooks/desk/manager'
import { addNote, commentsOf, focusOf, knowledgeForModel, sectionOf, setComment, setFocus } from '../hooks/desk/knowledge'
import { clampOffset } from '../hooks/desk/page-scroll'
import { isWorkChat } from '../hooks/desk/manager-pack'
import { isReview } from '../hooks/desk/architecture'
import { MANAGER_GAP_MS, MAX_DIFF, cleanDiff, packDelta } from '../hooks/desk/manager-pack'

import { CONFIG_PATH, fakes, ghArgs, ghFake, hasText, keys, issueJson, linearFake, mountLoaded, prJson, wait } from './desk-fakes'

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
const pack = (prs: { ref: string; checks: string }[], todos: string[] = []) => ({ project: 'App', issues: [{ ref: 'issue:ACME-1', title: 't' }], prs, reviews: [], chats: [], todos, knowledge: '' })

test('a delta holds only the changed items, the removed refs, and the todos when they changed', () => {
  const before = pack([{ ref: 'pr:a#1', checks: 'pass' }, { ref: 'pr:a#2', checks: 'pass' }, { ref: 'pr:a#3', checks: 'pass' }], ['x'])
  const after = pack([{ ref: 'pr:a#1', checks: 'pass' }, { ref: 'pr:a#2', checks: 'fail' }], ['x'])
  expect(packDelta(before, after)).toEqual({ changed: { prs: [{ ref: 'pr:a#2', checks: 'fail' }] }, removed: ['pr:a#3'] })
  expect(packDelta(before, { ...before, todos: ['y'] }).todos).toEqual(['y'])
})

test('the request is full without a summary, on refresh, or after 24 hours, and a delta otherwise', () => {
  const before = pack([{ ref: 'pr:a#1', checks: 'pass' }, { ref: 'pr:a#2', checks: 'pass' }])
  const after = pack([{ ref: 'pr:a#1', checks: 'pass' }, { ref: 'pr:a#2', checks: 'fail' }])
  const entry = { hash: 'h', at: 0, summary: SUMMARY, error: null, pack: before, fullAt: 0 }
  expect(managerRequest(after, undefined, 0, false).isFull).toBe(true)
  expect(managerRequest(after, entry, 0, true).isFull).toBe(true)
  expect(managerRequest(after, entry, FULL_MS, false).isFull).toBe(true)
  const delta = managerRequest(after, entry, FULL_MS - 1, false)
  expect(delta.isFull).toBe(false)
  expect(delta.system).toBe(DELTA_PROMPT)
  expect(delta.prompt).toContain('pr:a#2')
  expect(delta.prompt).not.toContain('"ref":"pr:a#1"')
  expect(delta.prompt).toContain('Ship the sample export')
})

test('the pack holds file paths and counts for my PRs, a posted review, its finding counts and open todos', async ($, on) => {
  const { f, calls } = managerFakes(on)
  const base = f.run
  const started = Date.now() - 60_000
  const agents = JSON.stringify([{ id: 'eeeeeeee', sessionId: '11111111-2222-3333-4444-555555555555', name: 'review · app#9', state: 'done', startedAt: started, cwd: '/repo' }])
  const report = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'ReportFindings', input: { findings: [{ severity: 'important', short_summary: 'a' }, { severity: 'important', short_summary: 'b' }, { severity: 'nit', short_summary: 'c' }] } }] } }
  f.files['/home/u/.claude/issue-desk-todos.json'] = JSON.stringify({ todos: [{ id: 't1', text: 'Write the release note', project: 'App', isDone: false, at: 0 }] })
  f.run = argv => {
    const args = ghArgs(argv) ?? []
    if (argv.join(' ') === '/bin/zsh -lc claude agents --json') return { exitCode: 0, stdout: agents }
    if (String(argv[2] ?? '').startsWith('tail -n')) return { exitCode: 0, stdout: JSON.stringify(report) }
    if (args[0] === 'pr' && args[1] === 'list' && args.includes('open') && !args.includes('--search')) return { exitCode: 0, stdout: JSON.stringify([prJson(9, { headRefOid: 'abc', author: { login: 'sam' } })]) }
    if (args[0] === 'pr' && args[1] === 'view' && args.includes('files')) return { exitCode: 0, stdout: JSON.stringify({ files: [{ path: 'src/export.ts', additions: 12, deletions: 3 }] }) }
    if (args[0] === 'pr' && args[1] === 'view' && args.includes('reviews')) return { exitCode: 0, stdout: JSON.stringify({ reviews: [{ author: { login: 'sam' }, submittedAt: new Date(started + 1000).toISOString() }] }) }
    return base(argv)
  }
  const ui = await mountLoaded($, f)
  await wait(80)
  const sent = JSON.parse(calls[0].prompt)
  expect(sent.prs.find((one: any) => one.ref === 'pr:acme/app#9').files).toEqual([{ path: 'src/export.ts', added: 12, removed: 3 }])
  expect(sent.reviews[0]).toMatchObject({ pr: 'pr:acme/app#9', important: 2, nit: 1, posted: true })
  expect(sent.todos).toEqual(['Write the release note'])
  expect(JSON.stringify(sent)).not.toContain('short_summary')
  await ui.unmount()
})

test('with 10 work chats the pack stays under 8 KB, carries each agent status line, and holds no transcript', async ($, on) => {
  const { f, calls } = managerFakes(on)
  const base = f.run
  const ids = Array.from({ length: 10 }, (_, i) => `${String(i).repeat(8)}-2222-3333-4444-555555555555`)
  const agents = JSON.stringify(ids.map((sessionId, i) => ({ id: `a${i}`, sessionId, name: `code · ACME-${i}`, state: 'working', startedAt: 0, cwd: '/repo' })))
  const long = 'x'.repeat(400)
  for (const sessionId of ids) f.files[`/home/u/.claude/issue-desk-manager/chats/${sessionId}.json`] = JSON.stringify({ sessionId, name: 'n', at: 0, goal: long, done: long, now: long, waiting: long })
  f.run = argv => {
    if (argv.join(' ') === '/bin/zsh -lc claude agents --json') return { exitCode: 0, stdout: agents }
    if (String(argv[2] ?? '').startsWith('tail -n')) return { exitCode: 0, stdout: JSON.stringify({ type: 'user', message: { content: 'TRANSCRIPT LINE' } }) }
    return base(argv)
  }
  const ui = await mountLoaded($, f)
  await wait(80)
  const sent = JSON.parse(calls[0].prompt)
  expect(sent.chats).toHaveLength(10)
  expect(sent.chats[0].goal).toHaveLength(120)
  expect('last' in sent.chats[0]).toBe(true)
  expect(calls[0].prompt.length).toBeLessThan(8_000)
  expect(calls[0].prompt).not.toContain('TRANSCRIPT LINE')
  await ui.unmount()
})

test('cleanDiff removes secret-looking lines and cuts a diff over 20 KB', () => {
  const diff = ['+const name = "ok"', '+API_KEY = "abc123"', '+token: ghp_abcdefghijklmnopqrstuvwxyz', '-password = x'].join('\n')
  expect(cleanDiff(diff)).toBe(['+const name = "ok"', '+[line removed]', '+[line removed]', '-[line removed]'].join('\n'))
  const long = cleanDiff(`+${'a'.repeat(MAX_DIFF + 50)}`)
  expect(long.length).toBeLessThan(MAX_DIFF + 40)
  expect(long).toContain('[diff cut at 20 KB]')
})

test('with Manager reads diffs on, only my own PR sends its cleaned diff, and Settings switches it off', async ($, on) => {
  const { f, calls } = managerFakes(on, {})
  f.files[CONFIG_PATH] = JSON.stringify({ ...JSON.parse(config()), managerDiffs: true })
  const base = f.run
  f.run = argv => {
    const args = ghArgs(argv) ?? []
    if (args[0] === 'pr' && args[1] === 'list' && args.includes('open') && !args.includes('--search')) return { exitCode: 0, stdout: JSON.stringify([prJson(9, { headRefOid: 'a1' }), prJson(10, { headRefOid: 'b2', author: { login: 'kim' } })]) }
    if (args[0] === 'pr' && args[1] === 'diff') return { exitCode: 0, stdout: `+export const rows = 1\n+SECRET_TOKEN = "zzz"` }
    return base(argv)
  }
  const ui = await mountLoaded($, f)
  await wait(80)
  const sent = JSON.parse(calls[0].prompt)
  expect(sent.prs.find((one: any) => one.ref === 'pr:acme/app#9').diff).toBe('+export const rows = 1\n+[line removed]')
  expect(sent.prs.find((one: any) => one.ref === 'pr:acme/app#10').diff).toBeUndefined()
  expect(f.ran.filter(one => ghArgs(one.argv)?.[1] === 'diff').map(one => ghArgs(one.argv)?.[2])).toEqual(['9'])
  await ui.press({ key: 'tab:settings' })
  await ui.press({ key: 'manager-diffs' })
  expect(JSON.parse(f.files[CONFIG_PATH]!).managerDiffs).toBe(false)
  await ui.unmount()
})

const KNOWLEDGE = '/home/u/.claude/issue-desk-knowledge/App.md'

test('the knowledge file keeps sections, one comment per ref, and sends only live comments with secrets removed', () => {
  let text = setFocus('', 'Desktop agent first. The phone app is not the focus.')
  text = setComment(text, 'pr:acme/app#9', 'only finish the export')
  text = setComment(text, 'pr:acme/app#9', 'only finish the export, no new formats')
  text = setComment(text, 'issue:GONE-1', 'old')
  text = addNote(text, 'api_key = abc123')
  expect(focusOf(text)).toBe('Desktop agent first. The phone app is not the focus.')
  expect([...commentsOf(text)]).toEqual([['pr:acme/app#9', 'only finish the export, no new formats'], ['issue:GONE-1', 'old']])
  expect(sectionOf(text, 'Decisions')).toEqual([])
  const sent = knowledgeForModel(text, new Set(['pr:acme/app#9']))
  expect(sent).toContain('pr:acme/app#9')
  expect(sent).not.toContain('GONE-1')
  expect(sent).not.toContain('abc123')
  expect(setComment(text, 'pr:acme/app#9', '  ')).not.toContain('pr:acme/app#9')
})

test('a focus note and a row comment go into the knowledge file and start a run that carries them', async ($, on) => {
  const { f, calls } = managerFakes(on)
  const ui = await mountLoaded($, f)
  await wait(60)
  await ui.press({ key: 'tab:manager' })
  await ui.press({ key: 'mgr-focus' })
  await ui.input({ key: 'mgr-note', text: 'The phone app is not the focus.', kind: 'submit' })
  await wait(60)
  expect(sectionOf(f.files[KNOWLEDGE]!, 'Focus')).toEqual(['The phone app is not the focus.'])
  expect(calls).toHaveLength(2)
  expect(JSON.parse(calls[1].prompt).knowledge).toContain('The phone app is not the focus.')
  expect(await hasText(ui, /The phone app is not the focus\./)).toBe(true)
  await ui.press({ key: 'mgr-comment' })
  await ui.input({ key: 'mgr-note', text: 'Leave this one for Kim.', kind: 'submit' })
  await wait(60)
  expect([...commentsOf(f.files[KNOWLEDGE]!)]).toEqual([['pr:acme/app#9', 'Leave this one for Kim.']])
  expect(await hasText(ui, /✎ Leave this one for Kim\./)).toBe(true)
  await ui.unmount()
})

test('a suggested fact is added to Notes only on ✓, and ✕ dismisses it without touching the file', async ($, on) => {
  const { f } = managerFakes(on, {}, JSON.stringify({ ...SUMMARY, learned: ['PDF export uses weasyprint', 'Releases ship on Thursday'] }))
  const ui = await mountLoaded($, f)
  await wait(60)
  await ui.press({ key: 'tab:manager' })
  expect(await hasText(ui, /ADD TO KNOWLEDGE\?/)).toBe(true)
  await ui.press({ key: 'mgr-forget:1' })
  expect(f.files[KNOWLEDGE]).toBeUndefined()
  await ui.press({ key: 'mgr-learn:0' })
  expect(sectionOf(f.files[KNOWLEDGE]!, 'Notes')).toEqual(['- PDF export uses weasyprint'])
  expect(await hasText(ui, /ADD TO KNOWLEDGE\?/)).toBe(false)
  await ui.unmount()
})

test('the Knowledge tab shows each project file by section, + add writes a line under that section, and the next Manager run reads it', async ($, on) => {
  const { f, calls } = managerFakes(on)
  f.files[KNOWLEDGE] = setComment(setFocus('', 'Desktop agent first.'), 'pr:acme/app#9', 'only finish the export')
  const ui = await mountLoaded($, f)
  await wait(60)
  expect(await hasText(ui, /Knowledge 2/)).toBe(true)
  await ui.press({ key: 'tab:knowledge' })
  expect(await hasText(ui, /KNOWLEDGE · App/)).toBe(true)
  expect(await hasText(ui, /NOT DOING · 0/)).toBe(true)
  expect(await hasText(ui, /Desktop agent first\./)).toBe(true)
  expect(await hasText(ui, /✎ only finish the export/)).toBe(true)
  await ui.press({ key: 'mgr-kb:Not doing' })
  await ui.input({ key: 'mgr-note', text: 'The phone app', kind: 'submit' })
  await wait(60)
  expect(sectionOf(f.files[KNOWLEDGE]!, 'Not doing')).toEqual(['- The phone app'])
  expect(await hasText(ui, /NOT DOING · 1/)).toBe(true)
  expect(JSON.parse(calls.at(-1).prompt).knowledge).toContain('The phone app')
  await ui.press({ key: 'tab:manager' })
  expect(await hasText(ui, /OBJECTIVE/)).toBe(true)
  await ui.unmount()
})

const shift = async (ui: any) => (await ui.findAll({ type: 'Box' })).find((one: any) => one.props.position === 'relative' && one.props.top !== undefined)?.props.top

test('clampOffset keeps the page between its top and its last row', () => {
  expect(clampOffset(0, -3, 60, 30)).toBe(0)
  expect(clampOffset(10, 5, 60, 30)).toBe(15)
  expect(clampOffset(28, 5, 60, 30)).toBe(30)
  expect(clampOffset(0, 5, 20, 30)).toBe(0)
})

test('a wheel tick in the docked pane moves only the content: the tab bar and key line stay, a tab change starts at the top, and coming back keeps the place', async ($, on) => {
  const { f } = managerFakes(on)
  const ui = await mountLoaded($, f)
  await wait(60)
  await ui.press({ key: 'tab:manager' })
  const result = await $.ui.scroll({ component: 'Pane', requestId: 'desk', offset: 4, by: 4, bodyRows: 30, contentRows: 60, origin: { kind: 'person' } })
  expect(f.hostOffsets?.at(-1)).toBe(0)
  expect(await shift(ui)).toBe(-4)
  expect(await hasText(ui, /OBJECTIVE/)).toBe(true)
  expect(await ui.find({ key: 'tab:manager' })).toBeDefined()
  expect(await ui.find({ key: 'next-tab' })).toBeDefined()
  await ui.press({ key: 'tab:knowledge' })
  expect(await shift(ui)).toBe(-0)
  await ui.press({ key: 'tab:manager' })
  expect(await shift(ui)).toBe(-4)
  await ui.unmount()
})

test('desk-tagged names keep their meaning: a tagged review is a review, a tagged arch run is not a work chat, a tagged code chat is', () => {
  expect(isReview('desk · review · app#12')).toBe(true)
  expect(isWorkChat('desk · arch · app sync')).toBe(false)
  expect(isWorkChat('desk · code · ACME-12')).toBe(true)
  expect(isWorkChat('code · ACME-12')).toBe(true)
})

test('githubLogins in the desk config count as me, beside the gh accounts', async ($, on) => {
  const { f, calls } = managerFakes(on, {})
  f.files[CONFIG_PATH] = JSON.stringify({ ...JSON.parse(config()), githubLogins: ['kim'] })
  const base = f.run
  f.run = argv => {
    const args = ghArgs(argv) ?? []
    if (args[0] === 'pr' && args[1] === 'list' && args.includes('open') && !args.includes('--search')) return { exitCode: 0, stdout: JSON.stringify([prJson(10, { headRefOid: 'b2', author: { login: 'kim' } })]) }
    return base(argv)
  }
  const ui = await mountLoaded($, f)
  await wait(80)
  expect(JSON.parse(calls[0].prompt).prs.find((one: any) => one.ref === 'pr:acme/app#10').mine).toBe(true)
  await ui.unmount()
})

test('chat on the Manager tab starts one manager chat from home that knows the knowledge file but does not carry it', async ($, on) => {
  const { f } = managerFakes(on)
  const gh = f.run
  f.run = (argv, cwd) => (argv[0] === 'claude' ? { exitCode: 0, stdout: 'eeeeeeee\n' } : gh(argv, cwd))
  f.files[KNOWLEDGE] = '## Not doing\n- SECRET RULE TEXT\n'
  const ui = await mountLoaded($, f)
  await wait(60)
  await ui.press({ key: 'tab:manager' })
  await ui.press({ key: 'mgr-chat' })
  await wait(60)
  const launched = f.ran.filter(one => one.argv[0] === 'claude')
  expect(launched).toHaveLength(1)
  expect(launched[0]!.argv.slice(0, 4)).toEqual(['claude', '--bg', '-n', 'desk · manager · App'])
  expect(launched[0]!.cwd).toBe('/home/u')
  const prompt = launched[0]!.argv.at(-1)!
  expect(prompt).toContain(KNOWLEDGE)
  expect(prompt).toContain('/home/u/.claude/issue-desk-manager.json')
  expect(prompt).toContain('## Not doing')
  expect(prompt).not.toContain('SECRET RULE TEXT')
  expect(isWorkChat('desk · manager · App')).toBe(false)
  await ui.unmount()
})

test('a running manager chat shows on the Manager tab with its question, and chat no longer starts a second one', async ($, on) => {
  const { f } = managerFakes(on)
  const gh = f.run
  const agents = JSON.stringify([{ id: 'ffffffff', sessionId: 'mm', name: 'desk · manager · App', state: 'blocked', startedAt: Date.now() - 60_000, cwd: '/home/u' }])
  f.run = (argv, cwd) => (argv.join(' ') === '/bin/zsh -lc claude agents --json' ? { exitCode: 0, stdout: agents } : gh(argv, cwd))
  f.files['*/jobs/ffffffff/state.json'] = JSON.stringify({ needs: 'Drop the phone app from this cycle?' })
  const ui = await mountLoaded($, f)
  await wait(60)
  await ui.press({ key: 'tab:manager' })
  await wait(60)
  expect(await hasText(ui, /Agent waiting on you/)).toBe(true)
  expect(await hasText(ui, /Drop the phone app from this cycle\?/)).toBe(true)
  const all = await keys(ui)
  expect(all).toContain('reply')
  expect(all).not.toContain('mgr-chat')
  await ui.unmount()
})
