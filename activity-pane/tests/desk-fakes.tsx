import type { DeskIssue, DeskPr } from '../hooks/desk/types'

export const wait = (ms = 30) => new Promise(resolve => (globalThis as any).setTimeout(resolve, ms))

export const DESK = (columns = 100) =>
  ({
    plugin: 'activity-pane',
    component: 'Pane',
    requestId: 'desk',
    surface: 'terminal',
    props: { title: 'Issue Desk', isFocused: false, bodyColumns: columns, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
  }) as never

export const CONFIG_PATH = '/home/u/.claude/issue-desk.json'

export const CONFIG = JSON.stringify({
  projects: [
    { name: 'App', repos: [{ slug: 'acme/app', path: '~/code/app' }], linear: ['App'] },
    { name: 'Docs', repos: [], linear: [] },
  ],
  launch: ['--model', 'sonnet'],
})

type Ran = { exitCode: number; stdout: string; stderr: string; isStdoutTruncated: false; isStderrTruncated: false }
export type Fakes = {
  hostOffsets?: number[]
  toasts?: string[]
  files: Record<string, string>
  run: (argv: string[], cwd?: string) => Partial<Ran> | undefined
  mcp?: (server: string, tool: string, args: any) => unknown
  ran: { argv: string[]; cwd?: string; stdin?: string }[]
  copied: string[]
  submitted: any[]
  opened: any[]
  hold?: (argv: string[]) => boolean
  gate?: Promise<void>
  open?: () => void
}

export function ghArgs(argv: string[]): string[] | null {
  return argv[0] === '/bin/zsh' && argv[3] === 'zsh' ? argv.slice(4) : null
}

export function fakes(on: any, init: Partial<Fakes> = {}): Fakes {
  const f: Fakes = { files: {}, run: () => undefined, ran: [], copied: [], submitted: [], opened: [], ...init }
  f.gate = new Promise<void>(resolve => {
    f.open = resolve
  })
  on('command.register', () => ({ value: { command: 'x' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.id', () => ({ value: 's1' }))
  on('ui.open', (_: unknown, e: any) => (f.opened.push(e), { value: { isPlaced: true } }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', (_: unknown, e: any) => ((f.toasts = [...(f.toasts ?? []), String(e.text ?? e.message ?? JSON.stringify(e))]), { value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  const store: Record<string, unknown> = {}
  on('store.get', (_: unknown, e: any) => ({ value: store[e.key] ?? null }))
  on('store.set', (_: unknown, e: any) => ((store[e.key] = e.value), { value: undefined }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'HOME' ? '/home/u' : undefined }))
  on('fs.read', (_: unknown, e: any) => {
    if (e.path in f.files) return { value: f.files[e.path] }
    const suffix = Object.keys(f.files).find(key => key.startsWith('*') && e.path.endsWith(key.slice(1)))
    if (suffix) return { value: f.files[suffix] }
    throw new Error('ENOENT')
  })
  on('fs.stat', (_: unknown, e: any) => {
    if (Object.keys(f.files).some(path => path === e.path || path.startsWith(`${e.path}/`))) return { value: { kind: 'directory', size: 0, mtimeMs: 0, isLink: false, version: '1' } }
    throw new Error('ENOENT')
  })
  on('fs.list', (_: unknown, e: any) => {
    const names = Object.keys(f.files).filter(key => key.startsWith(`${e.path}/`)).map(key => key.slice(e.path.length + 1)).filter(name => !name.includes('/'))
    if (names.length === 0) throw new Error('ENOENT')
    return { value: names.map(name => ({ name, kind: 'file' })) }
  })
  on('ui.scroll', (_: unknown, e: any) => ((f.hostOffsets = [...(f.hostOffsets ?? []), e.offset ?? -1]), { value: {} }))
  on('fs.exists', (_: unknown, e: any) => ({ value: e.path in f.files }))
  on('fs.remove', (_: unknown, e: any) => (delete f.files[e.path], { value: undefined }))
  on('fs.rename',(_: unknown, e: any) => ((f.files[e.to] = f.files[e.from]!), delete f.files[e.from], { value: undefined }))
  on('fs.write', (_: unknown, e: any) => ((f.files[e.path] = e.content ?? e.text ?? e.data), { value: undefined }))
  on('ui.copy', (_: unknown, e: any) => (f.copied.push(e.text), { value: { isCopied: true } }))
  on('prompt.submit', (_: unknown, e: any) => (f.submitted.push({ text: e.text, asUser: e.asUser ?? e.origin?.asUser }), { text: e.text }))
  on('process.run', async (_: unknown, e: any) => {
    const cwd = e.init?.cwd ?? e.cwd
    f.ran.push({ argv: e.argv, cwd, stdin: e.init?.stdin })
    if (f.hold?.(e.argv)) await f.gate
    const out = f.run(e.argv, cwd)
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

export function ghFake(open: unknown[], asking: unknown[] = [], merged: unknown[] = [], mentions: unknown[] = []) {
  return (argv: string[]) => {
    const args = ghArgs(argv)
    if (!args) return undefined
    if (args[0] === 'api') return { exitCode: 0, stdout: 'sam\n' }
    if (args[0] === 'auth') return { exitCode: 0, stdout: 'sam\nsam-work\n' }
    if (args[0] === 'search') return { exitCode: 0, stdout: JSON.stringify(mentions) }
    if (args[0] === 'pr' && args.includes('--state')) {
      const list = args.includes('merged') ? merged : args.includes('--search') ? asking : open
      return { exitCode: 0, stdout: JSON.stringify(list) }
    }
    return undefined
  }
}

export async function mountLoaded($: any, f: Fakes, columns = 100) {
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount(DESK(columns))
  await wait()
  return ui
}

const texts = async (ui: any) => (await ui.findAll({ type: 'Text' })).map((one: any) => String(one.text))
export const hasText = async (ui: any, re: RegExp) => (await texts(ui)).some((text: string) => re.test(text))
export const inputNode = async (ui: any, key: string): Promise<any> => ui.find({ type: 'Input', key } as never)
export const keys = async (ui: any): Promise<string[]> => (await ui.findAll({ type: 'Button' })).map((one: any) => String(one.key))

export const issueJson = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: `Sample issue ${id}`,
  status: 'Todo',
  statusType: 'unstarted',
  labels: ['Bug'],
  assignee: 'sam@acme.dev',
  project: 'App',
  priority: { value: 3, name: 'Medium' },
  gitBranchName: `sam/${id.toLowerCase()}-fix`,
  url: `https://linear.app/acme/issue/${id}`,
  ...extra,
})

export const deskIssue = (extra: Partial<DeskIssue> = {}): DeskIssue => ({
  key: 'ACME-12', title: 'Sample', statusType: 'unstarted', status: 'Todo', labels: [], assignee: null, priority: 0, branch: 'sam/acme-12-fix', url: '', project: 'App', ...extra,
})

export const deskPr = (extra: Partial<DeskPr> = {}): DeskPr => ({
  repo: 'acme/app', number: 12, title: 'Sample', author: 'sam', headRefName: 'sam/acme-12-fix', isDraft: false, review: 'none', checks: 'pass', additions: 1, deletions: 1, changedFiles: 1, mine: true, asksMe: false, ...extra,
})

export function linearFake(pages: unknown[][], seen: any[] = []) {
  return (server: string, tool: string, args: any) => {
    seen.push({ server, tool, args })
    if (tool === 'whoami') return { email: 'sam@acme.dev' }
    if (tool === 'get_issue') return { id: args.id, description: 'The sample description.' }
    if (tool === 'list_comments') return { comments: [{ id: 'c1' }, { id: 'c2' }] }
    const index = args.cursor ? Number(args.cursor) : 0
    return { issues: pages[index]!, hasNextPage: index + 1 < pages.length, cursor: String(index + 1) }
  }
}
