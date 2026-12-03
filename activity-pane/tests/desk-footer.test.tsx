import { expect, test } from 'claude-code/testing'

import { CONFIG, CONFIG_PATH, fakes, ghFake, prJson, wait } from './desk-fakes'

const MODE = { plugin: 'activity-pane', component: 'SessionMode', surface: 'terminal', props: { modes: [] } } as never
const others = [prJson(21, { author: { login: 'kim' } }), prJson(22, { author: { login: 'kim' } })]

async function footer($: any) {
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await wait(60)
  return $.ui.mount(MODE)
}

test('with items that need me the footer shows desk N after PRs, and pressing it opens the desk', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  f.run = ghFake(others, others)
  const ui = await footer($)
  const buttons = await ui.findAll({ type: 'Button' })
  expect(buttons.map((one: any) => one.text)).toEqual(['Files ›', 'PRs ›', 'desk 2 ●'])
  await ui.press({ key: 'open-desk' })
  expect(f.opened.at(-1)).toMatchObject({ id: 'desk' })
  await ui.unmount()
})

test('with nothing that needs me the footer keeps only Files and PRs', async ($, on) => {
  const f = fakes(on, { files: { [CONFIG_PATH]: CONFIG } })
  f.run = ghFake(others, [])
  const ui = await footer($)
  expect((await ui.findAll({ type: 'Button' })).map((one: any) => one.text)).toEqual(['Files ›', 'PRs ›'])
  await ui.unmount()
})
