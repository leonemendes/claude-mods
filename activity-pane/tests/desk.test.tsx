import { expect, test } from 'claude-code/testing'

import { layoutFor, parseConfig } from '../hooks/desk/config'

import { CONFIG, CONFIG_PATH, fakes, ghArgs, ghFake, hasText, keys, mountLoaded, prJson } from './desk-fakes'

test('parseConfig reports invalid JSON, expands ~ and defaults launch to nothing', () => {
  expect(parseConfig('{')).toHaveProperty('error')
  expect(parseConfig('{"projects": 3}')).toHaveProperty('error')
  const parsed = parseConfig(CONFIG, '/home/u') as any
  expect(parsed.config.projects[0].repos[0]).toEqual({ slug: 'acme/app', path: '/home/u/code/app' })
  expect(parsed.config.projects.map((one: any) => one.name)).toEqual(['App', 'Docs'])
  expect((parseConfig('{"projects": []}') as any).config.launch).toEqual([])
  expect((parseConfig('{"projects": [], "launch": ["--plugin-dir", "~/mods/a"]}', '/home/u') as any).config.launch).toEqual(['--plugin-dir', '/home/u/mods/a'])
})

test('the desk uses two columns from 80 body columns and drills down below', () => {
  expect(layoutFor(90)).toBe('columns')
  expect(layoutFor(60)).toBe('drill')
})

test('with no config file the desk names the file to create instead of throwing', async ($, on) => {
  const f = fakes(on)
  const ui = await mountLoaded($, f)
  expect(await hasText(ui, /~\/\.claude\/issue-desk\.json/)).toBe(true)
  await ui.unmount()
})

test('a config that is not JSON shows one error row', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: '{' } })
  const ui = await mountLoaded($, f)
  expect(await hasText(ui, /not valid JSON/)).toBe(true)
  await ui.unmount()
})

test('the PRs tab lists my PR under Yours and a review request under Needs your review, with gh args only', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  f.run = ghFake([prJson(12), prJson(13, { author: { login: 'kim' } })], [prJson(13, { author: { login: 'kim' } })])
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /Needs your review/)).toBe(true)
  expect(await hasText(ui, /Yours/)).toBe(true)
  expect(await keys(ui)).toEqual(expect.arrayContaining(['pr:acme/app#12', 'pr:acme/app#13']))
  expect(((await ui.find({ type: 'Button', key: 'pr:acme/app#12' } as never)) as any).text).toContain('#12')
  const calls = f.ran.map(one => ghArgs(one.argv)).filter(Boolean) as string[][]
  expect(calls.some(args => args.join(' ').includes('-R acme/app --state open'))).toBe(true)
  expect(await hasText(ui, /^1 ●$/)).toBe(true)
  await ui.unmount()
})

test('teammates PRs show under Team with their drafts folded, and the drafts line unfolds them', async ($, on) => {
  const kim = { author: { login: 'kim' } }
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  f.run = ghFake([prJson(12), prJson(20, kim), prJson(21, { ...kim, isDraft: true }), prJson(22, { ...kim, isDraft: true })])
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /Team/)).toBe(true)
  expect(await hasText(ui, /▸ 2 drafts/)).toBe(true)
  expect(await keys(ui)).toEqual(expect.arrayContaining(['pr:acme/app#12', 'pr:acme/app#20']))
  expect(await keys(ui)).not.toContain('pr:acme/app#21')
  await ui.press({ key: 'team-drafts-toggle' })
  expect(await keys(ui)).toEqual(expect.arrayContaining(['pr:acme/app#21', 'pr:acme/app#22']))
  expect(await hasText(ui, /▾ hide drafts/)).toBe(true)
  await ui.press({ key: 'pr:acme/app#20' })
  await ui.press({ key: 'pr:acme/app#20' })
  expect(await hasText(ui, /Sample change 20/)).toBe(true)
  await ui.unmount()
})

test('a review request read from the PR itself counts even when the search finds none, and a PR I reviewed sits under Reviewed by you', async ($, on) => {
  const kim = { author: { login: 'kim' } }
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  f.run = ghFake([prJson(30, { ...kim, reviewRequests: [{ login: 'sam-work' }], latestReviews: [{ author: { login: 'joe' }, state: 'APPROVED' }] }), prJson(31, { ...kim, latestReviews: [{ author: { login: 'sam' }, state: 'COMMENTED' }] })], [])
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /Needs your review · 1/)).toBe(true)
  expect(await hasText(ui, /Reviewed by you · 1/)).toBe(true)
  expect(await hasText(ui, /Team/)).toBe(false)
  const calls = f.ran.map(one => ghArgs(one.argv)).filter(Boolean) as string[][]
  expect(calls.some(args => args.join(' ').includes('reviewRequests,latestReviews'))).toBe(true)
  await ui.unmount()
})

test('every group header folds its rows and unfolds them again', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  f.run = ghFake([prJson(12), prJson(20, { author: { login: 'kim' } })])
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'tab:prs' })
  expect(await keys(ui)).toContain('pr:acme/app#20')
  await ui.press({ key: 'fold:Team' })
  expect(await keys(ui)).not.toContain('pr:acme/app#20')
  expect(await keys(ui)).toContain('pr:acme/app#12')
  expect(await hasText(ui, /▸ Team · 1/)).toBe(true)
  await ui.press({ key: 'fold:Team' })
  expect(await keys(ui)).toContain('pr:acme/app#20')
  await ui.unmount()
})

test('a project with no repos shows its tabs without failing', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  f.run = ghFake([])
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'project:Docs' })
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /No watched PRs/)).toBe(true)
  await ui.unmount()
})

test('below 80 columns the desk drills down: projects and the global features first, then a page, and back returns', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  f.run = ghFake([prJson(12)])
  const ui = await mountLoaded($, f, 60)
  const home = ['project:App', 'project:Docs', 'tab:all-todos', 'tab:this-chat', 'tab:settings']
  expect(await keys(ui)).toEqual(home)
  await ui.press({ key: 'project:App' })
  expect(await keys(ui)).toContain('tab:prs')
  await ui.press({ key: 'back' })
  expect(await keys(ui)).toEqual(home)
  await ui.press({ key: 'tab:all-todos' })
  expect(await keys(ui)).toContain('todos-projects')
  await ui.press({ key: 'back' })
  expect(await keys(ui)).toEqual(home)
  await ui.press({ key: 'tab:this-chat' })
  expect(await hasText(ui, /^Files · 0$/)).toBe(true)
  await ui.unmount()
})
