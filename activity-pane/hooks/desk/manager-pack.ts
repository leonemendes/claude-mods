import type { EngineInterface } from 'claude-code'

import { gh } from '../prs'

import { agentFindings } from './agents'
import { findReviewer, isReview } from './architecture'
import { expandHome, homeDir } from './config'
import type { ProjectModel } from './model'
import type { ChatReport, DeskData, DeskPr, DeskProject, LinkedAgent, ManagerPack, PackItem } from './types'

export const CHATS_DIR = '~/.claude/issue-desk-manager/chats'
export const MANAGER_GAP_MS = 10 * 60_000
const MAX_ISSUES = 40
const MAX_FILES = 30
const MAX_TODOS = 20
const MAX_FIELD = 120
export const MAX_DIFF = 20_000
const SECRET = /(api[_-]?key|secret|token|passw(or)?d|bearer|private[_-]?key|credential)\s*["']?\s*[:=]|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|xox[abprs]-|eyJ[A-Za-z0-9_-]{20,}\./i
const LISTS = ['issues', 'prs', 'reviews', 'chats'] as const

export type PrFile = { path: string; added: number; removed: number }
export type PackDelta = { changed: Partial<Record<(typeof LISTS)[number], PackItem[]>>; removed: string[]; todos?: string[] }

const short = (text: string | null): string => (text ?? '').slice(0, MAX_FIELD)

export const isWorkChat = (name: string): boolean => !isReview(name) && !name.startsWith('arch ·')

export const projectAgents = (project: DeskProject, model: ProjectModel, agents: LinkedAgent[]): LinkedAgent[] =>
  agents.filter(one => model.agents.includes(one) || project.repos.some(repo => (one.cwd ?? '').startsWith(repo.path)))

export async function readChatReport($: EngineInterface, sessionId: string): Promise<ChatReport | null> {
  try {
    return JSON.parse(await $.fs.read(`${expandHome(CHATS_DIR, await homeDir($))}/${sessionId}.json`)) as ChatReport
  } catch {
    return null
  }
}

const json = (text: string | null): any => {
  try {
    return JSON.parse(text ?? '')
  } catch {
    return null
  }
}

const fileCache = new Map<string, { head: string; files: PrFile[] }>()

export async function prFiles($: EngineInterface, pr: DeskPr): Promise<PrFile[] | null> {
  if (!pr.head) return null
  const key = `${pr.repo}#${pr.number}`
  const cached = fileCache.get(key)
  if (cached?.head === pr.head) return cached.files
  const raw = json(await gh($, ['pr', 'view', String(pr.number), '-R', pr.repo, '--json', 'files']))
  if (!Array.isArray(raw?.files)) return cached?.files ?? null
  const files = raw.files.slice(0, MAX_FILES).map((one: Record<string, unknown>) => ({ path: String(one.path ?? ''), added: Number(one.additions ?? 0), removed: Number(one.deletions ?? 0) }))
  fileCache.set(key, { head: pr.head, files })

  return files
}

export function cleanDiff(diff: string): string {
  const clean = diff
    .split('\n')
    .map(line => (SECRET.test(line) ? `${line.slice(0, 1)}[line removed]` : line))
    .join('\n')

  return clean.length > MAX_DIFF ? `${clean.slice(0, MAX_DIFF)}\n[diff cut at 20 KB]` : clean
}

const diffCache = new Map<string, { head: string; diff: string }>()

export async function prDiff($: EngineInterface, pr: DeskPr): Promise<string | null> {
  if (!pr.head) return null
  const key = `${pr.repo}#${pr.number}`
  const cached = diffCache.get(key)
  if (cached?.head === pr.head) return cached.diff
  const raw = await gh($, ['pr', 'diff', String(pr.number), '-R', pr.repo])
  if (raw === null) return cached?.diff ?? null
  const diff = cleanDiff(raw)
  diffCache.set(key, { head: pr.head, diff })

  return diff
}

const posted = new Set<string>()

export async function isPosted($: EngineInterface, agent: LinkedAgent, pr: DeskPr | undefined, logins: string[]): Promise<boolean> {
  if (posted.has(agent.id)) return true
  if (pr === undefined || logins.length === 0) return false
  const raw = json(await gh($, ['pr', 'view', String(pr.number), '-R', pr.repo, '--json', 'reviews']))
  const isFound = (Array.isArray(raw?.reviews) ? raw.reviews : []).some((one: any) => logins.includes(String(one?.author?.login ?? '')) && Date.parse(String(one?.submittedAt ?? '')) >= agent.startedAt)
  if (isFound) posted.add(agent.id)

  return isFound
}

export async function managerPack($: EngineInterface, project: DeskProject, model: ProjectModel, agents: LinkedAgent[], data: Pick<DeskData, 'me' | 'todos' | 'config'>): Promise<ManagerPack> {
  const isDiffs = data.config !== null && 'config' in data.config && data.config.config.managerDiffs
  const mine = projectAgents(project, model, agents)
  const issues = [...model.groups.needs, ...model.groups.progress, ...model.groups.todo].slice(0, MAX_ISSUES)
  const own = new Set(model.openPrs)

  return {
    project: project.name,
    issues: issues.map(({ issue, group }) => ({ ref: `issue:${issue.key}`, title: issue.title, status: issue.status, group, assignee: issue.assignee })),
    prs: await Promise.all(
      [...model.openPrs, ...model.mentions].map(async pr => {
        const files = own.has(pr) ? await prFiles($, pr) : null
        const diff = isDiffs && own.has(pr) && pr.mine ? await prDiff($, pr) : null

        return { ref: `pr:${pr.repo}#${pr.number}`, title: pr.title, author: pr.author, base: pr.baseRefName ?? '', mine: pr.mine, asksMe: pr.asksMe, draft: pr.isDraft, review: pr.review, checks: pr.checks, ...(files && { files }), ...(diff && { diff }) }
      }),
    ),
    reviews: await Promise.all(
      mine.filter(one => isReview(one.name)).map(async one => {
        const found = (await agentFindings($, one.sessionId)) ?? []
        const count = (severity: string) => found.filter(finding => finding.severity === severity).length
        const pr = model.openPrs.find(candidate => findReviewer([one], candidate) !== undefined)

        return { ref: `agent:${one.id}`, name: one.name, ...(pr && { pr: `pr:${pr.repo}#${pr.number}` }), state: one.state, last: short(one.detail), important: count('important'), nit: count('nit'), posted: await isPosted($, one, pr, data.me.logins) }
      }),
    ),
    chats: await Promise.all(
      mine.filter(one => isWorkChat(one.name)).map(async one => {
        const report = await readChatReport($, one.sessionId)

        return { ref: `agent:${one.id}`, name: one.name, state: one.state, last: short(one.detail), issue: one.issue, needs: short(one.needs), ...(report && { goal: short(report.goal), done: short(report.done), now: short(report.now), waiting: short(report.waiting) }) }
      }),
    ),
    todos: (data.todos ?? []).filter(one => one.project === project.name && !one.isDone).slice(0, MAX_TODOS).map(one => one.text),
  }
}

export const packSize = (pack: ManagerPack): number => LISTS.reduce((sum, list) => sum + pack[list].length, pack.todos.length)

export const packRefs = (pack: ManagerPack): Set<string> => new Set(LISTS.flatMap(list => pack[list].map(one => one.ref)))

export function packDelta(before: ManagerPack, after: ManagerPack): PackDelta {
  const changed: PackDelta['changed'] = {}
  for (const list of LISTS) {
    const old = new Map(before[list].map(one => [one.ref, JSON.stringify(one)]))
    const items = after[list].filter(one => old.get(one.ref) !== JSON.stringify(one))
    if (items.length > 0) changed[list] = items
  }
  const now = packRefs(after)

  return {
    changed,
    removed: [...packRefs(before)].filter(ref => !now.has(ref)),
    ...(JSON.stringify(before.todos) !== JSON.stringify(after.todos) && { todos: after.todos }),
  }
}
