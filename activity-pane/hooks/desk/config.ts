import type { EngineInterface } from 'claude-code'

import type { ConfigResult, DeskProject, DeskRepo, RunKind, RunSetting } from './types'

export const CONFIG_FILE = '~/.claude/issue-desk.json'
const WIDE_COLUMNS = 80
export const RUN_KINDS: RunKind[] = ['review', 'act', 'sync', 'classify', 'manager']
export const FALLBACK: Partial<Record<RunKind, RunSetting>> = { classify: { model: 'haiku' }, manager: { model: 'sonnet', effort: 'medium' } }
export const MODELS = ['opus', 'sonnet', 'haiku', 'fable']
export const EFFORTS = ['low', 'medium', 'high', 'xhigh']

export const layoutFor = (bodyColumns: number): 'columns' | 'drill' => (bodyColumns >= WIDE_COLUMNS ? 'columns' : 'drill')

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [])

function parseRuns(raw: unknown): Partial<Record<RunKind, RunSetting>> {
  const runs = (raw ?? {}) as Record<string, { model?: unknown; effort?: unknown } | undefined>

  return Object.fromEntries(
    RUN_KINDS.map(kind => {
      const one = runs[kind] ?? {}
      const model = typeof one.model === 'string' && MODELS.includes(one.model) ? one.model : undefined
      const effort = typeof one.effort === 'string' && EFFORTS.includes(one.effort) ? one.effort : undefined
      return [kind, { ...(model && { model }), ...(effort && { effort }) }]
    }),
  )
}

export const runFlags = (run: RunSetting | undefined): string[] => [...(run?.model ? ['--model', run.model] : []), ...(run?.effort ? ['--effort', run.effort] : [])]

export const expandHome = (path: string, home: string): string => path.replace(/^~(?=\/|$)/, home)

export function parseConfig(text: string, home = ''): ConfigResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { error: `${CONFIG_FILE} is not valid JSON` }
  }
  const projects = (raw as { projects?: unknown } | null)?.projects
  if (!Array.isArray(projects)) {
    return { error: `${CONFIG_FILE} needs a "projects" list` }
  }
  const parsed: DeskProject[] = projects.flatMap((one: Record<string, unknown>) => {
    if (typeof one?.name !== 'string') return []
    const repos = (Array.isArray(one.repos) ? one.repos : []).flatMap((repo: Record<string, unknown>): DeskRepo[] =>
      typeof repo?.slug === 'string' && typeof repo.path === 'string' ? [{ slug: repo.slug, path: expandHome(repo.path, home) }] : [],
    )

    return [{ name: one.name, repos, linear: strings(one.linear) }]
  })

  return { config: { projects: parsed, launch: strings((raw as { launch?: unknown }).launch).map(arg => expandHome(arg, home)), runs: parseRuns((raw as { runs?: unknown }).runs), managerDiffs: (raw as { managerDiffs?: unknown }).managerDiffs === true, githubLogins: strings((raw as { githubLogins?: unknown }).githubLogins) } }
}

export async function homeDir($: EngineInterface): Promise<string> {
  return (await $.env.get('HOME').catch(() => undefined)) ?? ''
}

export async function loadConfig($: EngineInterface): Promise<ConfigResult> {
  const home = await homeDir($)
  try {
    return parseConfig(await $.fs.read(expandHome(CONFIG_FILE, home)), home)
  } catch {
    return { error: `Create ${CONFIG_FILE} with your projects to use the desk` }
  }
}

export async function saveDiffs($: EngineInterface, isOn: boolean): Promise<ConfigResult> {
  const home = await homeDir($)
  const path = expandHome(CONFIG_FILE, home)
  const raw = JSON.parse(await $.fs.read(path)) as Record<string, unknown>
  raw.managerDiffs = isOn
  const text = `${JSON.stringify(raw, null, 2)}\n`
  await $.fs.write(path, text)

  return parseConfig(text, home)
}

export async function saveRun($: EngineInterface, kind: RunKind, run: RunSetting): Promise<ConfigResult> {
  const home = await homeDir($)
  const path = expandHome(CONFIG_FILE, home)
  const raw = JSON.parse(await $.fs.read(path)) as { runs?: Record<string, RunSetting> }
  raw.runs = { ...raw.runs, [kind]: run }
  const text = `${JSON.stringify(raw, null, 2)}\n`
  await $.fs.write(path, text)

  return parseConfig(text, home)
}
