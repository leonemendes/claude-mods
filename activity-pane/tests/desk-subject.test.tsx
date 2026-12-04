import { expect, test } from 'claude-code/testing'

import { CLASSIFY_PROMPT, classifyArgv, parseSubjects, stripTag, subjectOf } from '../hooks/desk/subject'

import { CONFIG, CONFIG_PATH, fakes, ghFake, hasText, issueJson, keys, linearFake, mountLoaded, prJson } from './desk-fakes'

const isClassify = (argv: string[]) => argv[0] === 'claude' && argv.includes('haiku')

function subjectFakes(on: any, answer: (stdin: string) => { exitCode?: number; stdout?: string }) {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  const gh = ghFake([prJson(9)])
  f.run = (argv, _cwd) => (isClassify(argv) ? answer(f.ran.at(-1)!.stdin ?? '') : gh(argv))
  f.mcp = linearFake([[issueJson('ACME-12'), issueJson('ACME-13', { title: '[Billing] Sample two' })]])
  return f
}

const classified = (f: ReturnType<typeof fakes>) => f.ran.filter(one => isClassify(one.argv))
const billing = JSON.stringify({ 'ACME-12': 'Billing', 'pr:acme/app#9': 'Billing' })

test('the classify argv carries only the fixed prompt', () => {
  expect(classifyArgv()).toEqual(['claude', '-p', '--model', 'haiku', '--output-format', 'text', CLASSIFY_PROMPT, '--tools', ''])
})

test('parseSubjects takes the first JSON block and keeps string values, subjectOf falls back to the tag and Other', () => {
  expect(parseSubjects('noise {"ACME-12":"Billing","pr:acme/app#9":"Billing"} tail')).toEqual({ 'ACME-12': 'Billing', 'pr:acme/app#9': 'Billing' })
  expect(parseSubjects('{"a":1,"b":"Ok"}')).toEqual({ b: 'Ok' })
  expect(parseSubjects('nope')).toEqual({})
  expect(subjectOf('x', '[Docs] Sample', {})).toBe('Docs')
  expect(subjectOf('x', 'Sample', {})).toBe('Other')
  expect(subjectOf('x', '[Docs] Sample', { x: 'Billing' })).toBe('Billing')
  expect(stripTag('[Docs] Sample')).toBe('Sample')
})

test('Classify sends the items on stdin, groups issues and PRs by subject, and the toggle returns to status groups', async ($, on) => {
  const f = subjectFakes(on, () => ({ exitCode: 0, stdout: billing }))
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'classify' })
  expect(classified(f)).toHaveLength(1)
  const run = classified(f)[0]!
  expect(run.argv).toEqual(classifyArgv())
  expect(run.argv.join(' ')).not.toContain('Sample issue')
  expect(run.stdin).toContain('ACME-12\tSample issue ACME-12\tBug')
  expect(run.stdin).toContain('pr:acme/app#9\tSample change 9')
  expect(await hasText(ui, /Billing · 2/)).toBe(true)
  expect(await hasText(ui, /Other/)).toBe(false)
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /Billing · 1/)).toBe(true)
  expect(await keys(ui)).toContain('pr:acme/app#9')
  await ui.press({ key: 'group-toggle' })
  expect(await hasText(ui, /Yours · 1/)).toBe(true)
  await ui.unmount()
})

test('a second Classify sends only the items without a stored subject', async ($, on) => {
  const f = subjectFakes(on, () => ({ exitCode: 0, stdout: billing }))
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'classify' })
  await ui.press({ key: 'classify' })
  expect(classified(f)).toHaveLength(2)
  expect(classified(f)[1]!.stdin).toBe('Existing areas: Billing\nACME-13\t[Billing] Sample two\tBug')
  await ui.unmount()
})

test('a failing classify run shows classify failed and keeps the status groups', async ($, on) => {
  const f = subjectFakes(on, () => ({ exitCode: 1, stdout: '' }))
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'classify' })
  expect(await hasText(ui, /classify failed/)).toBe(true)
  expect(await hasText(ui, /To do · 2/)).toBe(true)
  await ui.unmount()
})

test('by subject, teammates PRs and their drafts stay listed and are sent to classify', async ($, on) => {
  const f = subjectFakes(on, () => ({ exitCode: 0, stdout: billing }))
  const gh = ghFake([prJson(9), prJson(10, { author: { login: 'kim' }, isDraft: true })])
  f.run = (argv, _cwd) => (isClassify(argv) ? { exitCode: 0, stdout: billing } : gh(argv))
  const ui = await mountLoaded($, f)
  await ui.press({ key: 'classify' })
  expect(classified(f)[0]!.stdin).toContain('pr:acme/app#10\tSample change 10')
  await ui.press({ key: 'tab:prs' })
  expect(await keys(ui)).toEqual(expect.arrayContaining(['pr:acme/app#9', 'pr:acme/app#10']))
  await ui.unmount()
})
