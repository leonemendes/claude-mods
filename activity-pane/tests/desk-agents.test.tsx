import { expect, test } from 'claude-code/testing'

import { actArgv, linkAgents, peek } from '../hooks/desk/agents'
import { linkPr } from '../hooks/desk/classify'

import { CONFIG, CONFIG_PATH, deskIssue, deskPr, fakes, ghFake, hasText, inputNode, issueJson, keys, linearFake, mountLoaded, wait } from './desk-fakes'

const STATE = '*/jobs/aaaaaaaa/state.json'
const REPO = '/home/u/code/app'

const agentsJson = (extra: unknown[] = []) =>
  JSON.stringify([
    { id: 'aaaaaaaa', sessionId: 'zz', name: 'code · ACME-12', state: 'blocked', startedAt: Date.now() - 240_000, cwd: `${REPO}/.claude/worktrees/acme-12-fix` },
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
  expect(argv.slice(0, 7)).toEqual(['claude', '--bg', '-n', 'code · ACME-12', '--model', 'sonnet', argv[6]])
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
  expect(started(f)[0]!.argv.slice(0, 4)).toEqual(['claude', '--bg', '-n', 'code · ACME-12'])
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

test('write to agent sends the text through the main chat with the agent id, then closes the box', async ($, on) => {
  const f = deskFakes(on)
  const ui = await mountLoaded($, f)
  await wait(40)
  await ui.press({ key: 'tab:agents' })
  await ui.press({ key: 'agent:aaaaaaaa:reply' })
  expect(await hasText(ui, /Write to code · ACME-12 · sent through your chat/)).toBe(true)
  await ui.input({ key: 'agent-reply', text: 'Keep the first library.', kind: 'submit' })
  await wait(20)
  expect(await hasText(ui, /sent through your chat/)).toBe(false)
  expect(f.submitted).toHaveLength(1)
  expect(f.submitted[0]!.text).toContain('id aaaaaaaa')
  expect(f.submitted[0]!.text).toContain('SendMessage')
  expect(f.submitted[0]!.text.endsWith('Keep the first library.')).toBe(true)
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
