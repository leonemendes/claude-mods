import type { EngineInterface } from 'claude-code'

import type { ConfigResult, DeskProject, DeskRepo } from './types'

export const CONFIG_FILE = '~/.claude/issue-desk.json'
const WIDE_COLUMNS = 80

export const layoutFor = (bodyColumns: number): 'columns' | 'drill' => (bodyColumns >= WIDE_COLUMNS ? 'columns' : 'drill')

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : [])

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

  return { config: { projects: parsed, launch: strings((raw as { launch?: unknown }).launch).map(arg => expandHome(arg, home)) } }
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
