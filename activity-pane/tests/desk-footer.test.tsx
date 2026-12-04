import { expect, test } from 'claude-code/testing'

import { CONFIG, CONFIG_PATH, fakes, ghFake, prJson, wait } from './desk-fakes'

const MODE = { plugin: 'activity-pane', component: 'SessionMode', surface: 'terminal', props: { modes: [] } } as never
const others = [prJson(21, { author: { login: 'kim' } }), prJson(22, { author: { login: 'kim' } })]

const mine = (n: number) => prJson(n, { author: { login: 'sam' }, headRefName: `feature-${n}`, reviewDecision: 'CHANGES_REQUESTED' })

async function footer($: any) {
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await wait(60)
  return $.ui.mount(MODE)
}

test('with items that need me the footer shows desk N after PRs, and pressing it opens the desk', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  f.run = ghFake([mine(21), mine(22)])
  const ui = await footer($)
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.map((one: any) => one.text)).toEqual(['Files ›', 'PRs ›', 'Desk 2 ●'.padEnd('Desk 99 ●'.length)])
  await ui.press({ key: 'open-desk' })
  expect(f.opened.at(-1)).toMatchObject({ id: 'desk' })
  await ui.unmount()
})

test('a count above 99 is capped so the desk slot never grows', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  const many = Array.from({ length: 120 }, (_, i) => mine(100 + i))
  f.run = ghFake(many)
  const ui = await footer($)
  expect((await ui.findAll({ type: 'Button' })).map((one: any) => one.text)).toContain('Desk 99 ●')
  await ui.unmount()
})

test('with nothing that needs me the footer still shows a plain Desk button that opens the desk', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  f.run = ghFake(others, [])
  const ui = await footer($)
  expect((await ui.findAll({ type: 'Button' })).map((one: any) => one.text)).toEqual(['Files ›', 'PRs ›', 'Desk ›'.padEnd('Desk 99 ●'.length)])
  await ui.unmount()
})
