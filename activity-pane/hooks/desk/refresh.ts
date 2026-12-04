import type { EngineInterface } from 'claude-code'

import { currentAgents } from './agents'
import { loadConfig } from './config'
import { archStates, mainCheckout, mapUrl } from './architecture'
import { ghLogins, listMentionPrs, listMergedPrs, listOpenPrs } from './github'
import { getIssue, listIssues, whoEmail } from './linear'
import { buildProject } from './model'
import { readData, setData, setNeeds } from './state'
import { storedSubjects } from './subject'
import type { DeskProject, IssuesResult, RepoData } from './types'

export const REFRESH_MS = 2 * 60_000

async function loadRepos($: EngineInterface, project: DeskProject, logins: string[]): Promise<Record<string, RepoData>> {
  const repos: Record<string, RepoData> = {}
  for (const repo of project.repos) {
    const open = await listOpenPrs($, repo.slug, logins)
    const merged = await listMergedPrs($, repo.slug, logins)
    repos[repo.slug] = {
      open: open ?? [],
      merged,
      mentions: await listMentionPrs($, repo.slug, logins),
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
    await setData($, data => ({ ...data, config }))
    let repos: Record<string, RepoData> = {}
    const issues: Record<string, IssuesResult> = {}
    let logins: string[] = []
    let email: string | null = null
    if ('config' in config) {
      const { projects } = config.config
      logins = projects.some(one => one.repos.length > 0) ? await ghLogins($) : []
      email = projects.some(one => one.linear.length > 0) ? await whoEmail($) : null
      for (const project of projects) {
        repos = { ...repos, ...(await loadRepos($, project, logins)) }
        for (const name of project.linear) {
          issues[name] = await listIssues($, name)
        }
      }
    }
    const map = await mapUrl($)
    const subjects = await storedSubjects($)
    await setData($, data => ({ ...data, config, repos, issues, map, subjects, me: { logins, email }, at: Date.now() }))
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
