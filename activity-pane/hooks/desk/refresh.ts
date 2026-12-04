import type { EngineInterface } from 'claude-code'

import { currentAgents } from './agents'
import { loadConfig } from './config'
import { archStates, mainCheckout, mapUrl } from './architecture'
import { ghLogins, listMentionPrs, listMergedPrs, listOpenPrs } from './github'
import { getIssue, listIssues, whoEmail } from './linear'
import { updateManagers } from './manager'
import { buildProject } from './model'
import { readData, setData, setNeeds } from './state'
import { storedSubjects } from './subject'
import { loadTodos } from './todos'
import type { DeskProject, IssuesResult, RepoData } from './types'

export const REFRESH_MS = 2 * 60_000
export const LINEAR_REFRESH_MS = 5 * 60_000

async function loadRepos($: EngineInterface, project: DeskProject, logins: string[]): Promise<Record<string, RepoData>> {
  const repos: Record<string, RepoData> = {}
  const before = (await readData($)).repos
  for (const repo of project.repos) {
    const open = await listOpenPrs($, repo.slug, logins)
    const merged = await listMergedPrs($, repo.slug, logins)
    const kept = open === null ? before[repo.slug]?.open : undefined
    repos[repo.slug] = {
      open: open ?? kept ?? [],
      merged,
      mentions: await listMentionPrs($, repo.slug, logins),
      arch: await archStates($, repo, merged),
      main: await mainCheckout($, repo),
      error: open === null ? `gh could not read ${repo.slug} (often a short GitHub rate limit)${kept?.length ? ', showing the last list' : ''}` : null,
    }
  }

  return repos
}

let isRunning = false

export const isRefreshing = (): boolean => isRunning

export async function refreshDesk($: EngineInterface): Promise<void> {
  if (isRunning) return
  isRunning = true
  const before = await readData($)
  const isLinearDue = before.linearAt === null || Date.now() - before.linearAt >= LINEAR_REFRESH_MS
  await setData($, data => ({ ...data, isLoading: true }))
  try {
    const config = await loadConfig($)
    await setData($, data => ({ ...data, config }))
    let repos: Record<string, RepoData> = {}
    const issues: Record<string, IssuesResult> = isLinearDue ? {} : { ...before.issues }
    let logins: string[] = []
    let email: string | null = null
    if ('config' in config) {
      const { projects } = config.config
      logins = projects.some(one => one.repos.length > 0) ? [...new Set([...(await ghLogins($)), ...config.config.githubLogins])] : []
      email = !isLinearDue ? before.me.email : projects.some(one => one.linear.length > 0) ? await whoEmail($) : null
      const names = isLinearDue ? projects.flatMap(project => project.linear) : []
      const [loaded, listed] = await Promise.all([Promise.all(projects.map(project => loadRepos($, project, logins))), Promise.all(names.map(name => listIssues($, name)))])
      repos = Object.assign({}, ...loaded)
      names.forEach((name, i) => (issues[name] = listed[i]!))
    }
    const map = await mapUrl($)
    const subjects = await storedSubjects($)
    await setData($, data => ({ ...data, config, repos, issues, map, subjects, me: { logins, email }, at: Date.now(), linearAt: isLinearDue ? Date.now() : before.linearAt }))
    if ('config' in config) {
      if ((await readData($)).todos === null) await loadTodos($)
      const data = await readData($)
      const agents = await currentAgents($, data, false)
      const models = Object.fromEntries(config.config.projects.map(project => [project.name, buildProject(project, data, agents)]))
      await setNeeds($, Object.values(models).reduce((sum, model) => sum + model.needs, 0))
      await updateManagers($, config.config.projects, models, agents, data, config.config.runs)
    }
  } finally {
    isRunning = false
    await setData($, data => ({ ...data, isLoading: false }))
  }
}

export async function loadDetail($: EngineInterface, key: string): Promise<void> {
  if ((await readData($)).details[key]) return
  const detail = await getIssue($, key)
  await setData($, data => ({ ...data, details: { ...data.details, [key]: detail } }))
}
