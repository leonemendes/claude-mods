import { expect, test } from 'claude-code/testing'

import { layoutFor, parseConfig } from '../hooks/desk/config'

const wait = (ms = 30) => new Promise(resolve => (globalThis as any).setTimeout(resolve, ms))

const DESK = (columns = 100) =>
  ({
    plugin: 'activity-pane',
    component: 'Pane',
    requestId: 'desk',
    surface: 'terminal',
    props: { title: 'Issue Desk', isFocused: false, bodyColumns: columns, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
  }) as never

const CONFIG = JSON.stringify({
  projects: [
    { name: 'App', repos: [{ slug: 'acme/app', path: '~/code/app' }], linear: ['App'] },
    { name: 'Docs', repos: [], linear: [] },
  ],
  launch: ['--model', 'sonnet'],
})

type Ran = { exitCode: number; stdout: string; stderr: string; isStdoutTruncated: false; isStderrTruncated: false }
export type Fakes = {
  files: Record<string, string>
  run: (argv: string[], cwd?: string) => Partial<Ran> | undefined
  mcp?: (server: string, tool: string, args: any) => unknown
  ran: { argv: string[]; cwd?: string }[]
  copied: string[]
  submitted: any[]
}

export function ghArgs(argv: string[]): string[] | null {
  return argv[0] === '/bin/zsh' && argv[3] === 'zsh' ? argv.slice(4) : null
}

export function fakes(on: any, init: Partial<Fakes> = {}): Fakes {
  const f: Fakes = { files: {}, run: () => undefined, ran: [], copied: [], submitted: [], ...init }
  on('command.register', () => ({ value: { command: 'x' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.id', () => ({ value: 's1' }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('store.get', () => ({ value: null }))
  on('store.set', () => ({ value: undefined }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.read', (_: unknown, e: any) => {
    if (e.path in f.files) return { value: f.files[e.path] }
    throw new Error('ENOENT')
  })
  on('fs.stat', (_: unknown, e: any) => {
    if (Object.keys(f.files).some(path => path === e.path || path.startsWith(`${e.path}/`))) return { value: { kind: 'directory', size: 0, mtimeMs: 0, isLink: false, version: '1' } }
    throw new Error('ENOENT')
  })
  on('fs.write', () => ({ value: undefined }))
  on('ui.copy', (_: unknown, e: any) => (f.copied.push(e.text), { value: { isCopied: true } }))
  on('prompt.submit', (_: unknown, e: any) => (f.submitted.push({ text: e.text, asUser: e.asUser }), { text: e.text }))
  on('process.run', (_: unknown, e: any) => {
    f.ran.push({ argv: e.argv, cwd: e.cwd })
    const out = f.run(e.argv, e.cwd)
    return { value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false, ...out } }
  })
  on('mcp.call', (_: unknown, e: any) => {
    if (!f.mcp) throw new Error('not connected')
    const value = f.mcp(e.server, e.tool, e.args)
    return { value: { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false } }
  })

  return f
}

export const prJson = (number: number, extra: Record<string, unknown> = {}) => ({
  number,
  title: `Sample change ${number}`,
  author: { login: 'sam' },
  headRefName: `sam/acme-${number}-sample`,
  isDraft: false,
  reviewDecision: '',
  statusCheckRollup: [{ conclusion: 'SUCCESS' }],
  additions: 10,
  deletions: 2,
  changedFiles: 3,
  ...extra,
})

export function ghFake(open: unknown[], asking: unknown[] = [], merged: unknown[] = []) {
  return (argv: string[]) => {
    const args = ghArgs(argv)
    if (!args) return undefined
    if (args[0] === 'api') return { exitCode: 0, stdout: 'sam\n' }
    if (args[0] === 'pr' && args.includes('--state')) {
      const list = args.includes('merged') ? merged : args.includes('--search') ? asking : open
      return { exitCode: 0, stdout: JSON.stringify(list) }
    }
    return undefined
  }
}

export async function mountLoaded($: any, on: any, f: Fakes, columns = 100) {
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(DESK(columns))
  await wait()
  return ui
}

const texts = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((one: any) => String(one.text))
export const hasText = async (ui: any, re: RegExp) => (await texts(ui)).some(text => re.test(text))

test('parseConfig reports invalid JSON, expands ~ and defaults launch to nothing', () => {
  expect(parseConfig('{')).toHaveProperty('error')
  expect(parseConfig('{"projects": 3}')).toHaveProperty('error')
  const parsed = parseConfig(CONFIG, '/home/u') as any
  expect(parsed.config.projects[0].repos[0]).toEqual({ slug: 'acme/app', path: '/home/u/code/app' })
  expect(parsed.config.projects.map((one: any) => one.name)).toEqual(['App', 'Docs'])
  expect((parseConfig('{"projects": []}') as any).config.launch).toEqual([])
})

test('the desk uses two columns from 80 body columns and drills down below', () => {
  expect(layoutFor(90)).toBe('columns')
  expect(layoutFor(60)).toBe('drill')
})

test('with no config file the desk names the file to create instead of throwing', async ($, on) => {
  const f = fakes(on)
  const ui = await mountLoaded($, on, f)
  expect(await hasText(ui, /~\/\.claude\/issue-desk\.json/)).toBe(true)
  await ui.unmount()
})

test('a config that is not JSON shows one error row', async ($, on) => {
  const f = fakes(on, { files: { '/home/u/.claude/issue-desk.json': '{' } })
  const ui = await mountLoaded($, on, f)
  expect(await hasText(ui, /not valid JSON/)).toBe(true)
  await ui.unmount()
})

test('the PRs tab lists my PR under Yours and a review request under Needs your review, with gh args and no shell text', async ($, on) => {
  const f = fakes(on, { files: { '/home/u/.claude/issue-desk.json': CONFIG } })
  f.run = ghFake([prJson(12), prJson(13, { author: { login: 'kim' } })], [prJson(13, { author: { login: 'kim' } })])
  const ui = await mountLoaded($, on, f)
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /Needs your review/)).toBe(true)
  expect(await hasText(ui, /Yours/)).toBe(true)
  const rows = (await ui.findAll({ type: 'Button' })).map((one: any) => String(one.key))
  expect(rows).toContain('pr:acme/app#12')
  expect(rows).toContain('pr:acme/app#13')
  const text = (n: number) => ui.find({ type: 'Button', key: `pr:acme/app#${n}` } as never)
  expect(((await text(12)) as any).text).toContain('#12')
  const calls = f.ran.map(one => ghArgs(one.argv)).filter(Boolean) as string[][]
  expect(calls.some(args => args.join(' ').includes('-R acme/app --state open'))).toBe(true)
  await ui.unmount()
})

test('a project with no repos shows its tabs without failing', async ($, on) => {
  const f = fakes(on, { files: { '/home/u/.claude/issue-desk.json': CONFIG } })
  f.run = ghFake([])
  const ui = await mountLoaded($, on, f)
  await ui.press({ key: 'project:Docs' })
  await ui.press({ key: 'tab:prs' })
  expect(await hasText(ui, /No watched PRs/)).toBe(true)
  await ui.unmount()
})
