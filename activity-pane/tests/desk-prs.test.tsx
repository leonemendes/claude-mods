import { expect, test } from 'claude-code/testing'

import { CONFIG, CONFIG_PATH, fakes, ghArgs, ghFake, hasText, keys, mountLoaded, prJson, wait } from './desk-fakes'

const REPO = '/home/u/code/app'
const FOLDER = '/home/u/.h-architecture/app'
const LOG = '# Merged PRs\n\n- 2026-12-01 ARCH #7 sample change\n- 2026-12-01 int #6 other change\n'
const merged = (number: number) => prJson(number, { mergedAt: '2026-12-01T00:00:00Z', mergeCommit: { oid: `sha${number}` } })

function prFakes(on: any, isMapped = true) {
  const f = fakes(on, {
    files: {
      [CONFIG_PATH]: CONFIG,
      [`${REPO}/README`]: '',
      ...(isMapped ? { [`${FOLDER}/history/log.md`]: LOG, [`${FOLDER}/state.json`]: '{"syncedSha":"synced"}' } : {}),
    },
  })
  const gh = ghFake([prJson(12)], [], [merged(7), merged(6), merged(8)])
  f.run = argv => {
    if (argv[0] === 'git' && argv.includes('--git-common-dir')) return { exitCode: 0, stdout: `${REPO}/.git\n` }
    if (argv[0] === 'git' && argv.includes('--is-ancestor')) return { exitCode: 1 }
    return gh(argv)
  }
  return f
}

const started = (f: ReturnType<typeof fakes>) => f.ran.filter(one => one.argv[0] === 'claude')

test('without an architecture folder the project offers to create the map, and a press starts one init', async ($, on) => {
  const f = prFakes(on, false)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /Architecture maps/)).toBe(true)
  expect(await hasText(ui, /\+ create map/)).toBe(true)
  await ui.press({ key: 'init:acme/app' })
  expect(started(f).map(one => one.argv)).toEqual([['claude', '--bg', '-n', 'desk · arch · app init', '--model', 'sonnet', '/h-architecture init, then publish']])
  expect(started(f)[0]!.cwd).toBe(REPO)
  await ui.unmount()
})

test('open PRs in other repos that mention a linked repo show in their own group, without the linked repo own PRs', async ($, on) => {
  const f = prFakes(on)
  const mention = (repo: string, number: number) => ({ ...prJson(number), repository: { nameWithOwner: repo } })
  const gh = ghFake([prJson(12)], [], [], [mention('acme/infra', 40), mention('acme/app', 12)])
  const base = f.run
  f.run = argv => (ghArgs(argv)?.[0] === 'search' ? gh(argv) : base(argv))
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /Mentions this project · 1/)).toBe(true)
  expect(await keys(ui)).toContain('pr:acme/infra#40')
  const search = f.ran.map(one => ghArgs(one.argv)).find(args => args?.[0] === 'search')
  expect(search?.slice(0, 7)).toEqual(['search', 'prs', '"app"', '--owner', 'acme', '--state', 'open'])
  await ui.press({ key: 'pr:acme/infra#40' })
  await ui.press({ key: 'pr:acme/infra#40' })
  expect(await hasText(ui, /#40/)).toBe(true)
  await ui.unmount()
})

test('the merged list shows three, and a press on the more line unfolds the rest and folds them back', async ($, on) => {
  const f = prFakes(on)
  const gh = ghFake([prJson(12)], [], [merged(7), merged(6), merged(8), merged(5), merged(4)])
  const base = f.run
  f.run = argv => (ghArgs(argv)?.join(' ').includes('merged') ? gh(argv) : base(argv))
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  const shown = async () => (await keys(ui)).filter(one => /^pr:acme\/app#[4-8]$/.test(one)).length
  expect(await shown()).toBe(3)
  expect(await hasText(ui, /▸ 2 more merged/)).toBe(true)
  await ui.press({ key: 'merged-toggle' })
  expect(await shown()).toBe(5)
  await ui.press({ key: 'merged-toggle' })
  expect(await shown()).toBe(3)
  await ui.unmount()
})

test('a running review started from home shows on the Agents tab, and its PR card offers a chat and its Agents card attaches on a title click', async ($, on) => {
  const f = prFakes(on)
  const base = f.run
  const agents = JSON.stringify([{ id: 'eeeeeeee', sessionId: 'rr', name: 'review · app#12', state: 'working', startedAt: Date.now() - 30_000, cwd: '/home/u' }])
  f.run = argv => (argv.join(' ') === '/bin/zsh -lc claude agents --json' ? { exitCode: 0, stdout: agents } : base(argv))
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  const all = await keys(ui)
  expect(all.some(one => one.startsWith('attach:'))).toBe(false)
  expect(all.some(one => one.startsWith('chat:'))).toBe(true)
  await ui.press({ key: 'tab:agents' })
  expect(await keys(ui)).toContain('agent:eeeeeeee')
  await ui.press({ key: 'agent:eeeeeeee' })
  expect(f.copied).toContain('claude attach eeeeeeee')
  await ui.unmount()
})

test('the PR card stacks request changes, comment and merge; notes post as typed and merge needs two presses', async ($, on) => {
  const f = prFakes(on)
  const base = f.run
  f.run = argv => (['review', 'comment', 'merge'].includes(ghArgs(argv)?.[1] ?? '') ? { exitCode: 0, stdout: '' } : base(argv))
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  const card = (await keys(ui)).find(one => one.endsWith(':request'))!.replace(/:request$/, '')
  expect(await keys(ui)).toEqual(expect.arrayContaining([`${card}:comment`, `${card}:merge`]))
  await ui.press({ key: `${card}:request` })
  expect(await hasText(ui, /Request changes · not sent yet · Enter posts it as you/)).toBe(true)
  await ui.input({ key: 'pr-note', text: 'Please split the workflow.', kind: 'submit' })
  await wait(20)
  const posted = f.ran.map(one => ghArgs(one.argv))
  expect(posted).toContainEqual(['pr', 'review', '12', '-R', 'acme/app', '--request-changes', '--body', 'Please split the workflow.'])
  expect(await hasText(ui, /Enter posts it as you/)).toBe(false)
  const merge = ['pr', 'merge', '12', '-R', 'acme/app', '--squash']
  await ui.press({ key: `${card}:merge` })
  expect(f.ran.map(one => ghArgs(one.argv))).not.toContainEqual(merge)
  await ui.press({ key: `${card}:merge` })
  expect(f.ran.map(one => ghArgs(one.argv))).toContainEqual(merge)
  await ui.unmount()
})

test('the cursor PR card has clickable review, approve and link buttons', async ($, on) => {
  const f = prFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  const all = await keys(ui)
  const card = all.find(one => one.endsWith(':review'))
  expect(card).toBeDefined()
  expect(all).toContain(card!.replace(/:review$/, ':approve'))
  expect(all).toContain(card!.replace(/:review$/, ':github'))
  await ui.press({ key: card! })
  await ui.input({ key: 'pr-note', text: '', kind: 'submit' })
  expect(started(f).at(-1)!.argv.slice(0, 4)).toEqual(['claude', '--bg', '-n', 'desk · review · app#12'])
  await ui.unmount()
})

test('merged rows carry an icon only, the header holds the key, and s syncs once', async ($, on) => {
  const f = prFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /⚠ not synced {2}◆ changed {2}✓ no change {2}● needs model/)).toBe(true)
  const row = (await ui.find({ type: 'Button', key: 'pr:acme/app#8' } as never)) as any
  expect(row.text).toContain('⚠')
  expect(row.text).not.toContain('not synced')
  expect(((await ui.find({ type: 'Button', key: 'pr:acme/app#7' } as never)) as any).text).toContain('◆')
  expect(((await ui.find({ type: 'Button', key: 'pr:acme/app#6' } as never)) as any).text).toContain('✓')
  expect(f.ran.some(one => one.argv.join(' ') === `git -C ${REPO} merge-base --is-ancestor sha8 synced`)).toBe(true)
  await ui.press({ key: 'sync' })
  expect(started(f)).toHaveLength(1)
  expect(started(f)[0]).toEqual({ argv: ['claude', '--bg', '-n', 'desk · arch · app sync', '--model', 'sonnet', '/h-architecture sync, then publish'], cwd: REPO })
  await ui.press({ key: 'pr:acme/app#7' })
  expect(await ui.find({ type: 'Button', key: 'pr:acme/app#7:sync' } as never)).toBeUndefined()
  await ui.press({ key: 'pr:acme/app#8' })
  await ui.press({ key: 'pr:acme/app#8:sync' })
  expect(started(f)).toHaveLength(2)
  expect(started(f)[1]).toEqual(started(f)[0])
  await ui.unmount()
})

test('approve needs a second press, review runs the code-review command, and links open the right pages', async ($, on) => {
  const f = prFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  await ui.press({ key: 'pr:acme/app#12' })
  const approve = ['pr', 'review', '12', '-R', 'acme/app', '--approve']
  await ui.press({ key: 'approve' })
  expect(await hasText(ui, /Approve #12\?/)).toBe(true)
  expect(f.ran.map(one => ghArgs(one.argv))).not.toContainEqual(approve)
  await ui.press({ key: 'approve' })
  expect(f.ran.map(one => ghArgs(one.argv))).toContainEqual(approve)

  await ui.press({ key: 'review' })
  expect(started(f).some(one => one.argv.includes('desk · review · app#12'))).toBe(false)
  await ui.input({ key: 'pr-note', text: '', kind: 'submit' })
  const review = started(f).at(-1)!.argv
  expect(review.slice(0, 6)).toEqual(['claude', '--bg', '-n', 'desk · review · app#12', '--model', 'sonnet'])
  expect(review[6]).toMatch(/^\/code-review https:\/\/github\.com\/acme\/app\/pull\/12\n\nWhen your review is final, do not post it to GitHub.* \/home\/u\/\.claude\/cache\/desk-reviews\/acme__app__12\.json /s)
  expect(review.join(' ')).not.toMatch(/--comment|--post/)

  for (const [key, url] of [
    ['open-pr', 'https://github.com/acme/app/pull/12'],
    ['open-graphite', 'https://app.graphite.com/github/pr/acme/app/12'],
  ] as const) {
    await ui.press({ key })
    expect(f.ran.filter(one => one.argv[0] === 'open').at(-1)!.argv).toEqual(['open', url])
  }
  await ui.unmount()
})

test('the Settings tab picks a run model and effort from a list, saves them to the config and adds them to that run', async ($, on) => {
  const f = prFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:settings' })
  expect(await hasText(ui, /Review a PR/)).toBe(true)
  expect(await hasText(ui, /^default · haiku ▾$/)).toBe(true)
  await ui.press({ key: 'run:review:model' })
  expect(await keys(ui)).toContain('pick:review:model:fable')
  await ui.press({ key: 'pick:review:model:opus' })
  await wait(20)
  expect(await keys(ui)).not.toContain('pick:review:model:fable')
  await ui.press({ key: 'run:review:effort' })
  await ui.press({ key: 'pick:review:effort:medium' })
  await wait(20)
  const saved = JSON.parse(f.files[CONFIG_PATH] as string)
  expect(saved.runs.review).toEqual({ model: 'opus', effort: 'medium' })
  expect(saved.projects).toEqual(JSON.parse(CONFIG).projects)
  await ui.press({ key: 'project:App' })
  await ui.press({ key: 'tab:prs' })
  await ui.press({ key: 'pr:acme/app#12' })
  await ui.press({ key: 'review' })
  await ui.input({ key: 'pr-note', text: '', kind: 'submit' })
  const review = started(f).at(-1)!.argv
  expect(review.slice(-5, -1)).toEqual(['--model', 'opus', '--effort', 'medium'])
  expect(review.at(-1)).toMatch(/^\/code-review https:\/\/github\.com\/acme\/app\/pull\/12\n/)
  await ui.unmount()
})

test('stacked PRs show in stack order under their root, indented, with the stack size and each base', async ($, on) => {
  const f = prFakes(on)
  const head = (n: number) => `sam/acme-${n}-sample`
  const gh = ghFake([prJson(22, { baseRefName: head(21) }), prJson(12), prJson(21, { baseRefName: head(20) }), prJson(20, { baseRefName: 'main' })], [], [])
  const base = f.run
  f.run = argv => (ghArgs(argv) === undefined ? base(argv) : gh(argv))
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  const order = (await keys(ui)).filter(one => /^pr:acme\/app#\d+$/.test(one))
  expect(order).toEqual(['pr:acme/app#12', 'pr:acme/app#20', 'pr:acme/app#21', 'pr:acme/app#22'])
  expect(await hasText(ui, /^┌ $/)).toBe(true)
  expect(await hasText(ui, /^└ $/)).toBe(true)
  expect(await hasText(ui, /^  └ $/)).toBe(true)
  await ui.press({ key: 'pr:acme/app#20' })
  expect(await hasText(ui, /stack of 3/)).toBe(true)
  await ui.press({ key: 'pr:acme/app#22' })
  expect(await hasText(ui, /on #21/)).toBe(true)
  await ui.unmount()
})

test('a finished review renamed by job tags still shows on its PR card: a tag, its findings and a See review button', async ($, on) => {
  const f = prFakes(on)
  const session = '11111111-2222-3333-4444-555555555555'
  const agent = { id: 'abcdef12', sessionId: session, name: 'code · app#12', state: 'done', startedAt: Date.now() - 60_000 }
  const report = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'ReportFindings', input: { findings: [{ severity: 'important', short_summary: 'drops the last row' }, { severity: 'nit', short_summary: 'rename a var' }] } }] } }
  const base = f.run
  f.run = argv => {
    if (argv.join(' ') === '/bin/zsh -lc claude agents --json') return { exitCode: 0, stdout: JSON.stringify([agent]) }
    if (argv[0] === '/bin/zsh' && String(argv[2]).startsWith('tail')) return { exitCode: 0, stdout: `${JSON.stringify(report)}\n` }
    return base(argv)
  }
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /^◆ 1 important$/)).toBe(true)
  expect(await hasText(ui, /Claude review · 1 important · 1 nit/)).toBe(true)
  expect(await hasText(ui, /^drops the last row$/)).toBe(true)
  expect(await hasText(ui, /^ See review $/)).toBe(true)
  await ui.unmount()
})

test('an armed approve resets when anything else is pressed', async ($, on) => {
  const f = prFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  await ui.press({ key: 'pr:acme/app#12:approve' })
  expect(await hasText(ui, /Approve\? press again/)).toBe(true)
  await ui.press({ key: 'pr:acme/app#12:comment' })
  await wait(20)
  expect(await hasText(ui, /Approve\? press again/)).toBe(false)
  expect(ghArgs(f.ran.at(-1)?.argv ?? [])?.slice(0, 2)).not.toEqual(['pr', 'review'])
  await ui.unmount()
})

test('todos: a project list and a global one, saved to a file, ticked done, deleted on a second press, and project ones shown on demand', async ($, on) => {
  const f = prFakes(on)
  const file = CONFIG_PATH.replace('issue-desk.json', 'issue-desk-todos.json')
  const saved = () => JSON.parse(f.files[file] as string).todos as { text: string; project: string | null; isDone: boolean }[]
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:todos' })
  await ui.input({ key: 'todo-new', text: 'Ship the stack', kind: 'submit' })
  await wait(20)
  expect(saved()).toEqual([expect.objectContaining({ text: 'Ship the stack', project: 'App', isDone: false })])
  expect(await hasText(ui, /^Ship the stack$/)).toBe(true)
  await ui.press({ key: 'tab:all-todos' })
  expect(await hasText(ui, /^Ship the stack$/)).toBe(false)
  await ui.input({ key: 'todo-new', text: 'Renew the passport', kind: 'submit' })
  await wait(20)
  expect(saved().map(one => one.project)).toEqual(['App', null])
  await ui.press({ key: 'todos-projects' })
  expect(await hasText(ui, /^Ship the stack$/)).toBe(true)
  const id = (await keys(ui)).find(one => one.startsWith('todo-x:'))!
  await ui.press({ key: id })
  expect(saved()).toHaveLength(2)
  await ui.press({ key: id })
  await wait(20)
  expect(saved()).toHaveLength(1)
  await ui.unmount()
})

test('global pages hide the project tab bar, and a project click returns to its tabs', async ($, on) => {
  const f = prFakes(on)
  const ui = await mountLoaded($, f)
  expect(await keys(ui)).toContain('tab:prs')
  await ui.press({ key: 'tab:all-todos' })
  expect(await keys(ui)).not.toContain('tab:prs')
  await ui.press({ key: 'tab:settings' })
  expect(await keys(ui)).not.toContain('tab:prs')
  await ui.press({ key: 'project:App' })
  expect(await keys(ui)).toContain('tab:prs')
  await ui.unmount()
})

test('This chat is a global page with the model and effort pickers, Compass, and the chat files and PRs', async ($, on) => {
  const f = prFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:this-chat' })
  expect(await keys(ui)).not.toContain('tab:prs')
  expect(await keys(ui)).toContain('chat-tab:chat-compass')
  expect(await hasText(ui, /^Files · 0$/)).toBe(true)
  expect(await hasText(ui, /^PRs · 0$/)).toBe(true)
  await ui.press({ key: 'chat:model' })
  expect(await keys(ui)).toContain('chat:model:sonnet')
  await ui.press({ key: 'project:App' })
  expect(await keys(ui)).toContain('tab:prs')
  await ui.unmount()
})

test('This chat has Overview and Compass tabs, and Compass is not a project tab', async ($, on) => {
  const f = prFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'project:App' })
  expect(await keys(ui)).not.toContain('tab:compass')
  await ui.press({ key: 'tab:this-chat' })
  expect(await keys(ui)).toContain('chat-tab:chat-compass')
  await ui.press({ key: 'chat-tab:chat-compass' })
  expect(await hasText(ui, /^Files · 0$/)).toBe(false)
  await ui.press({ key: 'chat-tab:this-chat' })
  expect(await hasText(ui, /^Files · 0$/)).toBe(true)
  await ui.unmount()
})

test('a note typed before Review with Claude goes to the review prompt and is never posted to GitHub', async ($, on) => {
  const f = prFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  await ui.press({ key: 'pr:acme/app#12' })
  await ui.press({ key: 'review' })
  await ui.input({ key: 'pr-note', text: 'check the retry logic', kind: 'submit' })
  const prompt = started(f).at(-1)!.argv.at(-1)!
  expect(prompt.startsWith('/code-review https://github.com/acme/app/pull/12\n\nNote from the user for this review: check the retry logic\n\nWhen your review is final')).toBe(true)
  expect(f.ran.map(one => ghArgs(one.argv)).some(args => args?.join(' ').includes('check the retry logic'))).toBe(false)
  await ui.unmount()
})

test('a review draft shows as ready, opens in the card, edits in the editor, and its Request changes posts the edited text with the inline comments and no other fields', async ($, on) => {
  const f = prFakes(on)
  const path = '/home/u/.claude/cache/desk-reviews/acme__app__12.json'
  f.files[path] = JSON.stringify({ commit_id: 'abc', event: 'REQUEST_CHANGES', body: 'Two problems.', comments: [{ path: 'src/a.ts', line: 4, side: 'RIGHT', body: 'drops the last row', extra: 'x' }], junk: true })
  const base = f.run
  const posted: unknown[] = []
  f.run = (argv, cwd) => {
    const args = ghArgs(argv)
    if (args?.[0] === 'api') return posted.push({ args, payload: JSON.parse(String(f.files[args.at(-1)!])) }), { exitCode: 0, stdout: '{}' }
    return base(argv, cwd)
  }
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /◆ review ready/)).toBe(true)
  await ui.press({ key: 'pr:acme/app#12' })
  expect(await hasText(ui, /Review ready · 1 inline$/)).toBe(true)
  expect(await hasText(ui, /^Request changes$/)).toBe(true)
  expect(await ui.find({ type: 'Button', key: 'approve' } as never)).toBeUndefined()
  expect(await hasText(ui, /^src\/a\.ts:4$/)).toBe(false)
  await ui.press({ key: 'draft:acme/app#12:view' })
  expect(await hasText(ui, /^src\/a\.ts:4$/)).toBe(true)
  await ui.press({ key: 'open-pr' })
  expect(await hasText(ui, /^src\/a\.ts:4$/)).toBe(false)
  await ui.press({ key: 'draft:acme/app#12:view' })
  await ui.press({ key: 'draft:acme/app#12:top' })
  expect(await hasText(ui, /^src\/a\.ts:4$/)).toBe(false)

  const edit = '/home/u/.claude/cache/desk-reviews/acme__app__12.md'
  await ui.press({ key: 'draft:acme/app#12:edit' })
  expect(f.files[edit]).toBe('Two problems.\n\n<!-- inline 1 · src/a.ts:4 -->\ndrops the last row\n')
  expect(f.ran.some(one => one.argv.join(' ') === `open -t ${edit}`)).toBe(true)
  f.files[edit] = 'One problem.\n\n<!-- inline 1 · src/a.ts:4 -->\nloses the last row\n'
  await ui.press({ key: 'draft:acme/app#12:view' })
  expect(await hasText(ui, /✎ edited/)).toBe(true)

  await ui.press({ key: 'draft:acme/app#12:post:REQUEST_CHANGES' })
  expect(posted).toEqual([])
  await ui.press({ key: 'draft:acme/app#12:post:REQUEST_CHANGES' })
  expect(posted).toEqual([
    {
      args: ['api', '--method', 'POST', 'repos/acme/app/pulls/12/reviews', '--input', '/home/u/.claude/cache/desk-reviews/acme__app__12.payload'],
      payload: { commit_id: 'abc', event: 'REQUEST_CHANGES', body: 'One problem.', comments: [{ path: 'src/a.ts', line: 4, side: 'RIGHT', body: 'loses the last row' }] },
    },
  ])
  expect(path in f.files).toBe(false)
  expect(edit in f.files).toBe(false)
  expect('/home/u/.claude/cache/desk-reviews/acme__app__12.posted' in f.files).toBe(true)
  expect('/home/u/.claude/cache/desk-reviews/acme__app__12.posted.md' in f.files).toBe(true)
  expect(JSON.parse(f.files['/home/u/.claude/cache/desk-reviews/acme__app__12.sent']!)).toMatchObject({ event: 'REQUEST_CHANGES', comments: 1 })
  await ui.press({ key: 'open-pr' })
  expect(await hasText(ui, /✓ Your review is posted/)).toBe(true)
  expect(await keys(ui)).toContain('sent:acme/app#12:github')
  await ui.unmount()
})

test('hiding an open review draft scrolls the page back to where it was before the review opened', async ($, on) => {
  const f = prFakes(on)
  f.files['/home/u/.claude/cache/desk-reviews/acme__app__12.json'] = JSON.stringify({ body: 'Body.', comments: [{ path: 'a.ts', line: 1, body: 'c' }] })
  const shift = async () => (await ui.findAll({ type: 'Box' } as never)).find((one: any) => one.props.position === 'relative' && one.props.top !== undefined)?.props.top
  const scroll = (offset: number, by: number) => $.ui.scroll({ component: 'Pane', requestId: 'desk', offset, by, bodyRows: 10, contentRows: 80, origin: { kind: 'person' } } as never)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  await ui.press({ key: 'pr:acme/app#12' })
  await scroll(0, 4)
  expect(await shift()).toBe(-4)
  await ui.press({ key: 'draft:acme/app#12:view' })
  await scroll(4, 20)
  expect(await shift()).toBe(-24)
  await ui.press({ key: 'draft:acme/app#12:top' })
  expect(await shift()).toBe(-4)
  await ui.unmount()
})

test('This chat shows each of its PRs with a GitHub and a Graphite link', async ($, on) => {
  const f = prFakes(on)
  on('tool.call', (_: unknown, e: any) => ({ result: {}, text: e.tool === 'Bash' ? 'https://github.com/acme/app/pull/7' : 'ok' }))
  const ui = await mountLoaded($, f)
  await $.tool.call({ tool: 'Bash', command: 'gh pr create --fill' })
  await ui.press({ key: 'tab:this-chat' })
  await ui.press({ key: 'this-chat:github:acme/app#7' })
  await ui.press({ key: 'this-chat:graphite:acme/app#7' })
  const opened = f.ran.filter(one => one.argv[0] === 'open').map(one => one.argv[1])
  expect(opened).toEqual(['https://github.com/acme/app/pull/7', 'https://app.graphite.com/github/pr/acme/app/7'])
  await ui.unmount()
})

test('a Request changes box opened before the review was posted does not come back after the post', async ($, on) => {
  const f = prFakes(on)
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  await ui.press({ key: 'pr:acme/app#12:request' })
  expect(await hasText(ui, /Request changes · not sent yet/)).toBe(true)
  f.files['/home/u/.claude/cache/desk-reviews/acme__app__12.sent'] = JSON.stringify({ event: 'REQUEST_CHANGES', at: Date.now() + 60_000, comments: 3 })
  await ui.press({ key: 'tab:issues' })
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /✓ Your review is posted/)).toBe(true)
  expect(await hasText(ui, /not sent yet/)).toBe(false)
  await ui.unmount()
})
