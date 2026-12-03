import { expect, test } from 'claude-code/testing'

import { htmlToText } from '../hooks/agenda'
import { replyIcon } from '../hooks/icon'
import { OWN_PANES, contextGrid, formatTokens } from '../hooks/sessions'
import { lineCounts, parseStatus, statusColor } from '../hooks/prs'

test('a reply gets ✓ for a result, ✗ for a failure, ? for a question or input need, ▸ otherwise', () => {
  expect(replyIcon('Checked it.\n\nresult: the bar is fixed')).toEqual({ glyph: '✓', color: 'success' })
  expect(replyIcon('failed: no such repo')).toEqual({ glyph: '✗', color: 'error' })
  expect(replyIcon('needs input: which repo')).toEqual({ glyph: '?', color: 'warning' })
  expect(replyIcon('Which style do you want?\n')).toEqual({ glyph: '?', color: 'warning' })
  expect(replyIcon('Next I will read the hook.')).toEqual({ glyph: '▸', isDim: true })
  expect(replyIcon('Is this? No, it is a statement.')).toEqual({ glyph: '▸', isDim: true })
})

test('the first block of a reply draws its icon before the text', async ($, on) => {
  base(on)
  on('ui.render', { component: 'AssistantMessage' }, () => {
    throw new Error('no implementation for ui.render')
  })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const first = await $.ui.mount({ plugin: 'activity-pane', component: 'AssistantMessage', requestId: 'r1', surface: 'terminal', props: { text: 'All set.\n\nresult: done', isFirstOfReply: true } } as never)
  const texts = (await first.findAll({ type: 'Text' })).map((one: any) => [one.text, one.props?.color ?? one.color])
  expect(texts[0]).toEqual(['✓', 'success'])
  const row = (await first.find({ type: 'Box' })) as any
  expect(row?.props?.marginTop ?? row?.marginTop).toBe(1)
  expect(((await first.find({ type: 'Markdown' })) as any)?.props?.text ?? ((await first.find({ type: 'Markdown' })) as any)?.text).toBe('All set.\n\nresult: done')
  await first.unmount()
})

const PANE = {
  plugin: 'activity-pane',
  component: 'Pane',
  requestId: 'activity',
  surface: 'terminal',
  props: { title: 'Files', isFocused: false, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
} as const

const PR_PANE = { ...PANE, requestId: 'prs', props: { ...PANE.props, title: 'PRs' } } as const

function base(on: any, opened: unknown[] = []) {
  on('command.register', () => ({ value: { command: 'activity' } }))
  on('ui.open', (_: unknown, e: unknown) => (opened.push(e), { value: { isPlaced: true } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('ui.render', { component: 'SessionMode' }, ($: any, e: any) => {
    if (e.surface !== 'terminal') throw new Error('no implementation for ui.render')
    const { Text } = $.ui.resolve(e)
    return <Text dimColor>{e.props.modes.join(' & ')}</Text>
  })
}

test('empty pane says so', async ($, on) => {
  base(on)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(PANE)
  expect((await ui.find({ type: 'Text', text: /No files changed/ }))?.text).toBe('No files changed yet.')
  await ui.unmount()
})

test('only successful file edits are listed, and a click swaps the list for the diff', async ($, on) => {
  base(on)
  let n = 0
  on('tool.call', () => (++n === 3 ? { deny: 'no' } : { result: {}, text: 'ok' }))
  const file = ['l1', 'l2', 'l3', 'l4', 'l5', 'const x = new line here', 'l7', 'l8', 'l9', 'l10'].join('\n') + '\n'
  on('fs.read', () => ({ value: file }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'old line', new_string: 'new line' } as never)
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.tool.call({ tool: 'Write', file_path: '/repo/denied.ts', content: 'x' } as never)

  const ui = await $.ui.mount(PANE)
  const row = await ui.find({ type: 'Button', text: /a\.ts/ })
  expect(row?.text).toContain('+1 -1')
  expect(await ui.find({ type: 'Button', text: /denied|ls/ })).toBeUndefined()

  await ui.press({ key: row!.key! })
  expect(await ui.find({ type: 'Button', text: /a\.ts/ })).toBeUndefined()
  const code = (await ui.find({ type: 'Code' })) as any
  expect(code?.props?.format ?? code?.format).toBe('diff')
  expect(code?.props?.source ?? code?.source).toBe(
    ['@@ -3,7 +3,7 @@', ' l3', ' l4', ' l5', '-const x = old line here', '+const x = new line here', ' l7', ' l8', ' l9'].join('\n'),
  )

  const back = await ui.find({ type: 'Button', text: /Back/ })
  await ui.press({ key: back!.key! })
  expect(await ui.find({ type: 'Button', text: /a\.ts/ })).toBeDefined()
  await ui.unmount()
})

test('a shell block in a reply gets an inline Run button that shows its output', async ($, on) => {
  base(on)
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'hi', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const msg = await $.ui.mount({
    plugin: 'activity-pane',
    component: 'AssistantMessage',
    requestId: 'm1',
    surface: 'terminal',
    props: { text: 'Try:\n```bash\necho hi\n```\n```python\nprint(1)\n```', isFirstOfReply: true },
  } as never)
  const buttons = await msg.findAll({ type: 'Button' })
  expect(buttons.map(b => b.text)).toEqual(['▶ Run', '▶ Run → Claude', '⧉ Copy'])
  await msg.press({ key: buttons[0]!.key! })
  expect((await msg.find({ type: 'Text', text: /^hi$/ }))?.text).toBe('hi')
  expect((await msg.find({ type: 'Button', text: /Run again/ }))?.text).toContain('✓')
  await msg.unmount()
})

function shellReply(requestId: string, command: string) {
  return {
    plugin: 'activity-pane',
    component: 'AssistantMessage',
    requestId,
    surface: 'terminal',
    props: { text: '```bash\n' + command + '\n```', isFirstOfReply: true },
  } as never
}

test('Run → Claude runs the block and sends its output to the model once', async ($, on) => {
  base(on)
  const sent: string[] = []
  on('process.run', () => ({ value: { exitCode: 2, stdout: 'out', stderr: 'boom', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('prompt.submit', (_: unknown, e: { text: string }) => (sent.push(e.text), { text: e.text }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const msg = await $.ui.mount(shellReply('m2', 'make test'))
  await msg.press({ key: (await msg.find({ type: 'Button', text: /Run → Claude/ }))!.key! })
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('make test')
  expect(sent[0]).toContain('exit 2')
  expect(sent[0]).toContain('out\nboom')
  const done = await msg.find({ type: 'Button', text: /Sent to Claude/ })
  expect(done?.text).toBe('✓ Sent to Claude')
  await msg.press({ key: done!.key! })
  expect(sent).toHaveLength(1)
  await msg.unmount()
})

test('a plain Run sends nothing until Send to Claude is pressed', async ($, on) => {
  base(on)
  const sent: string[] = []
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'hi', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('prompt.submit', (_: unknown, e: { text: string }) => (sent.push(e.text), { text: e.text }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const msg = await $.ui.mount(shellReply('m3', 'echo hi'))
  await msg.press({ key: (await msg.find({ type: 'Button', text: /^▶ Run$/ }))!.key! })
  expect(sent).toHaveLength(0)
  await msg.press({ key: (await msg.find({ type: 'Button', text: /Send to Claude/ }))!.key! })
  expect(sent).toHaveLength(1)
  expect(sent[0]).toContain('exit 0')
  await msg.unmount()
})

test('PRs the session creates or pushes are listed, a view adds nothing, a press opens its Graphite page, ⧉ copies one link or all, and the links switch picks Graphite or GitHub', async ($, on) => {
  base(on)
  const copied: string[] = []
  on('ui.copy', (_: unknown, e: any) => (copied.push(e.text), { value: { isCopied: true } }))
  on('ui.toast', () => ({ value: undefined }))
  const saved: unknown[] = []
  on('store.get', () => ({ value: null }))
  on('store.set', (_: unknown, e: any) => (saved.push(e.value), { value: undefined }))
  const outputs: Record<string, string> = {
    'gh pr create --fill': 'https://github.com/acme/app/pull/42\n',
    'gh pr view 9': 'https://github.com/acme/app/pull/9',
    'gt submit --stack': 'feat-a: https://app.graphite.com/github/pr/acme/app/40 (updated)\nfeat-b: https://app.graphite.com/github/pr/acme/app/43 (created)',
    'cd repo && gt ss': 'feat-b: https://app.graphite.com/github/pr/acme/app/43 (created)',
  }
  on('tool.call', (_: unknown, e: any) => ({ result: {}, text: outputs[e.command] ?? '' }))
  const argvs: string[][] = []
  on('process.run', (_: unknown, e: any) => (argvs.push(e.argv ?? e.command ?? e.cmd), { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  for (const command of Object.keys(outputs)) {
    await $.tool.call({ tool: 'Bash', command })
  }

  const ui = await $.ui.mount(PR_PANE)
  const rows = await ui.findAll({ type: 'Button' })
  expect(rows.map((one: any) => one.text)).toEqual(['[graphite]', 'github', '⧉ Copy all', 'acme/app#42', '⧉', 'acme/app#40', '⧉', 'acme/app#43', '⧉'])
  await ui.press({ key: 'pr:acme/app#43' })
  expect(argvs.at(-1)).toEqual(['open', 'https://app.graphite.com/github/pr/acme/app/43'])
  await ui.press({ key: 'copy:acme/app#42' })
  await ui.press({ key: 'pr-copy-all' })
  expect(copied).toEqual(['https://app.graphite.com/github/pr/acme/app/42', 'https://app.graphite.com/github/pr/acme/app/42\nhttps://app.graphite.com/github/pr/acme/app/40\nhttps://app.graphite.com/github/pr/acme/app/43'])
  await ui.press({ key: 'host:github' })
  expect(saved).toEqual(['github'])
  expect((await ui.find({ type: 'Text', text: '[github]' }))?.text).toBe('[github]')
  await ui.press({ key: 'copy:acme/app#43' })
  expect(copied.at(-1)).toBe('https://github.com/acme/app/pull/43')
  await ui.press({ key: 'pr:acme/app#43' })
  expect(argvs.at(-1)).toEqual(['open', 'https://github.com/acme/app/pull/43'])
  await ui.unmount()

})

test('a push whose output shows no PR link lists the PR of the branch, looked up in the folder it cd-ed into', async ($, on) => {
  base(on)
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'CLAUDE_JOB_DIR' ? '/jobs/x' : '/Users/me' }))
  on('tool.call', () => ({ result: {}, text: 'WARNING: diverged branch\nedited 1310' }))
  const runs: { argv: string[]; cwd?: string }[] = []
  on('process.run', (_: unknown, e: any) => {
    runs.push({ argv: e.argv, cwd: e.init?.cwd ?? e.cwd })
    const isLookup = e.argv?.at(-1)?.includes('-q .url')
    return { value: { exitCode: isLookup ? 0 : 1, stdout: isLookup ? 'https://github.com/acme/app/pull/1310\n' : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'git status' })
  await $.tool.call({ tool: 'Bash', command: 'cd $CLAUDE_JOB_DIR/wt/hw-f && gt submit --no-edit 2>&1 | tail -2' })
  for (let i = 0; i < 200; i++) await Promise.resolve()

  const lookups = runs.filter(one => one.argv?.at(-1)?.includes('-q .url'))
  expect(lookups.map(one => one.cwd)).toEqual(['/jobs/x/wt/hw-f'])
  const ui = await $.ui.mount(PR_PANE)
  expect((await ui.findAll({ type: 'Button' })).map((one: any) => one.text)).toContain('acme/app#1310')
  await ui.unmount()
})

test('a long path outside the project keeps its file name, home as ~ and leading folders cut to …/', async ($, on) => {
  base(on)
  on('env.get', () => ({ value: '/Users/me' }))
  on('tool.call', () => ({ result: {}, text: 'ok' }))
  on('fs.read', () => ({ value: '' }))
  const deep = '/Users/me/.claude/mods/activity-pane/some/deeply/nested/folder/for/testing/activity.test.tsx'
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: deep, content: 'a\nb' } as never)
  await $.tool.call({ tool: 'Write', file_path: '/Users/me/notes.md', content: 'x' } as never)

  const ui = await $.ui.mount(PANE)
  const long = await ui.find({ type: 'Button', text: /activity\.test\.tsx/ })
  expect(long?.text).toMatch(/^…\/.*\/testing\/activity\.test\.tsx {2,}\+2 -0 ›$/)
  expect(long!.text!.length).toBe(60)
  const short = await ui.find({ type: 'Button', text: /notes\.md/ })
  expect(short?.text).toMatch(/^~\/notes\.md {2,}\+1 -0 ›$/)
  expect(short!.text!.length).toBe(long!.text!.length)
  await ui.unmount()
})

test('file counts sit in one right-hand column, + right-aligned and - left-aligned', async ($, on) => {
  base(on)
  on('tool.call', () => ({ result: {}, text: 'ok' }))
  on('fs.read', () => ({ value: '' }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Write', file_path: '/repo/a.ts', content: 'x\n'.repeat(120) } as never)
  await $.tool.call({ tool: 'Write', file_path: '/repo/src/longer/b.ts', content: 'y' } as never)

  const ui = await $.ui.mount(PANE)
  const rows = (await ui.findAll({ type: 'Button' })).map((one: any) => one.text as string)
  expect(rows).toHaveLength(2)
  expect(new Set(rows.map(row => row.length)).size).toBe(1)
  expect(new Set(rows.map(row => row.indexOf('-'))).size).toBe(1)
  expect(rows.find(row => row.includes('b.ts'))).toMatch(/ {2}\+1 -0 ›$/)
  await ui.unmount()
})

test('gh JSON becomes line counts, check counts with pending ones apart, and the review state', () => {
  const json = JSON.stringify({
    title: 'feat: x',
    state: 'OPEN',
    isDraft: false,
    additions: 1024,
    deletions: 15,
    reviewDecision: 'APPROVED',
    statusCheckRollup: [{ conclusion: 'SUCCESS' }, { conclusion: 'SKIPPED' }, { state: 'NEUTRAL' }, { conclusion: 'FAILURE' }, { status: 'IN_PROGRESS', conclusion: '' }],
  })
  expect(parseStatus(json, 1)).toEqual({ title: 'feat: x', state: 'OPEN', isDraft: false, additions: 1024, deletions: 15, review: 'APPROVED', passed: 3, failed: 1, total: 5, fetchedAt: 1 })
  expect(lineCounts('@@ -1,2 +1,3 @@\n a\n-b\n+c\n+d')).toEqual({ added: 2, removed: 1 })
  const base = parseStatus(json, 1)
  expect(statusColor(base)).toBe('error')
  expect(statusColor({ ...base, failed: 0, passed: 4, total: 5 })).toBe('warning')
  expect(statusColor({ ...base, failed: 0, passed: 5, total: 5 })).toBe('success')
  expect(statusColor({ ...base, failed: 0, passed: 5, total: 5, review: 'REVIEW_REQUIRED' })).toBe('suggestion')
  expect(statusColor({ ...base, state: 'MERGED', failed: 0 })).toBe('merged')
})

test('a new PR gets its title, line counts, checks and review drawn in color', async ($, on) => {
  base(on)
  const rollup = [{ conclusion: 'SUCCESS' }, { conclusion: 'SUCCESS' }, { conclusion: '' }]
  const gh = { title: 'fix(billing): balance', state: 'OPEN', isDraft: false, additions: 86, deletions: 5, reviewDecision: 'APPROVED', statusCheckRollup: rollup }
  const argvs: string[][] = []
  on('process.run', (_: unknown, e: any) => (argvs.push(e.argv ?? e.command ?? e.cmd), { value: { exitCode: 0, stdout: JSON.stringify(gh), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('tool.call', () => ({ result: {}, text: 'https://github.com/acme/app/pull/1078\n' }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })
  await new Promise(resolve => (globalThis as any).setTimeout(resolve, 20))

  expect(argvs.at(-1)?.slice(-2)).toEqual(['acme/app', '1078'])
  const ui = await $.ui.mount(PR_PANE)
  const row = (await ui.find({ type: 'Button', key: 'pr:acme/app#1078' } as never)) as any
  expect(row?.text).toBe('#1078 fix(billing): balance')
  const texts = (await ui.findAll({ type: 'Text' })).map((one: any) => [one.text, one.props?.color ?? one.color])
  expect(texts).toEqual(expect.arrayContaining([['+86', 'success'], ['-5', 'error'], ['2/3', 'warning'], ['approved', 'success']]))
  await ui.unmount()
})

const MESSAGE = (text: string) =>
  ({ plugin: 'activity-pane', component: 'AssistantMessage', requestId: 'm2', surface: 'terminal', props: { text, isFirstOfReply: true } }) as never

test('a mermaid block is drawn as ASCII, with copy buttons for the drawing and the source', async ($, on) => {
  base(on)
  const stdins: string[] = []
  const copied: string[] = []
  on('process.run', (_: unknown, e: any) => ((e.init?.stdin ?? e.stdin) !== undefined && stdins.push(e.init?.stdin ?? e.stdin), { value: { exitCode: 0, stdout: '┌───┐\n│ A │\n└───┘\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('ui.copy', (_: unknown, e: any) => (copied.push(e.text), { value: { isCopied: true } }))
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const msg = await $.ui.mount(MESSAGE('Here:\n```mermaid\ngraph LR\nA --> B\n```\ndone'))
  await new Promise(resolve => (globalThis as any).setTimeout(resolve, 20))
  expect(stdins).toEqual(['graph LR\nA --> B'])
  expect((await msg.find({ type: 'Text', text: /│ A │/ }))?.text).toBe('│ A │')

  await msg.press({ key: (await msg.find({ type: 'Button', text: /^⧉ Copy$/ }))!.key! })
  await msg.press({ key: (await msg.find({ type: 'Button', text: /Copy mermaid/ }))!.key! })
  expect(copied).toEqual(['┌───┐\n│ A │\n└───┘', 'graph LR\nA --> B'])
  await msg.unmount()
})

test('a markdown table is redrawn with box lines that fit the width, and copies', async ($, on) => {
  base(on)
  const copied: string[] = []
  on('ui.copy', (_: unknown, e: any) => (copied.push(e.text), { value: { isCopied: true } }))
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const table = '| Name | Notes |\n|---|---|\n| **a** | short |\n| b | a much longer note that has to wrap inside its column because the whole table is wider than the room it gets |'
  const msg = await $.ui.mount(MESSAGE(`Intro\n\n${table}\n\nAfter`))
  const lines = (await msg.findAll({ type: 'Text' })).map(t => t.text!).filter(t => /^[┌│├└]/.test(t))
  expect(lines[0]!.startsWith('┌')).toBe(true)
  expect(lines.at(-1)!.startsWith('└')).toBe(true)
  expect(lines.some(l => l.includes('│ a ') && !l.includes('**'))).toBe(true)
  expect(Math.max(...lines.map(l => l.length))).toBeLessThanOrEqual(74)
  expect(lines.length).toBeGreaterThan(6)

  await msg.press({ key: (await msg.find({ type: 'Button', text: /Copy markdown/ }))!.key! })
  expect(copied).toEqual([table])
  await msg.unmount()
})

const iso = (ms: number) => new Date(Math.floor(ms / 60_000) * 60_000).toISOString().replace('.000Z', '+00:00')
const wait = (ms: number) => new Promise(resolve => (globalThis as any).setTimeout(resolve, ms))
const calendarText = (data: any) => (data?.calendar ?? []).map((part: any) => part.text).join(' · ')

function footerWrites(on: any) {
  const writes: { path: string; data: any }[] = []
  on('session.id', () => ({ value: 's1' }))
  on('fs.write', (_: unknown, e: any) => (writes.push({ path: e.path, data: JSON.parse(e.text) }), { value: undefined }))

  return writes
}

test('the footer file gets the meetings left today, on one line', async ($, on) => {
  base(on)
  const writes = footerWrites(on)
  const at = Date.now()
  const events = [
    { id: 'past', summary: 'Already over', start: { dateTime: iso(at - 3 * 3_600_000) }, end: { dateTime: iso(at - 2 * 3_600_000) } },
    { id: 'skip', summary: 'I declined', start: { dateTime: iso(at + 600_000) }, end: { dateTime: iso(at + 1_200_000) }, attendees: [{ self: true, responseStatus: 'declined' }] },
    { id: 'next', summary: 'Design review', start: { dateTime: iso(at + 1_800_000) }, end: { dateTime: iso(at + 2_400_000) } },
    { id: 'later', summary: 'Sync', start: { dateTime: iso(at + 2_700_000) }, end: { dateTime: iso(at + 3_000_000) } },
    { id: 'allday', summary: 'Holiday', start: { date: '2030-01-01' }, end: { date: '2030-01-02' } },
  ]
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: JSON.stringify({ events }) }], isError: false } }))
  on('tool.call', () => ({ result: {}, text: 'ok' }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await wait(20)
  await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' } as never)

  const last = writes.at(-1)!
  expect(last.path.endsWith('/cache/activity-footer/s1.json')).toBe(true)
  expect(calendarText(last.data)).toMatch(/^◷ \d\d:\d\d Design review \(in (29|30)m\) · \d\d:\d\d Sync$/)
  expect(calendarText(last.data)).not.toMatch(/declined|Already over|Holiday/)
})

test('a calendar error lands in the footer file with its reason, not as a throw', async ($, on) => {
  base(on)
  const writes = footerWrites(on)
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: 'not connected' }], isError: true } }))
  on('clock.after', () => ({ value: undefined }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await wait(20)
  expect(calendarText(writes.at(-1)?.data)).toBe('◷ calendar unavailable: not connected')
})

test('a calendar that is not connected yet is retried, and the footer gets the meetings once it answers', async ($, on) => {
  base(on)
  const writes = footerWrites(on)
  const at = Date.now()
  const events = [{ id: 'next', summary: 'Design review', start: { dateTime: iso(at + 1_800_000) }, end: { dateTime: iso(at + 2_400_000) } }]
  let calls = 0
  on('mcp.call', () => {
    calls++
    if (calls <= 4) {
      throw new Error('no connected MCP tool "list_events" on a server named claude.ai Google Calendar')
    }

    return { value: { content: [{ type: 'text', text: JSON.stringify({ events }) }], isError: false } }
  })
  on('clock.after', () => ({ value: undefined }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await wait(20)
  expect(calls).toBe(5)
  expect(writes.some(w => /unavailable/.test(calendarText(w.data)))).toBe(false)
  expect(calendarText(writes.at(-1)?.data)).toMatch(/Design review/)
})

test('with the calendar down, the cached meetings show with a countdown, marked cached', async ($, on) => {
  base(on)
  const writes = footerWrites(on)
  const at = Date.now()
  const meetings = [{ id: 'next', title: 'Design review', start: iso(at + 3_600_000), end: iso(at + 4_200_000), url: null }]
  const store = new Map<string, unknown>([['agenda', { meetings, fetchedAt: at - 20 * 60_000 }]])
  on('store.get', (_: unknown, e: any) => ({ value: store.get(e.key) ?? null }))
  on('store.set', (_: unknown, e: any) => (store.set(e.key, e.value), { value: undefined }))
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: 'not connected' }], isError: true } }))
  on('clock.after', () => ({ value: undefined }))
  const ticks: (() => unknown)[] = []
  on('clock.every', (_: unknown, e: any) => (ticks.push(e.fn), { value: undefined }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await wait(30)

  const first = calendarText(writes.at(-1)!.data)
  expect(first).toMatch(/^◷ \d\d:\d\d Design review \(in (59m|1h)\) · cached 20m ago$/)
})

test('a live fetch is saved to the store for the next session', async ($, on) => {
  base(on)
  footerWrites(on)
  const at = Date.now()
  const events = [{ id: 'next', summary: 'Design review', start: { dateTime: iso(at + 1_800_000) }, end: { dateTime: iso(at + 2_400_000) } }]
  const saved: any[] = []
  on('store.get', () => ({ value: null }))
  on('store.set', (_: unknown, e: any) => (saved.push(e), { value: undefined }))
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: JSON.stringify({ events }) }], isError: false } }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await wait(20)
  expect(saved.at(-1)?.key).toBe('agenda')
  expect(saved.at(-1)?.value.meetings.map((m: any) => m.title)).toEqual(['Design review'])
})

test('each meeting in the footer carries its join link', async ($, on) => {
  base(on)
  const writes = footerWrites(on)
  const at = Date.now()
  const events = [
    { id: 'a', summary: 'Design review', start: { dateTime: iso(at + 1_800_000) }, end: { dateTime: iso(at + 2_400_000) }, conferenceUrl: 'https://meet.google.com/abc' },
    { id: 'b', summary: 'Sync', start: { dateTime: iso(at + 2_700_000) }, end: { dateTime: iso(at + 3_000_000) }, htmlLink: 'https://calendar.google.com/event?eid=b' },
  ]
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: JSON.stringify({ events }) }], isError: false } }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await wait(20)
  expect(writes.at(-1)?.data.calendar.map((part: any) => part.url)).toEqual(['https://meet.google.com/abc', 'https://calendar.google.com/event?eid=b'])
})

test('the Files and PRs buttons at the end of the mode line count their items and toggle their own panes', async ($, on) => {
  const opened: unknown[] = []
  base(on, opened)
  const closed: unknown[] = []
  let shown = false
  on('ui.panes', () => ({ value: shown ? [{ id: 'activity', title: 'Files', isShown: true, isFocused: false, isPlaced: true }] : [] }))
  on('ui.close', (_: unknown, e: unknown) => (closed.push(e), { value: undefined }))
  on('tool.call', (_: unknown, e: any) => ({ result: {}, text: e.tool === 'Bash' ? 'https://github.com/acme/app/pull/7' : 'ok' }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Edit', file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' } as never)
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })

  const footer = await $.ui.mount({ plugin: 'activity-pane', component: 'SessionMode', surface: 'terminal', props: { modes: ['focus'] } } as never)
  expect((await footer.find({ type: 'Text', text: /focus/ }))?.text).toBe('focus')
  const [button, prsButton] = await footer.findAll({ type: 'Button' })
  expect([button!.text, prsButton!.text]).toEqual(['Files 1 ›', 'PRs 1 ›'])
  const before = opened.length
  await footer.press({ key: button!.key! })
  expect(opened.length).toBe(before + 1)
  shown = true
  await footer.press({ key: button!.key! })
  expect(closed.length).toBe(1)
  await footer.press({ key: prsButton!.key! })
  expect((opened.at(-1) as any)?.id).toBe('prs')
  await footer.unmount()

  const desktop = await $.ui.mount({ plugin: 'activity-pane', component: 'SessionMode', surface: 'desktop', props: { modes: [] } } as never)
  expect(await desktop.find({ type: 'Button' })).toBeUndefined()
  await desktop.unmount()
})

test('with a footer layout from the status line, the Files button sits after the status text and the Compass button', async ($, on) => {
  base(on)
  on('session.id', () => ({ value: 's1' }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.read', (_: unknown, e: any, next: any) =>
    e.path === '/home/u/.claude/cache/footer-layout/s1.json'
      ? { value: JSON.stringify({ rows: [{ top: 0, col: 30, keys: ['session-compass', 'activity'] }], widths: { 'session-compass': 11 } }) }
      : e.path === '/home/u/.claude/cache/session-compass-footer/s1.json'
        ? { value: JSON.stringify({ buttonWidth: 15 }) }
        : next(e),
  )
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const footer = await $.ui.mount({ plugin: 'activity-pane', component: 'SessionMode', surface: 'terminal', props: { modes: [] }, viewport: { columns: 75, rows: 40 } } as never)
  const box = (await footer.findAll({ type: 'Box' })).find((one: any) => one.props?.position === 'absolute') as any
  expect(box?.props).toMatchObject({ top: 0, left: 30 + 15 + 2 + 2 - (75 - 3), width: 'Files ›'.length + 2 + 'PRs ›'.length + 2 + 'desk 99 ●'.length })
  expect((await footer.find({ type: 'Button' }))?.text).toBe('Files ›')
  await footer.unmount()
})

test('a file with many changes shows every change in its diff view', async ($, on) => {
  base(on)
  on('tool.call', () => ({ result: {}, text: 'ok' }))
  on('fs.read', () => ({ value: 'a\nb\nc\n' }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  for (let i = 0; i < 5; i++) {
    await $.tool.call({ tool: 'Edit', file_path: '/repo/many.ts', old_string: `old ${i}`, new_string: `new ${i}` } as never)
  }
  const ui = await $.ui.mount(PANE)
  const row = await ui.find({ type: 'Button', text: /many\.ts/ })
  expect(row?.text).toContain('+5 -5')
  await ui.press({ key: row!.key! })
  expect((await ui.findAll({ type: 'Code' })).length).toBe(5)
  expect((await ui.find({ type: 'Text', text: /Edit 5\/5/ }))?.text).toBe('Edit 5/5')
  await ui.unmount()
})

test('opening or closing Files never asks the status line to drop rows, the buttons keep their own line', async ($, on) => {
  const opened: unknown[] = []
  base(on, opened)
  const writes = footerWrites(on)
  let closes = 0
  on('ui.panes', () => ({ value: opened.length > closes ? [{ id: 'activity', title: 'Files', isShown: true, isFocused: true, isPlaced: true }] : [] }))
  on('ui.close', () => (closes++, { value: undefined }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const footer = await $.ui.mount({ plugin: 'activity-pane', component: 'SessionMode', surface: 'terminal', props: { modes: [] } } as never)
  const button = (await footer.find({ type: 'Button' }))!

  await footer.press({ key: button!.key! })
  expect(writes.at(-1)?.data).not.toHaveProperty('isCompact')

  await footer.press({ key: button!.key! })
  expect(writes.at(-1)?.data).not.toHaveProperty('isCompact')
  expect(writes.at(-1)?.data.buttonWidth).toBe('Files ›'.length + 2 + 'PRs ›'.length + 2 + 'desk 99 ●'.length)
  await footer.unmount()
})

test('the mode row drops the shortcut hint so the footer buttons keep their row', async ($, on) => {
  base(on)
  const drawn: string[] = []
  on('ui.render', ($: any, e: any) => {
    drawn.push(e.props.hint)
    const { Text } = $.ui.resolve(e)
    return <Text>{e.props.hint}</Text>
  })
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const hint = (text: string) => ({ plugin: 'activity-pane', component: 'PromptHint', requestId: 'hint', surface: 'terminal', props: { isDraft: false, isWorking: false, hint: text } }) as never
  for (const text of ['(shift+tab to cycle) · ← 6 agents', '(shift+tab to cycle)', '? for shortcuts', '⏵⏵ auto mode on · PR #16']) {
    const ui = await $.ui.mount(hint(text))
    await ui.unmount()
  }
  expect(drawn).toEqual(['← 6 agents', '(shift+tab to cycle)', '? for shortcuts', '⏵⏵ auto mode on'])
})

const SESSIONS = { ...PANE, requestId: 'sessions', props: { ...PANE.props, title: 'Sessions' } } as const
const AGENTS = [
  { id: 'aaaaaaaa', sessionId: 'aaaaaaaa-1', name: 'review · billing page', state: 'blocked', startedAt: 0 },
  { id: 'bbbbbbbb', sessionId: 'me-1', name: 'code · this one', state: 'working', startedAt: 0 },
  { id: 'cccccccc', sessionId: 'cccccccc-1', name: 'general · finished', state: 'done', startedAt: 0 },
  { id: 'dddddddd', sessionId: 'dddddddd-1', name: 'code · busy elsewhere', state: 'working', startedAt: 0 },
]

function sessionFakes(on: any, argvs: string[][], commands: unknown[]) {
  on('session.id', () => ({ value: 'me-1' }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('ui.toast', () => ({ value: undefined }))
  on('fs.write', () => ({ value: undefined }))
  on('command.run', (_: unknown, e: any) => (commands.push({ command: e.command, args: e.args }), { value: {} }))
  on('process.run', (_: unknown, e: any) => {
    const argv = e.argv ?? e.command ?? e.cmd
    argvs.push(argv)
    return { value: { exitCode: 0, stdout: String(argv).includes('agents --json') ? JSON.stringify(AGENTS) : '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
}

test('the Sessions pane groups sessions, keeps its own session safe, and ✗ stops a session only after a stop? confirm', async ($, on) => {
  base(on)
  const argvs: string[][] = []
  sessionFakes(on, argvs, [])
  on('fs.read', () => ({ value: '' }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await new Promise(resolve => (globalThis as any).setTimeout(resolve, 20))
  const STOP = (id: string) => ['/bin/zsh', '-lc', 'claude stop "$1"', 'zsh', id]

  const ui = await $.ui.mount(SESSIONS)
  const texts = (await ui.findAll({ type: 'Text' })).map((one: any) => one.text as string)
  expect(texts.some(text => text.includes('review · billing page'))).toBe(true)
  expect(texts.some(text => text.includes('this one'))).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'stop:bbbbbbbb' } as never)).toBeUndefined()
  expect(texts.some(text => text.includes('general · finished'))).toBe(false)

  const before = argvs.length
  await ui.press({ key: 'stop:aaaaaaaa' })
  expect(argvs.length).toBe(before)
  expect((await ui.find({ type: 'Button', text: /stop\?/ }))?.text).toBe('✗ stop?')
  await ui.press({ key: 'stop:aaaaaaaa' })
  expect(argvs[before]).toEqual(STOP('aaaaaaaa'))

  await ui.press({ key: 'stop:dddddddd' })
  await ui.press({ key: 'stop:dddddddd' })
  expect(argvs).toContainEqual(STOP('dddddddd'))
  expect(argvs.flat()).not.toContain('rm')

  await ui.press({ key: 'done-toggle' })
  expect((await ui.findAll({ type: 'Text' })).some((one: any) => String(one.text).includes('general · finished'))).toBe(true)
  await ui.press({ key: 'stop:cccccccc' })
  expect(argvs).not.toContainEqual(STOP('cccccccc'))
  await ui.press({ key: 'stop:cccccccc' })
  expect(argvs).toContainEqual(STOP('cccccccc'))
  await ui.unmount()
})

function rowLayout(on: any) {
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.read', (_: unknown, e: any) =>
    String(e.path).includes('footer-layout')
      ? { value: JSON.stringify({ rows: [{ top: 0, col: 0, keys: ['model'], text: 'Opus 5.5 · high' }, { top: 0, col: 18, keys: ['sessions'], text: '▶ 1 · ? 1' }, { top: 2, col: 0, keys: ['ctx'], text: 'ctx 24%' }] }) }
      : { value: '' },
  )
}

const POPUP = (requestId: string) => ({ ...PANE, requestId, props: { ...PANE.props, title: requestId } }) as never

test('model and effort share one popup from one status item, and picks run their commands and keep it open', async ($, on) => {
  const opened: any[] = []
  const closed: any[] = []
  base(on, opened)
  const commands: unknown[] = []
  sessionFakes(on, [], commands)
  rowLayout(on)
  on('ui.close', (_: unknown, e: any) => (closed.push(e), { value: undefined }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const footer = await $.ui.mount({ plugin: 'activity-pane', component: 'SessionMode', surface: 'terminal', props: { modes: [] }, viewport: { columns: 100, rows: 40 } } as never)
  expect((await footer.find({ type: 'Button', key: 'row:model' } as never))?.text).toBe('Opus 5.5 · high')
  expect(await footer.find({ type: 'Button', key: 'row:effort' } as never)).toBeUndefined()

  await footer.press({ key: 'row:model' })
  expect(opened.at(-1)).toMatchObject({ id: 'model', rows: 3, closeOnEscape: true })
  const popup = await $.ui.mount(POPUP('model'))
  expect((await popup.find({ type: 'Text', text: '[opus]' }))?.text).toBe('[opus]')
  expect((await popup.find({ type: 'Text', text: '[high]' }))?.text).toBe('[high]')
  await popup.press({ key: 'model:sonnet' })
  await popup.press({ key: 'effort:xhigh' })
  expect(commands).toEqual([
    { command: 'model', args: 'sonnet' },
    { command: 'effort', args: 'xhigh' },
  ])
  expect(closed.filter(one => one.id === 'model')).toEqual([])
  expect((await popup.find({ type: 'Text', text: '[sonnet]' }))?.text).toBe('[sonnet]')
  expect((await popup.find({ type: 'Text', text: '[xhigh]' }))?.text).toBe('[xhigh]')
  await popup.unmount()
  await footer.unmount()
})

test('ctx opens a Context pane with the /context squares, a legend line per category and the totals in its title', async ($, on) => {
  const opened: any[] = []
  base(on, opened)
  const commands: unknown[] = []
  sessionFakes(on, [], commands)
  rowLayout(on)
  on('session.usage', () => ({ value: { startedAt: 0, rateLimits: [], context: { window: 200_000, source: 'test', breakdown: BREAKDOWN } } }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const footer = await $.ui.mount({ plugin: 'activity-pane', component: 'SessionMode', surface: 'terminal', props: { modes: [] }, viewport: { columns: 100, rows: 40 } } as never)

  await footer.press({ key: 'row:ctx' })
  expect(opened.at(-1)).toMatchObject({ id: 'context', title: 'Context', rows: 14 })
  const pane = await $.ui.mount(POPUP('context'))
  const texts = (await pane.findAll({ type: 'Text' })).map((one: any) => String(one.text))
  expect(texts.some(text => text.includes('Messages: 30k tokens'))).toBe(true)
  expect(texts).toContain('⛀ ')
  expect(texts.some(text => text.includes(' c o n t e x t · claude-opus-5-5 · 33k/200k tokens (17%) '))).toBe(true)
  expect(await pane.find({ type: 'Button' })).toBeUndefined()
  await pane.unmount()
  await footer.unmount()
})

const SQUARE = (categoryName: string, color: string, isFilled = true, squareFullness = 1) => ({ categoryName, color, isFilled, squareFullness, tokens: 0, percentage: 0 })
const BREAKDOWN = {
  model: 'claude-opus-5-5',
  maxTokens: 200_000,
  rawMaxTokens: 200_000,
  totalTokens: 33_100,
  percentage: 16.6,
  gridRows: [
    [SQUARE('System prompt', 'promptBorder'), SQUARE('Messages', 'permission'), SQUARE('Messages', 'permission', true, 0.4), SQUARE('Free space', 'subtle', false, 0)],
    [SQUARE('Free space', 'subtle', false, 0), SQUARE('Free space', 'subtle', false, 0), SQUARE('Autocompact buffer', 'warning', true, 1), SQUARE('Autocompact buffer', 'warning', true, 1)],
  ],
  categories: [
    { name: 'System prompt', tokens: 3100, color: 'promptBorder', isDeferred: false, kind: 'used' },
    { name: 'Messages', tokens: 30_000, color: 'permission', isDeferred: false, kind: 'used' },
    { name: 'MCP tools (deferred)', tokens: 9000, color: 'inactive', isDeferred: true, kind: 'deferred' },
    { name: 'Free space', tokens: 140_000, color: 'subtle', isDeferred: false, kind: 'free' },
    { name: 'Autocompact buffer', tokens: 33_000, color: 'warning', isDeferred: false, kind: 'buffer' },
  ],
} as never

test('the context popup draws /context squares and a legend line per category', () => {
  const view = contextGrid(BREAKDOWN)
  expect(view.title).toBe('claude-opus-5-5 · 33k/200k tokens (17%)')
  expect(view.rows.map(row => row.map(one => one.text).join(' '))).toEqual(['⛁ ⛁ ⛀ ⛶', '⛶ ⛶ ⛝ ⛝'])
  expect(view.legend.map(one => `${one.icon.text} ${one.text}`)).toEqual([
    '⛁ System prompt: 3.1k tokens (1.6%)',
    '⛁ Messages: 30k tokens (15.0%)',
    '⛁ MCP tools (deferred): 9.0k tokens (4.5%)',
    '⛶ Free space: 140k tokens (70.0%)',
    '⛝ Autocompact buffer: 33k tokens (16.5%)',
  ])
  expect(view.legend.find(one => one.text.startsWith('MCP'))?.isDim).toBe(true)
  expect(contextGrid(undefined).title).toContain('not available')
  expect(formatTokens(1_000_000)).toBe('1m')
})




test('opening any popup closes the mod\'s other panes first, so one replaces the other instead of adding a tab', async ($, on) => {
  const opened: any[] = []
  const closed: string[] = []
  base(on, opened)
  sessionFakes(on, [], [])
  rowLayout(on)
  let open = ['activity', 'sessions']
  on('ui.panes', () => ({ value: open.map(id => ({ id, title: id, isShown: id === open.at(-1), isFocused: false, isPlaced: true })) }))
  on('ui.close', (_: unknown, e: any) => (closed.push(e.id), (open = open.filter(id => id !== e.id)), { value: undefined }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const footer = await $.ui.mount({ plugin: 'activity-pane', component: 'SessionMode', surface: 'terminal', props: { modes: [] }, viewport: { columns: 100, rows: 40 } } as never)

  await footer.press({ key: 'row:model' })
  expect(closed).toEqual(['activity', 'sessions'])
  expect(opened.at(-1)).toMatchObject({ id: 'model' })
  open = ['model']
  await footer.press({ key: 'open-files' })
  expect(closed).toEqual(['activity', 'sessions', 'model'])
  expect(opened.at(-1)).toMatchObject({ id: 'activity' })
  await footer.unmount()
})

test('every popup starts with a centered title rule, like the Compass pane', async ($, on) => {
  base(on)
  sessionFakes(on, [], [])
  on('fs.read', () => ({ value: '' }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  for (const [requestId, title] of [['model', 'Model'], ['sessions', 'Sessions'], ['activity', 'Files'], ['prs', 'PRs']] as const) {
    const ui = await $.ui.mount(POPUP(requestId))
    const texts = (await ui.findAll({ type: 'Text' })).map((one: any) => String(one.text))
    const label = title.toLowerCase().split('').join(' ')
    const side = 60 - 1 - label.length - 2
    expect(texts).toContain(`${'─'.repeat(Math.floor(side / 2))} ${label} ${'─'.repeat(side - Math.floor(side / 2))}`)
    await ui.unmount()
  }
})

test('the links choice saved in the store comes back in a new session', async ($, on) => {
  base(on)
  on('store.get', (_: unknown, e: any) => ({ value: e.key === 'linkHost' ? 'github' : null }))
  on('tool.call', () => ({ result: {}, text: 'https://github.com/acme/app/pull/7\n' }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })
  await new Promise(resolve => (globalThis as any).setTimeout(resolve, 20))
  const ui = await $.ui.mount(PR_PANE)
  expect((await ui.find({ type: 'Text', text: '[github]' }))?.text).toBe('[github]')
  await ui.unmount()
})

test('closing a popup clears its status line highlight and disarms a pending ✗ stop?', async ($, on) => {
  const opened: any[] = []
  base(on, opened)
  const argvs: string[][] = []
  sessionFakes(on, argvs, [])
  rowLayout(on)
  let closedAt = -1
  const shown = () => (opened.length > 0 && closedAt !== opened.length ? opened.at(-1).id : null)
  on('ui.panes', () => ({ value: shown() ? [{ id: shown(), title: shown(), isShown: true, isFocused: true, isPlaced: true }] : [] }))
  on('ui.close', (_: unknown, e: any) => (e.id === shown() && (closedAt = opened.length), { value: undefined }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await new Promise(resolve => (globalThis as any).setTimeout(resolve, 20))
  const footer = await $.ui.mount({ plugin: 'activity-pane', component: 'SessionMode', surface: 'terminal', props: { modes: [] }, viewport: { columns: 100, rows: 40 } } as never)
  const highlight = async () => {
    const button = (await footer.find({ type: 'Button', key: 'row:model' } as never)) as any
    return (button?.children ?? []).find((one: any) => one.type === 'Text')?.props?.color
  }

  await footer.press({ key: 'row:model' })
  expect(await highlight()).toBe('suggestion')
  await footer.press({ key: 'row:model' })
  expect(await highlight()).toBeUndefined()

  await footer.press({ key: 'row:sessions' })
  const pane = await $.ui.mount(SESSIONS)
  await pane.press({ key: 'stop:aaaaaaaa' })
  expect((await pane.find({ type: 'Button', text: /stop\?/ }))?.text).toBe('✗ stop?')
  await footer.press({ key: 'row:sessions' })
  expect(await pane.find({ type: 'Button', text: /stop\?/ })).toBeUndefined()
  expect(argvs.flat()).not.toContain('stop')
  await pane.unmount()
  await footer.unmount()
})

test('the mod knows its own panes, so only a pane from another mod (like Compass) makes it yield', () => {
  expect([...OWN_PANES].sort()).toEqual(['activity', 'calendar', 'context', 'desk', 'model', 'prs', 'sessions'])
  expect(OWN_PANES.has('session-compass')).toBe(false)
})

test('an event description in HTML becomes plain lines with bullets and readable entities', () => {
  const html = 'See <a href="https://x.io/a">https://x.io/a</a> <p>Agenda:</p><ul><li><p>10:30 - Review &amp; plan</p></li><li>Q&amp;A</li></ul><br /><p>Notes&nbsp;here</p>'
  expect(htmlToText(html)).toBe('See https://x.io/a\nAgenda:\n\n• 10:30 - Review & plan\n\n• Q&A\n\nNotes here')
})

test('the calendar line opens a Calendar popup by day, and an event folds open to its location and description', async ($, on) => {
  const opened: any[] = []
  base(on, opened)
  const at = Date.now()
  const events = [
    { id: 'design', summary: 'Design review', start: { dateTime: iso(at + 1_800_000) }, end: { dateTime: iso(at + 3_600_000) }, conferenceUrl: 'https://example.com/meet', location: 'Room 4', description: '<p>Bring the <b>mockups</b></p><ul><li>login</li></ul>' },
  ]
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: JSON.stringify({ events }) }], isError: false } }))
  on('session.id', () => ({ value: 's1' }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('env.get', () => ({ value: '/home/u' }))
  on('fs.read', (_: unknown, e: any) =>
    String(e.path).includes('footer-layout') ? { value: JSON.stringify({ rows: [{ top: 3, col: 0, keys: ['calendar'], text: '◷' }] }) } : { value: '' },
  )
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await wait(20)
  const footer = await $.ui.mount({ plugin: 'activity-pane', component: 'SessionMode', surface: 'terminal', props: { modes: [] }, viewport: { columns: 100, rows: 40 } } as never)
  await footer.press({ key: 'row:calendar' })
  expect(opened.at(-1)).toMatchObject({ id: 'calendar', title: 'Calendar', rows: 12 })

  const pane = await $.ui.mount(POPUP('calendar'))
  const texts = async () => (await pane.findAll({ type: 'Text' })).map((one: any) => String(one.text))
  expect(await texts()).toEqual(expect.arrayContaining(['Today', 'Design review']))
  expect(((await pane.find({ type: 'Link' })) as any)?.props?.href ?? ((await pane.find({ type: 'Link' })) as any)?.href).toBe('https://example.com/meet')
  expect((await texts()).some(text => text.includes('mockups'))).toBe(false)

  const row = (await pane.find({ type: 'Button', text: /Design review/ }))!
  await pane.press({ key: row.key! })
  expect(await texts()).toEqual(expect.arrayContaining(['⌖ Room 4', 'Bring the mockups', '• login']))
  await pane.press({ key: row.key! })
  expect((await texts()).some(text => text.includes('mockups'))).toBe(false)
  await pane.unmount()
  await footer.unmount()
})

test('the Run buttons are colored like the demo: blue to run, the result mark green or red, and green once sent', async ($, on) => {
  base(on)
  on('process.run', () => ({ value: { exitCode: 2, stdout: '', stderr: 'boom', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('prompt.submit', (_: unknown, e: { text: string }) => ({ text: e.text }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const msg = await $.ui.mount(shellReply('m9', 'make test'))
  const color = async (text: RegExp | string) => {
    const found = (await msg.find({ type: 'Text', text })) as any
    return found?.props?.color ?? found?.color
  }
  expect(await color('▶ Run')).toBe('suggestion')
  expect(await color('▶ Run → Claude')).toBe('suggestion')
  expect(await color('⧉ Copy')).toBe('suggestion')

  await msg.press({ key: (await msg.find({ type: 'Button', text: /^▶ Run$/ }))!.key! })
  expect((await msg.find({ type: 'Button', text: /Run again/ }))?.text).toBe('✗ Run again')
  expect(await color('✗')).toBe('error')
  expect(await color('↑ Send to Claude')).toBe('suggestion')
  await msg.press({ key: (await msg.find({ type: 'Button', text: /Send to Claude/ }))!.key! })
  expect(await color('✓ Sent to Claude')).toBe('success')
  await msg.unmount()
})

test('each session shows when it was last active and when it was opened, under a header', async ($, on) => {
  base(on)
  const argvs: string[][] = []
  sessionFakes(on, argvs, [])
  const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000).toISOString()
  on('fs.read', (_: unknown, e: any) => ({ value: String(e.path).endsWith('/jobs/aaaaaaaa/state.json') ? JSON.stringify({ updatedAt: twoHoursAgo }) : '' }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await new Promise(resolve => (globalThis as any).setTimeout(resolve, 20))

  const ui = await $.ui.mount(SESSIONS)
  const texts = (await ui.findAll({ type: 'Text' })).map((one: any) => String(one.text))
  expect(texts.some(text => /active +opened$/.test(text))).toBe(true)
  expect(texts).toContain('    2h ')
  expect(texts).toContain('     – ')
  expect(texts.filter(text => /^ *\d+d $/.test(text)).length).toBeGreaterThan(0)
  await ui.unmount()
})

test('a PR created by a script the command runs is listed, and a script that only views a PR adds nothing', async ($, on) => {
  base(on)
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'CLAUDE_JOB_DIR' ? '/job' : undefined }))
  on('fs.read', (_: unknown, e: any) => ({
    value: e.path === '/job/tmp/pr.sh' ? 'gh pr create --draft --title x' : e.path === '/job/tmp/view.sh' ? 'gh pr view 5 --json url' : '',
  }))
  const outputs: Record<string, string> = {
    'bash "$CLAUDE_JOB_DIR/tmp/pr.sh" /repo': 'https://github.com/acme/app/pull/77\n',
    'bash "$CLAUDE_JOB_DIR/tmp/view.sh"': 'https://github.com/acme/app/pull/5\n',
  }
  on('tool.call', (_: unknown, e: any) => ({ result: {}, text: outputs[e.command] ?? '' }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  for (const command of Object.keys(outputs)) await $.tool.call({ tool: 'Bash', command })

  const ui = await $.ui.mount(PR_PANE)
  const rows = (await ui.findAll({ type: 'Button' })).map((one: any) => one.text as string)
  expect(rows).toContain('acme/app#77')
  expect(rows.some(text => text.includes('#5'))).toBe(false)
  await ui.unmount()
})

test('a drafted message in a quote gets a copy button that copies it without the quote marks', async ($, on) => {
  base(on)
  const copied: string[] = []
  on('ui.copy', (_: unknown, e: any) => (copied.push(e.text), { value: { isCopied: true } }))
  on('ui.toast', () => ({ value: undefined }))
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const msg = await $.ui.mount(MESSAGE('Draft DM to Max (I did not send it):\n\n> Hello Max, the plan is ready.\n> Ça te va ?\n\nTell me if you want changes.'))
  const button = (await msg.find({ type: 'Button', text: '⧉ Copy' }))!
  await msg.press({ key: button.key! })
  expect(copied).toEqual(['Hello Max, the plan is ready.\nÇa te va ?'])
  await msg.unmount()
})
