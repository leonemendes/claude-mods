import { expect, test } from 'claude-code/testing'

import { DESK_NOTE, actArgv, chatLines, linkAgents, peek, tablesAsLists } from '../hooks/desk/agents'
import { slashMatches } from '../hooks/desk/slash'
import { linkPr } from '../hooks/desk/classify'

import { CONFIG, CONFIG_PATH, deskIssue, deskPr, fakes, ghFake, hasText, inputNode, issueJson, keys, linearFake, mountLoaded, wait } from './desk-fakes'

const STATE = '*/jobs/aaaaaaaa/state.json'
const REPO = '/home/u/code/app'
const hasMarkdown = async (ui: any, re: RegExp) => (await ui.findAll({ type: 'Markdown' })).some((one: any) => re.test(String(one.text)))
const SESSION = 'aaaaaaaa-0000-4000-8000-000000000001'
const row = (type: string, content: unknown, extra: object = {}) => JSON.stringify({ type, message: { content }, ...extra })
const TRANSCRIPT = [
  row('user', '<command-name>/code-review</command-name> <command-args>https://github.com/acme/app/pull/9</command-args>'),
  row('assistant', [{ type: 'thinking', thinking: 'hidden' }, { type: 'text', text: 'Found 2 issues.\nThe first is a null check in a very long line that must not be cut.' }]),
  row('user', [{ type: 'tool_result', content: 'tool noise' }]),
  row('user', '<task-notification><task-id>a1</task-id><status>completed</status></task-notification>'),
  row('user', 'Skill body', { isMeta: true }),
  row('user', 'Another Claude session sent a message:\n<cross-session-message from="uds:x" from-name="desk">\nWhy the null check?\n</cross-session-message>\n\nThis came from another Claude session', { isMeta: true }),
  row('assistant', 'Because the id can be missing.<system-reminder>secret</system-reminder>'),
  row('assistant', 'side', { isSidechain: true }),
  'not json',
].join('\n')

const agentsJson = (extra: unknown[] = []) =>
  JSON.stringify([
    { id: 'aaaaaaaa', sessionId: SESSION, name: 'code · ACME-12', state: 'blocked', startedAt: Date.now() - 240_000, cwd: `${REPO}/.claude/worktrees/acme-12-fix` },
    { id: 'bbbbbbbb', sessionId: 'yy', name: 'review · PR 9', state: 'working', startedAt: Date.now() - 60_000, cwd: `${REPO}/.claude/worktrees/review-9` },
    { id: 'cccccccc', sessionId: 'xx', name: 'code · other work', state: 'working', startedAt: Date.now() - 60_000, cwd: '/tmp/elsewhere' },
    ...extra,
  ])

function deskFakes(on: any, issues: unknown[] = [issueJson('ACME-12')]) {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG, [`${REPO}/README`]: '', [STATE]: JSON.stringify({ needs: 'Keep the first library or move to the second?', detail: 'running tests', tokens: 41000 }) } })
  const gh = ghFake([])
  f.run = (argv, cwd) => {
    if (argv[0] === 'claude') return { exitCode: 0, stdout: 'dddddddd\n' }
    return argv.join(' ') === '/bin/zsh -lc claude agents --json' ? { exitCode: 0, stdout: agentsJson() } : gh(argv)
  }
  f.mcp = linearFake([issues])
  return f
}

const stopArgv = (id: string) => ['/bin/zsh', '-lc', 'claude stop "$1"', 'zsh', id]
const started = (f: ReturnType<typeof fakes>) => f.ran.filter(one => one.argv[0] === 'claude')

test('linkAgents matches an issue key in the name or a folder, ignoring case and longer keys', () => {
  const list = [
    { id: 'a', sessionId: 's', name: 'code', state: 'working', startedAt: 0, cwd: '/x/worktrees/acme-12-fix' },
    { id: 'b', sessionId: 's', name: 'review · PR 9', state: 'working', startedAt: 0, cwd: '/tmp/other' },
    { id: 'c', sessionId: 's', name: 'code · ACME-123', state: 'working', startedAt: 0 },
  ]
  expect(linkAgents(list, ['ACME-12']).map(one => one.issue)).toEqual(['ACME-12', null, null])
})

test('a PR links to an issue by branch or by key in the branch name', () => {
  expect(linkPr(deskPr({ headRefName: 'sam/acme-12-fix' }), deskIssue())).toBe(true)
  expect(linkPr(deskPr({ headRefName: 'other' }), deskIssue({ branch: 'other' }))).toBe(true)
  expect(linkPr(deskPr({ headRefName: 'sam/acme-123-fix' }), deskIssue({ key: 'ACME-12', branch: 'x' }))).toBe(false)
  expect(linkPr(deskPr({ headRefName: 'sam/unrelated' }), deskIssue())).toBe(false)
})

test('the act command is an argv with the key, repo and branch, never the title or a shell string', () => {
  const issue = deskIssue({ title: 'Secret title words' })
  const argv = actArgv(['--model', 'sonnet'], issue, { slug: 'acme/app', path: REPO })
  expect(argv.slice(0, 7)).toEqual(['claude', '--bg', '-n', 'desk · code · ACME-12', '--model', 'sonnet', argv[6]])
  expect(argv.at(-1)).toBe(`Work on Linear issue ACME-12. Read it with the Linear connector first. Repo: ${REPO}. Make a worktree named acme-12 on branch sam/acme-12-fix. Stop at a draft PR.`)
  expect(argv.join(' ')).not.toContain(issue.title)
  expect(argv).not.toContain('-lc')
})

test('the Act prompt can be edited, the edit is what the agent gets, and Enter in the box starts it once', async ($, on) => {
  const f = deskFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'issue:ACME-12' })
  await ui.press({ key: 'act' })
  await ui.input({ key: 'act-prompt', text: 'Only write the failing test for ACME-12.', kind: 'change' })
  expect(await hasText(ui, /Prompt · edited/)).toBe(true)
  expect(started(f)).toHaveLength(0)
  await ui.press({ key: 'act-go' })
  expect(started(f)).toHaveLength(1)
  expect(started(f)[0]!.argv.at(-1)).toBe('Only write the failing test for ACME-12.')
  await wait(40)
  expect(await keys(ui)).not.toContain('act-go')
  await ui.press({ key: 'act' })
  expect(await hasText(ui, /Prompt · edit it before you start/)).toBe(true)
  expect((await inputNode(ui, 'act-prompt')).props.value).toMatch(/^Work on Linear issue ACME-12\./)
  await ui.input({ key: 'act-prompt', text: 'Second run.', kind: 'submit' })
  expect(started(f)).toHaveLength(2)
  expect(started(f)[1]!.argv.at(-1)).toBe('Second run.')
  await ui.unmount()
})

test('Act opens a confirm view with the repo picker and prompt, and runs nothing until the start key', async ($, on) => {
  const f = deskFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'issue:ACME-12' })
  await ui.press({ key: 'act' })
  expect(await keys(ui)).toContain('repo:0')
  expect((await inputNode(ui, 'act-prompt')).props.value).toMatch(/^Work on Linear issue ACME-12\./)
  expect(started(f)).toHaveLength(0)
  await ui.press({ key: 'act-go' })
  expect(started(f)).toHaveLength(1)
  expect(started(f)[0]!.cwd).toBe('/home/u')
  expect(started(f)[0]!.argv.slice(0, 4)).toEqual(['claude', '--bg', '-n', 'desk · code · ACME-12'])
  await ui.unmount()
})

test('an issue assigned to someone else warns in the confirm view', async ($, on) => {
  const f = deskFakes(on, [issueJson('ACME-12', { assignee: 'kim@acme.dev' })])
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'issue:ACME-12' })
  await ui.press({ key: 'act' })
  expect(await hasText(ui, /not assigned to you/)).toBe(true)
  await ui.unmount()
})

test('a repo path that does not exist says so and nothing runs', async ($, on) => {
  const f = deskFakes(on)
  delete f.files[`${REPO}/README`]
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'issue:ACME-12' })
  await ui.press({ key: 'act' })
  expect(await hasText(ui, /path not found/)).toBe(true)
  expect(await keys(ui)).not.toContain('act-go')
  expect(started(f)).toHaveLength(0)
  await ui.unmount()
})

test('a waiting agent shows its question under the issue and on the Agents tab, with attach, ask and a two-step stop', async ($, on) => {
  const f = deskFakes(on)
  const ui = await mountLoaded($, f)
  await wait(40)
  expect(await hasText(ui, /agent waiting · "Keep the first library or move to the second\?"/)).toBe(true)
  await ui.press({ key: 'tab:agents' })
  expect(await hasText(ui, /Waiting on you · 1/)).toBe(true)
  expect(await hasText(ui, /"Keep the first library or move to the second\?"/)).toBe(true)
  expect(await hasText(ui, /Not linked to an issue · 1/)).toBe(true)
  expect(await keys(ui)).toContain('agent:bbbbbbbb')
  expect(await keys(ui)).not.toContain('agent:cccccccc')
  await ui.press({ key: 'tab:issues' })
  await ui.press({ key: 'issue:ACME-12' })
  await ui.press({ key: 'ask' })
  expect(f.submitted).toEqual([{ text: 'Look at ACME-12', asUser: true }])
  await ui.press({ key: 'attach' })
  expect(f.copied).toContain('claude attach aaaaaaaa')
  await ui.press({ key: 'stop' })
  expect(f.ran.map(one => one.argv)).not.toContainEqual(stopArgv('aaaaaaaa'))
  await ui.press({ key: 'stop' })
  expect(f.ran.map(one => one.argv)).toContainEqual(stopArgv('aaaaaaaa'))
  await ui.unmount()
})

test('the chat peek reads the timeline steps and the end of the last text, with no terminal codes', () => {
  const timeline = [
    { at: '2026-12-04T07:36:51.485Z', state: 'working', detail: 'Reading the PR', text: '' },
    { at: '2026-12-04T07:37:45.907Z', state: 'done', detail: 'Found 2 issues', text: 'line one\nline two' },
  ]
    .map(one => JSON.stringify(one))
    .join('\n')
  const out = peek(`${timeline}\nnot json`).split('\n')
  expect(out[0]).toMatch(/^\d\d:\d\d working · Reading the PR$/)
  expect(out[1]).toMatch(/done · Found 2 issues$/)
  expect(out.slice(2)).toEqual(['', 'line one', 'line two'])
  expect(peek('')).toBe('')
})

test('chatLines keeps whole user and agent text, unwraps peer messages and drops tools, meta, reminders and sidechains', () => {
  expect(chatLines(TRANSCRIPT)).toEqual([
    { role: 'you', text: '/code-review https://github.com/acme/app/pull/9' },
    { role: 'agent', text: 'Found 2 issues.\nThe first is a null check in a very long line that must not be cut.' },
    { role: 'you', text: 'Why the null check?' },
    { role: 'agent', text: 'Because the id can be missing.' },
  ])
})

test('tablesAsLists turns a markdown table into a bold header and one bullet per row, leaving other lines alone', () => {
  const text = 'Findings\n\n| # | Severity | Fix |\n|---|:---|---|\n| 1 | Important | Split the group |\n| 2 | Nit | Use env |\n\nDone.'
  expect(tablesAsLists(text)).toBe('Findings\n\n**# · Severity · Fix**\n- **1** · Important · Split the group\n- **2** · Nit · Use env\n\nDone.')
})

test('chat shows the agent transcript and sends straight to its session, not through the main chat', async ($, on) => {
  const f = deskFakes(on)
  const run = f.run
  f.run = (argv, cwd) => (argv[0] === '/bin/zsh' && argv.at(-1) === SESSION ? { exitCode: 0, stdout: TRANSCRIPT } : run(argv, cwd))
  const sent: any[] = []
  on('session.send', (_: unknown, e: any) => (sent.push(e), { isDelivered: true }))
  const ui = await mountLoaded($, f)
  await wait(40)
  await ui.press({ key: 'tab:agents' })
  await ui.press({ key: 'agent:aaaaaaaa:reply' })
  await wait(20)
  expect(await hasText(ui, /^code · ACME-12$/)).toBe(true)
  expect(await hasMarkdown(ui, /must not be cut/)).toBe(true)
  expect(await hasMarkdown(ui, /Because the id can be missing/)).toBe(true)
  const tail = String(f.ran.find(one => String(one.argv[2] ?? '').startsWith('tail -n'))?.argv[2])
  expect(tail).toContain(`grep -v -e '"tool_use_id"'`)
  expect(tail).toMatch(/\| tail -c \d+$/)
  await ui.input({ key: 'agent-reply', text: 'Fix it in this PR.', kind: 'submit' })
  await wait(20)
  expect(sent).toHaveLength(1)
  expect(sent[0].text).toBe(`${DESK_NOTE}Fix it in this PR.`)
  expect(chatLines(JSON.stringify({ type: 'user', isMeta: true, message: { content: `<cross-session-message from="x">\n${DESK_NOTE}Fix it in this PR.\n</cross-session-message>` } }))).toEqual([{ role: 'you', text: 'Fix it in this PR.' }])
  expect(JSON.stringify(sent[0].to)).toContain(SESSION)
  expect(f.submitted).toHaveLength(0)
  expect(await hasMarkdown(ui, /Fix it in this PR/)).toBe(true)
  expect(await hasText(ui, /^code · ACME-12$/)).toBe(true)
  await ui.unmount()
})

test('an agent with no issue key and a folder outside the project is never attached to an issue', async ($, on) => {
  const f = deskFakes(on)
  const ui = await mountLoaded($, f)
  await wait(40)
  await ui.press({ key: 'issue:ACME-12' })
  expect(await hasText(ui, /review · PR 9/)).toBe(false)
  await ui.unmount()
})

test('New agent on the Agents tab starts one background agent in the project repo with the typed prompt', async ($, on) => {
  const f = deskFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:agents' })
  await ui.press({ key: 'new-agent' })
  expect(await keys(ui)).not.toContain('new-agent-repo')
  await ui.input({ key: 'new-agent-prompt', text: '   ', kind: 'submit' })
  expect(started(f)).toHaveLength(0)
  await ui.input({ key: 'new-agent-prompt', text: 'Find why the build is slow.', kind: 'submit' })
  expect(started(f)).toHaveLength(1)
  expect(started(f)[0]!.argv.slice(0, 2)).toEqual(['claude', '--bg'])
  expect(started(f)[0]!.argv.slice(2, 4)).toEqual(['-n', 'desk · code · Find why the build is slow.'])
  expect(started(f)[0]!.argv.at(-1)).toBe('Find why the build is slow.')
  expect(started(f)[0]!.cwd).toBe(REPO)
  await wait(40)
  expect(await inputNode(ui, 'new-agent-prompt')).toBeUndefined()
  await ui.unmount()
})

test('slashMatches lists commands that start with the typed word first, then ones with a part that does, and stops after a space', () => {
  const commands = [{ name: 'code-review', description: '', source: 'builtin' }, { name: 'review-pr', description: '', source: 'plugin' }, { name: 'help', description: '', source: 'builtin' }] as never[]
  expect(slashMatches(commands, '/rev').map((one: any) => one.name)).toEqual(['review-pr', 'code-review'])
  expect(slashMatches([{ name: 'posthog:exploring-mcp-sessions', description: '', source: 'plugin' }] as never[], '/cp')).toEqual([])
  expect(slashMatches(commands, 'fix /rev')).toEqual([])
  expect(slashMatches(commands, '/review-pr now')).toEqual([])
})

test('typing a slash in the New agent box suggests commands, and a pick fills the box', async ($, on) => {
  const f = deskFakes(on)
  on('command.list', () => ({ value: [{ name: 'code-review', description: 'Review a diff', source: 'builtin' }, { name: 'help', description: 'Help', source: 'builtin' }] }))
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:agents' })
  await ui.press({ key: 'new-agent' })
  await ui.input({ key: 'new-agent-prompt', text: '/code', kind: 'change' })
  expect(await keys(ui)).toContain('slash:new-agent-prompt:code-review')
  expect(await keys(ui)).not.toContain('slash:new-agent-prompt:help')
  await ui.press({ key: 'slash:new-agent-prompt:code-review' })
  expect((await inputNode(ui, 'new-agent-prompt')).props.value).toBe('/code-review ')
  expect(await keys(ui)).not.toContain('slash:new-agent-prompt:code-review')
  await ui.unmount()
})

test('an armed stop resets when anything else is pressed, and two presses in a row still stop', async ($, on) => {
  const f = deskFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'issue:ACME-12' })
  await ui.press({ key: 'stop' })
  await ui.press({ key: 'attach' })
  await wait(20)
  await ui.press({ key: 'stop' })
  expect(f.ran.map(one => one.argv)).not.toContainEqual(stopArgv('aaaaaaaa'))
  await ui.press({ key: 'stop' })
  expect(f.ran.some(one => one.argv.join(' ') === stopArgv('aaaaaaaa').join(' '))).toBe(true)
  await ui.unmount()
})

test('the chat opens as its own page, keeps a typed draft for the next open, and the close button or back closes it', async ($, on) => {
  const f = deskFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:agents' })
  await ui.press({ key: 'agent:aaaaaaaa:reply' })
  expect(await inputNode(ui, 'agent-reply')).toBeDefined()
  expect(await keys(ui)).not.toContain('new-agent')
  await ui.input({ key: 'agent-reply', text: 'half a thought', kind: 'change' })
  await ui.press({ key: 'chat-close' })
  await wait(20)
  expect(await inputNode(ui, 'agent-reply')).toBeUndefined()
  expect(await keys(ui)).toContain('new-agent')
  await ui.press({ key: 'agent:aaaaaaaa:reply' })
  expect((await inputNode(ui, 'agent-reply')).props.value).toBe('half a thought')
  await ui.press({ key: 'back' })
  await wait(20)
  expect(await inputNode(ui, 'agent-reply')).toBeUndefined()
  await ui.unmount()
})


test('the chat page shows a spinner under the messages while the agent works, and none once it waits', async ($, on) => {
  const f = deskFakes(on)
  const run = f.run
  const extra = [{ id: 'dddddddd', sessionId: 'zz', name: 'code · ACME-12 tests', state: 'working', startedAt: Date.now() - 30_000, cwd: `${REPO}/.claude/worktrees/acme-12-tests` }]
  f.run = (argv, cwd) => (argv.join(' ') === '/bin/zsh -lc claude agents --json' ? { exitCode: 0, stdout: agentsJson(extra) } : run(argv, cwd))
  const ui = await mountLoaded($, f)
  await wait(40)
  await ui.press({ key: 'tab:agents' })
  await ui.press({ key: 'agent:dddddddd' })
  await ui.press({ key: 'agent:dddddddd:reply' })
  await wait(20)
  expect(await ui.findAll({ type: 'Progress' } as never)).toHaveLength(1)
  await ui.press({ key: 'chat-close' })
  await ui.press({ key: 'agent:aaaaaaaa' })
  await ui.press({ key: 'agent:aaaaaaaa:reply' })
  await wait(20)
  expect(await ui.findAll({ type: 'Progress' } as never)).toHaveLength(0)
  await ui.unmount()
})
