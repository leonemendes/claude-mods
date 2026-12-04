import { expect, test } from 'claude-code/testing'

import { classify } from '../hooks/desk/classify'

import { CONFIG, CONFIG_PATH, deskIssue, deskPr, fakes, ghFake, hasText, issueJson, keys, linearFake, mountLoaded, prJson } from './desk-fakes'

const agentOf = (extra: Record<string, unknown> = {}) => ({ id: 'aaaaaaaa', sessionId: 'x', name: 'code · ACME-12', state: 'working', startedAt: 0, issue: 'ACME-12', needs: null, detail: null, tokens: null, ...extra }) as any

test('classify sorts an issue into needs, progress, todo or backlog', () => {
  expect(classify(deskIssue(), [agentOf({ state: 'blocked' })], [])).toBe('needs')
  expect(classify(deskIssue(), [], [deskPr({ review: 'changes' })])).toBe('needs')
  expect(classify(deskIssue(), [], [deskPr({ checks: 'fail' })])).toBe('needs')
  expect(classify(deskIssue(), [agentOf()], [])).toBe('progress')
  expect(classify(deskIssue(), [], [deskPr()])).toBe('progress')
  expect(classify(deskIssue({ statusType: 'started' }), [], [])).toBe('progress')
  expect(classify(deskIssue(), [], [])).toBe('todo')
  expect(classify(deskIssue({ statusType: 'backlog' }), [], [])).toBe('backlog')
  expect(classify(deskIssue({ statusType: 'triage' }), [], [])).toBe('backlog')
})

test('Linear issues are paged into one list, grouped, with done ones left out and a folded backlog', async ($, on) => {
  const seen: any[] = []
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  f.run = ghFake([prJson(12, { headRefName: 'sam/acme-2-fix', reviewDecision: 'CHANGES_REQUESTED' })])
  f.mcp = linearFake(
    [
      [issueJson('ACME-1', { statusType: 'started', status: 'In Progress' }), issueJson('ACME-2')],
      [issueJson('ACME-3', { statusType: 'backlog' }), issueJson('ACME-4', { statusType: 'completed' })],
    ],
    seen,
  )
  const ui = await mountLoaded($, f)
  const rows = await keys(ui)
  expect(rows).toEqual(expect.arrayContaining(['issue:ACME-1', 'issue:ACME-2', 'backlog-toggle']))
  expect(rows).not.toContain('issue:ACME-3')
  expect(rows).not.toContain('issue:ACME-4')
  expect(await hasText(ui, /Needs you · 1/)).toBe(true)
  expect(await hasText(ui, /In progress · 1/)).toBe(true)
  expect(seen.filter(one => one.tool === 'list_issues')).toHaveLength(2)
  expect(seen.find(one => one.tool === 'list_issues').args).toMatchObject({ project: 'App', limit: 100 })
  await ui.press({ key: 'backlog-toggle' })
  expect(await keys(ui)).toContain('issue:ACME-3')
  await ui.unmount()
})

test('with Linear not connected the Issues tab says to connect it and the PRs tab still lists PRs', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  f.run = ghFake([prJson(12)])
  const ui = await mountLoaded($, f)
  expect(await hasText(ui, /connect Linear in claude\.ai/)).toBe(true)
  await ui.press({ key: 'tab:prs' })
  expect(await keys(ui)).toContain('pr:acme/app#12')
  await ui.unmount()
})

test('the Issues tab lists issues only, with a To do group, and the PRs tab counts only watched PRs', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  const strangers = [prJson(40, { author: { login: 'kim' } }), prJson(41, { author: { login: 'kim' } })]
  f.run = ghFake([prJson(12, { headRefName: 'sam/acme-2-fix', reviewDecision: 'CHANGES_REQUESTED' }), ...strangers])
  f.mcp = linearFake([[issueJson('ACME-1', { statusType: 'started' }), issueJson('ACME-2'), issueJson('ACME-3')]])
  const ui = await mountLoaded($, f)
  expect((await keys(ui)).filter(one => one.startsWith('pr:'))).toEqual([])
  expect(await hasText(ui, /Needs you · 1/)).toBe(true)
  expect(await hasText(ui, /To do · 1/)).toBe(true)
  expect(await hasText(ui, /PRs 1/)).toBe(true)
  await ui.unmount()
})

test('opening an issue shows its description and comment count, and o opens it in Linear', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  f.run = ghFake([])
  f.mcp = linearFake([[issueJson('ACME-12')]])
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'issue:ACME-12' })
  expect(await hasText(ui, /The sample description\./)).toBe(true)
  expect(await hasText(ui, /2 comments ▸/)).toBe(true)
  await ui.press({ key: 'open-issue' })
  expect(f.ran.filter(one => one.argv[0] === 'open').map(one => one.argv)).toEqual([['open', 'https://linear.app/acme/issue/ACME-12']])
  await ui.press({ key: 'back' })
  expect(await keys(ui)).toContain('issue:ACME-12')
  await ui.unmount()
})

test('Needs you lists my PRs with changes requested as one-line rows, review requests only mark the PRs tab, and meta follows the priority order', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  const mine = prJson(31, { title: '[Fix] glow on two displays', headRefName: 'feature-glow', reviewDecision: 'CHANGES_REQUESTED' })
  const theirs = prJson(32, { author: { login: 'kim' } })
  f.run = ghFake([mine, theirs], [theirs])
  f.mcp = linearFake([[issueJson('ACME-1', { assignee: null, priority: { value: 1 }, labels: ['to-solve', 'Bug'] }), issueJson('ACME-2', { assignee: 'kim@acme.dev', title: '[Tag] Other' })]])
  const ui = await mountLoaded($, f)
  expect(await keys(ui)).toContain('pr:acme/app#31')
  expect(await keys(ui)).not.toContain('pr:acme/app#32')
  expect(await hasText(ui, /Needs you · 1/)).toBe(true)
  expect(await hasText(ui, /changes requested/)).toBe(true)
  expect(await hasText(ui, /glow on two displays/)).toBe(true)
  expect(await hasText(ui, /\[Fix\]/)).toBe(false)
  expect(await hasText(ui, /P1/)).toBe(true)
  expect(await hasText(ui, /to-solve/)).toBe(false)
  expect(await hasText(ui, /kim/)).toBe(true)
  expect(await hasText(ui, /PRs 2 ●/)).toBe(true)
  await ui.unmount()
})
