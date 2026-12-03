import type { EngineInterface } from 'claude-code'

import { loadConfig } from './config'
import { ghLogin, listOpenPrs } from './github'
import { readData, setData } from './state'
import type { DeskProject, RepoData } from './types'

export const REFRESH_MS = 2 * 60_000

const EMPTY: RepoData = { open: [], merged: [], arch: null, main: null, error: null }

async function loadProject($: EngineInterface, project: DeskProject, login: string | null): Promise<Record<string, RepoData>> {
  const repos: Record<string, RepoData> = {}
  for (const repo of project.repos) {
    const open = await listOpenPrs($, repo.slug, login)
    repos[repo.slug] = { ...EMPTY, open: open ?? [], error: open === null ? `could not read ${repo.slug} with gh` : null }
  }

  return repos
}

export async function refreshDesk($: EngineInterface): Promise<void> {
  if ((await readData($)).isLoading) return
  await setData($, data => ({ ...data, isLoading: true }))
  try {
    const config = await loadConfig($)
    let repos: Record<string, RepoData> = {}
    const login = 'config' in config && config.config.projects.some(one => one.repos.length > 0) ? await ghLogin($) : null
    if ('config' in config) {
      for (const project of config.config.projects) {
        repos = { ...repos, ...(await loadProject($, project, login)) }
      }
    }
    await setData($, data => ({ ...data, config, repos, me: { ...data.me, login }, at: Date.now() }))
  } finally {
    await setData($, data => ({ ...data, isLoading: false }))
  }
}
