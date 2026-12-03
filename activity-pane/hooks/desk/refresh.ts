import type { EngineInterface } from 'claude-code'

import { currentAgents } from './agents'
import { loadConfig } from './config'
import { archStates, mainCheckout, mapUrl } from './architecture'
import { ghLogin, listMergedPrs, listOpenPrs } from './github'
import { getIssue, listIssues, whoEmail } from './linear'
import { buildProject } from './model'
import { readData, setData, setNeeds } from './state'
import { storedSubjects } from './subject'
import type { DeskProject, IssuesResult, RepoData } from './types'

export const REFRESH_MS = 2 * 60_000

async function loadRepos($: EngineInterface, project: DeskProject, login: string | null): Promise<Record<string, RepoData>> {
  const repos: Record<string, RepoData> = {}
  for (const repo of project.repos) {
    const open = await listOpenPrs($, repo.slug, login)
    const merged = await listMergedPrs($, repo.slug, login)
    repos[repo.slug] = {
      open: open ?? [],
      merged,
      arch: await archStates($, repo, merged),
      main: await mainCheckout($, repo),
      error: open === null ? `could not read ${repo.slug} with gh` : null,
    }
  }

  return repos
}

export async function refreshDesk($: EngineInterface): Promise<void> {
  if ((await readData($)).isLoading) return
  await setData($, data => ({ ...data, isLoading: true }))
  try {
    const config = await loadConfig($)
    let repos: Record<string, RepoData> = {}
    const issues: Record<string, IssuesResult> = {}
    let login: string | null = null
    let email: string | null = null
    if ('config' in config) {
      const { projects } = config.config
      login = projects.some(one => one.repos.length > 0) ? await ghLogin($) : null
      email = projects.some(one => one.linear.length > 0) ? await whoEmail($) : null
      for (const project of projects) {
        repos = { ...repos, ...(await loadRepos($, project, login)) }
        for (const name of project.linear) {
          issues[name] = await listIssues($, name)
        }
      }
    }
    const map = await mapUrl($)
    const subjects = await storedSubjects($)
    await setData($, data => ({ ...data, config, repos, issues, map, subjects, me: { login, email }, at: Date.now() }))
    if ('config' in config) {
      const data = await readData($)
      const agents = await currentAgents($, data, false)
      await setNeeds($, config.config.projects.reduce((sum, project) => sum + buildProject(project, data, agents).needs, 0))
    }
  } finally {
    await setData($, data => ({ ...data, isLoading: false }))
  }
}

export async function loadDetail($: EngineInterface, key: string): Promise<void> {
  if ((await readData($)).details[key]) return
  const detail = await getIssue($, key)
  await setData($, data => ({ ...data, details: { ...data.details, [key]: detail } }))
}
