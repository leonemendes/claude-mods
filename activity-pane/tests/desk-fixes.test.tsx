import { ownerOf } from '../hooks/prs'
import { expect, test } from 'claude-code/testing'

import { actPrompt } from '../hooks/desk/agents'
import { IDLE_MS, toClose } from '../hooks/desk/auto-close'
import { applyEdits, parseDraft, toMarkdown, withNote } from '../hooks/desk/review-draft'

import { CONFIG, CONFIG_PATH, deskIssue, deskPr, fakes, ghArgs, ghFake, hasText, issueJson, keys, linearFake, mountLoaded, prJson, wait } from './desk-fakes'

const REPO = '/home/u/code/app'
const FOLDER = '/home/u/.h-architecture/app'

function base(on: any, open: unknown[] = [prJson(12)], asking: unknown[] = [], merged: unknown[] = []) {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG, [`${REPO}/README`]: '' } })
  const gh = ghFake(open, asking, merged)
  f.run = argv => {
    if (argv[0] === 'git' && argv.includes('--git-common-dir')) return { exitCode: 0, stdout: `${REPO}/.git\n` }
    if (argv[0] === 'git' && argv.includes('--is-ancestor')) return { exitCode: 1 }
    return gh(argv)
  }
  f.mcp = linearFake([[issueJson('ACME-12')]])
  return f
}

async function twice(f: ReturnType<typeof fakes>, ui: any, key: string) {
  const presses = Promise.all([ui.press({ key }), ui.press({ key })])
  await wait(30)
  f.open!()
  await presses
}

const count = (f: ReturnType<typeof fakes>, test: (argv: string[]) => boolean) => f.ran.filter(one => test(one.argv)).length
const bg = (word: string) => (argv: string[]) => argv[0] === 'claude' && argv.includes('--bg') && argv.some(part => part.includes(word))

test('a second press of act while the first still runs starts one agent', async ($, on) => {
  const f = base(on)
  f.hold = bg('code · ACME-12')
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'issue:ACME-12' })
  await ui.press({ key: 'act' })
  await twice(f, ui, 'act-go')
  expect(count(f, bg('code · ACME-12'))).toBe(1)
  await ui.unmount()
})

test('approve runs gh once for two quick presses after it is armed', async ($, on) => {
  const f = base(on)
  const approving = (argv: string[]) => ghArgs(argv)?.includes('--approve') === true
  f.hold = approving
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  await ui.press({ key: 'pr:acme/app#12' })
  await ui.press({ key: 'approve' })
  expect(count(f, approving)).toBe(0)
  await twice(f, ui, 'approve')
  expect(count(f, approving)).toBe(1)
  await ui.unmount()
})

test('review starts one agent for two quick presses', async ($, on) => {
  const f = base(on)
  f.hold = bg('code-review')
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  await ui.press({ key: 'pr:acme/app#12' })
  await ui.press({ key: 'review' })
  const submits = Promise.all([ui.input({ key: 'pr-note', text: '', kind: 'submit' }), ui.input({ key: 'pr-note', text: '', kind: 'submit' }).catch(() => undefined)])
  await wait(30)
  f.open!()
  await submits
  expect(count(f, bg('code-review'))).toBe(1)
  await ui.unmount()
})

test('sync starts one agent for two quick presses', async ($, on) => {
  const f = base(on, [], [], [prJson(8, { mergedAt: '2026-12-01T00:00:00Z', mergeCommit: { oid: 'sha8' } })])
  f.files[`${FOLDER}/history/log.md`] = ''
  f.files[`${FOLDER}/state.json`] = '{"syncedSha":"synced"}'
  f.hold = bg('sync')
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  await twice(f, ui, 'sync')
  expect(count(f, bg('sync'))).toBe(1)
  await ui.unmount()
})

test('classify runs once for two quick presses', async ($, on) => {
  const f = base(on)
  f.hold = argv => argv.includes('haiku')
  const original = f.run
  f.run = (argv, cwd) => (argv.includes('haiku') ? { exitCode: 0, stdout: '{"ACME-12":"Billing"}' } : original(argv, cwd))
  const ui = await mountLoaded($, f)
  await twice(f, ui, 'classify')
  expect(count(f, argv => argv.includes('haiku'))).toBe(1)
  await ui.unmount()
})

test('a PR by any logged-in gh account is mine', async ($, on) => {
  const f = base(on, [prJson(12), prJson(13, { author: { login: 'sam-work' } }), prJson(14, { author: { login: 'kim' } })])
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /Yours · 2/)).toBe(true)
  expect(await hasText(ui, /Team · 1/)).toBe(true)
  await ui.unmount()
})

test('open PRs ask for 200 and a review request missing from the first list is added', async ($, on) => {
  const f = base(on, [prJson(12)], [prJson(99, { author: { login: 'kim' } })])
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /Needs your review · 1/)).toBe(true)
  expect(await keys(ui)).toContain('pr:acme/app#99')
  const lists = f.ran.map(one => ghArgs(one.argv)).filter((args): args is string[] => args?.[0] === 'pr' && args.includes('open'))
  expect(lists.every(args => args.join(' ').includes('--limit 200'))).toBe(true)
  await ui.unmount()
})

test('Classify sends issues and every open PR of the project, teammates included', async ($, on) => {
  const f = base(on, [prJson(12), prJson(14, { author: { login: 'kim' } })])
  const original = f.run
  f.run = (argv, cwd) => (argv.includes('haiku') ? { exitCode: 0, stdout: '{"ACME-12":"Billing"}' } : original(argv, cwd))
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'classify' })
  const stdin = f.ran.find(one => one.argv.includes('haiku'))!.stdin!
  expect(stdin).toContain('pr:acme/app#12')
  expect(stdin).toContain('pr:acme/app#14')
  expect(stdin).toContain('ACME-12')
  await ui.unmount()
})

test('a later Classify run sends only new items and the saved area names, so new items reuse them', async ($, on) => {
  const f = base(on, [prJson(12)])
  const original = f.run
  f.run = (argv, cwd) => (argv.includes('haiku') ? { exitCode: 0, stdout: '{"ACME-12":"Billing"}' } : original(argv, cwd))
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'classify' })
  await wait(20)
  await ui.press({ key: 'classify' })
  await wait(20)
  const runs = f.ran.filter(one => one.argv.includes('haiku'))
  expect(runs[0]!.stdin!.startsWith('Existing areas')).toBe(false)
  expect(runs[1]!.stdin!.split('\n')[0]).toBe('Existing areas: Billing')
  expect(runs[1]!.stdin).not.toContain('ACME-12')
  expect(runs[1]!.stdin).toContain('pr:acme/app#12')
  await ui.unmount()
})

test('a session that is not interactive does not refresh the desk at start', async ($, on) => {
  const f = base(on)
  await $.session.start({ cwd: '/repo', surface: null, isInteractive: false })
  await wait(60)
  expect(f.ran.filter(one => ghArgs(one.argv) !== null)).toHaveLength(0)
})

test('a repo that gh cannot read shows one dim line instead of No watched PRs', async ($, on) => {
  const f = base(on)
  f.run = () => undefined
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /^gh could not read acme\/app$/)).toBe(true)
  expect(await hasText(ui, /No watched PRs/)).toBe(false)
  await ui.unmount()
})

test('issue paging stops at a repeated cursor and at 20 pages', async ($, on) => {
  const seen: any[] = []
  const f = base(on)
  f.mcp = (server, tool, args) => {
    seen.push(tool)
    return tool === 'list_issues' ? { issues: [], hasNextPage: true, cursor: 'same' } : { email: 'sam@acme.dev' }
  }
  const ui = await mountLoaded($, f)
  expect(seen.filter(one => one === 'list_issues')).toHaveLength(2)
  await ui.unmount()
})

test('issue paging never runs past 20 pages', async ($, on) => {
  const seen: string[] = []
  const f = base(on)
  let n = 0
  f.mcp = (server, tool) => {
    seen.push(tool)
    return tool === 'list_issues' ? { issues: [], hasNextPage: true, cursor: `c${++n}` } : { email: 'sam@acme.dev' }
  }
  const ui = await mountLoaded($, f)
  expect(seen.filter(one => one === 'list_issues')).toHaveLength(20)
  await ui.unmount()
})

test('the act prompt leaves out the branch when the issue has none', () => {
  const prompt = actPrompt(deskIssue({ branch: '' }), { slug: 'acme/app', path: REPO })
  expect(prompt).toBe(`Work on Linear issue ACME-12. Read it with the Linear connector first. Repo: ${REPO}. Make a worktree named acme-12. Stop at a draft PR.`)
})

test('gh calls scoped to an owner run as the account that belongs to that owner', async ($, on) => {
  expect(ownerOf(['pr', 'list', '-R', 'Acme/app'])).toBe('acme')
  expect(ownerOf(['search', 'prs', '"app"', '--owner', 'acme'])).toBe('acme')
  expect(ownerOf(['api', 'user'])).toBe(null)
  expect(ownerOf(['pr', 'list', '-R', '$(rm -rf ~)/x'])).toBe(null)
  const f = base(on, [prJson(12)])
  const inner = f.run
  f.run = (argv, cwd) => (argv[2]?.includes('user/memberships/orgs') ? { exitCode: 0, stdout: 'sam-work\n' } : inner(argv, cwd))
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  const scoped = f.ran.filter(one => one.argv[0] === '/bin/zsh' && one.argv.includes('-R'))
  expect(scoped.length).toBeGreaterThan(0)
  expect(scoped.every(one => one.argv[2]!.split('\n')[2]!.startsWith('GH_TOKEN="$(gh auth token --user sam-work)" gh "$@"'))).toBe(true)
  expect(f.ran.filter(one => one.argv[2]?.includes('user/memberships/orgs'))).toHaveLength(1)
  await ui.unmount()
})

test('a review draft needs a string body and string path and body on each inline comment; the event is only a suggestion; gh api picks its account from the repo path', () => {
  expect(parseDraft('{"body":1}')).toBeNull()
  expect(parseDraft('{"body":"b","comments":[{"path":"a"}]}')).toBeNull()
  expect(parseDraft('not json')).toBeNull()
  const draft = parseDraft('{"body":"b","event":"MERGE","comments":[{"path":"a.ts","line":3,"body":"c","position":9,"evil":1}]}')!
  expect(draft.suggested).toBeNull()
  expect(draft.comments[0]!.fields).toEqual({ path: 'a.ts', line: 3, body: 'c' })
  expect(parseDraft('{"body":"b","event":"APPROVE"}')!.suggested).toBe('APPROVE')
  expect(ownerOf(['api', '--method', 'POST', 'repos/Acme/app/pulls/1/reviews', '--input', 'x'])).toBe('acme')
  expect(ownerOf(['api', 'user'])).toBeNull()
})

test('my note goes above Claude review comment, and an empty note posts the comment as it is', () => {
  expect(withNote('  ', 'Claude text')).toBe('Claude text')
  expect(withNote('Thanks! ', 'Claude text')).toBe('Thanks!\n\nClaude text')
})

test('an edited review markdown keeps the comment and the inline comments whose markers remain, and drops a deleted or emptied one', () => {
  const draft = parseDraft(JSON.stringify({ body: 'Body', comments: [{ path: 'a.ts', line: 1, body: 'one' }, { path: 'b.ts', line: 2, body: 'two' }, { path: 'c.ts', body: 'three' }] }))!
  const markdown = toMarkdown(draft)
  expect(markdown).toBe('Body\n\n<!-- inline 1 · a.ts:1 -->\none\n\n<!-- inline 2 · b.ts:2 -->\ntwo\n\n<!-- inline 3 · c.ts -->\nthree\n')
  expect(applyEdits(draft, markdown).comments.map(one => one.body)).toEqual(['one', 'two', 'three'])
  const edited = applyEdits(draft, 'New body\n\n<!-- inline 1 · a.ts:1 -->\nONE\n\n<!-- inline 3 · c.ts -->\n  \n')
  expect(edited.body).toBe('New body')
  expect(edited.comments.map(one => [one.path, one.fields.body])).toEqual([['a.ts', 'ONE']])
  expect(edited.isEdited).toBe(true)
})

test('review and issue chats close when their PR merges or after 3 idle days without an open question, and working or unlinked chats stay open', () => {
  const now = Date.now()
  const chat = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, sessionId: id, name, state: 'blocked', startedAt: now, activeAt: now, issue: null, needs: null, detail: null, tokens: null, ...extra })
  const merged = [deskPr({ number: 12 })]
  const open = [deskPr({ number: 20, headRefName: 'sam/acme-30-fix' })]
  const issues = [deskIssue(), deskIssue({ key: 'ACME-30', branch: 'sam/acme-30-fix' })]
  const agents = [
    chat('a', 'review · app#12'),
    chat('b', 'review · app#12', { state: 'working' }),
    chat('c', 'fix login', { issue: 'ACME-12' }),
    chat('d', 'fix login', { issue: 'ACME-12', needs: 'Which branch?' }),
    chat('e', 'stack', { issue: 'ACME-30' }),
    chat('i', 'stack', { issue: 'ACME-30', needs: 'Merge it?', activeAt: now - IDLE_MS - 1 }),
    chat('f', 'stack', { issue: 'ACME-30', activeAt: now - IDLE_MS - 1 }),
    chat('g', 'general', { activeAt: now - IDLE_MS - 1 }),
    chat('h', 'review · app#20', { activeAt: now - IDLE_MS + 60_000 }),
  ]

  expect(toClose(agents, open, merged, issues, now).map(one => [one.agent.id, one.why])).toEqual([
    ['a', '#12 merged'],
    ['c', 'ACME-12 PR merged'],
    ['d', 'ACME-12 PR merged'],
    ['f', 'idle for 3 days'],
  ])
})
