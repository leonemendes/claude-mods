import type { EngineInterface } from 'claude-code'

import { currentAgents } from './agents'
import { closeFinished } from './auto-close'
import { loadConfig } from './config'
import { archStates, mainCheckout, mapUrl } from './architecture'
import { ghLogins, listMentionPrs, listMergedPrs, listOpenPrs } from './github'
import { sharedRepo } from './gh-cache'
import { getIssue, listIssues, whoEmail } from './linear'
import { updateManagers } from './manager'
import { buildProject } from './model'
import { readData, setData, setNeeds } from './state'
import { storedSubjects } from './subject'
import { loadTodos } from './todos'
import type { DeskProject, IssuesResult, RepoData } from './types'

export const REFRESH_MS = 2 * 60_000
export const LINEAR_REFRESH_MS = 5 * 60_000

const clock = (at: number): string => new Date(at).toTimeString().slice(0, 5)

function repoError(slug: string, isRead: boolean, isKept: boolean, until: number | null): string | null {
  if (until !== null) return `GitHub rate limit: next read of ${slug} at ${clock(until)}${isKept ? ', showing the last list' : ''}`
  if (isRead) return null

  return `gh could not read ${slug}${isKept ? ', showing the last list' : ''}`
}

async function loadRepos($: EngineInterface, project: DeskProject, logins: string[], isCacheOnly: boolean): Promise<Record<string, RepoData>> {
  const repos: Record<string, RepoData> = {}
  const before = (await readData($)).repos
  for (const repo of project.repos) {
    const fetch = async () => ({ at: Date.now(), open: await listOpenPrs($, repo.slug, logins), merged: await listMergedPrs($, repo.slug, logins), mentions: await listMentionPrs($, repo.slug, logins) })
    const shared = await sharedRepo($, repo.slug, fetch, isCacheOnly)
    const open = shared.data?.open ?? null
    const kept = open ?? before[repo.slug]?.open ?? null
    const merged = shared.data?.merged ?? before[repo.slug]?.merged ?? []
    repos[repo.slug] = {
      open: kept ?? [],
      merged,
      mentions: shared.data?.mentions ?? before[repo.slug]?.mentions ?? [],
      arch: await archStates($, repo, merged),
      main: await mainCheckout($, repo),
      error: repoError(repo.slug, open !== null, (kept?.length ?? 0) > 0, shared.backoffUntil),
    }
  }

  return repos
}

async function loadAllRepos($: EngineInterface, projects: DeskProject[], logins: string[], isCacheOnly: boolean): Promise<Record<string, RepoData>[]> {
  const loaded: Record<string, RepoData>[] = []
  for (const project of projects) loaded.push(await loadRepos($, project, logins, isCacheOnly))

  return loaded
}

let isRunning = false
let isFullQueued = false

export const isRefreshing = (): boolean => isRunning

export async function refreshDesk($: EngineInterface, isCacheOnly = false): Promise<void> {
  if (isRunning) {
    isFullQueued ||= !isCacheOnly
    return
  }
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
      const [loaded, listed] = await Promise.all([loadAllRepos($, projects, logins, isCacheOnly), Promise.all(names.map(name => listIssues($, name)))])
      repos = Object.assign({}, ...loaded)
      names.forEach((name, i) => (issues[name] = listed[i]!))
    }
    const map = await mapUrl($)
    const subjects = await storedSubjects($)
    await setData($, data => ({ ...data, config, repos, issues, map, subjects, me: { logins, email }, at: isCacheOnly ? before.at : Date.now(), linearAt: isLinearDue ? Date.now() : before.linearAt }))
    if ('config' in config) {
      if ((await readData($)).todos === null) await loadTodos($)
      const data = await readData($)
      const agents = await currentAgents($, data, false)
      const models = Object.fromEntries(config.config.projects.map(project => [project.name, buildProject(project, data, agents)]))
      await setNeeds($, Object.values(models).reduce((sum, model) => sum + model.needs, 0))
      await updateManagers($, config.config.projects, models, agents, data, config.config.runs)
      if (!isCacheOnly) await closeFinished($, agents, data)
    }
  } finally {
    isRunning = false
    await setData($, data => ({ ...data, isLoading: false }))
    if (isFullQueued) {
      isFullQueued = false
      await refreshDesk($)
    }
  }
}

export async function loadDetail($: EngineInterface, key: string): Promise<void> {
  if ((await readData($)).details[key]) return
  const detail = await getIssue($, key)
  await setData($, data => ({ ...data, details: { ...data.details, [key]: detail } }))
}
