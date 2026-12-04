import type { EngineInterface, ModelEffort } from 'claude-code'

import { agentFindings, currentAgents } from './agents'
import { isReview } from './architecture'
import { FALLBACK, expandHome, homeDir } from './config'
import { buildProject } from './model'
import type { ProjectModel } from './model'
import { readData, setData } from './state'
import type { ChatReport, DeskProject, LinkedAgent, ManagerEntry, ManagerItem, ManagerSummary, RunSetting } from './types'

export const MANAGER_FILE = '~/.claude/issue-desk-manager.json'
export const CHATS_DIR = '~/.claude/issue-desk-manager/chats'
export const MANAGER_GAP_MS = 10 * 60_000
const MAX_ISSUES = 40
const MAX_ITEMS = 6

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

export async function managerPack($: EngineInterface, project: DeskProject, model: ProjectModel, agents: LinkedAgent[]) {
  const mine = projectAgents(project, model, agents)
  const issues = [...model.groups.needs, ...model.groups.progress, ...model.groups.todo].slice(0, MAX_ISSUES)

  return {
    project: project.name,
    issues: issues.map(({ issue, group }) => ({ ref: `issue:${issue.key}`, title: issue.title, status: issue.status, group, assignee: issue.assignee })),
    prs: [...model.openPrs, ...model.mentions].map(pr => ({ ref: `pr:${pr.repo}#${pr.number}`, title: pr.title, author: pr.author, mine: pr.mine, asksMe: pr.asksMe, draft: pr.isDraft, review: pr.review, checks: pr.checks })),
    reviews: await Promise.all(
      mine.filter(one => isReview(one.name)).map(async one => {
        const found = (await agentFindings($, one.sessionId)) ?? []
        const count = (severity: string) => found.filter(finding => finding.severity === severity).length

        return { ref: `agent:${one.id}`, name: one.name, state: one.state, important: count('important'), nit: count('nit'), posted: false }
      }),
    ),
    chats: await Promise.all(
      mine.filter(one => isWorkChat(one.name)).map(async one => {
        const report = await readChatReport($, one.sessionId)

        return { ref: `agent:${one.id}`, name: one.name, state: one.state, issue: one.issue, needs: one.needs, ...(report && { goal: report.goal, done: report.done, now: report.now, waiting: report.waiting }) }
      }),
    ),
  }
}

export function packHash(text: string): string {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)

  return (hash >>> 0).toString(16)
}

const ITEMS = { type: 'array', items: { type: 'object', additionalProperties: false, required: ['ref', 'title', 'why'], properties: { ref: { type: 'string' }, title: { type: 'string' }, why: { type: 'string' } } } }
export const SUMMARY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['objective', 'waiting', 'moving', 'blocked', 'next'],
  properties: { objective: { type: 'string' }, waiting: ITEMS, moving: ITEMS, blocked: ITEMS, next: { type: 'array', items: { type: 'string' } } },
}

export const MANAGER_PROMPT = `You are the manager of one software project. Below is its state as JSON: Linear issues, open PRs, local review results (posted:false means the review was not sent to GitHub), and the work chats of its agents with their own summaries.
Answer with JSON only: {"objective": one line on what the project is shipping now, "waiting": items that wait on the user (a question, an unposted review, a PR that asks for their review), "moving": items in progress, "blocked": items that cannot move, "next": up to 3 short actions for the user}.
Each item is {"ref": a ref copied from the input, "title": short, "why": one short line}. At most ${MAX_ITEMS} items per list. Use only refs from the input; never invent work.`

const items = (raw: unknown, refs: Set<string>): ManagerItem[] =>
  (Array.isArray(raw) ? raw : [])
    .filter((one): one is ManagerItem => typeof one?.ref === 'string' && typeof one.title === 'string' && typeof one.why === 'string' && refs.delete(one.ref))
    .slice(0, MAX_ITEMS)

export function parseSummary(text: string, known: Set<string>): ManagerSummary | null {
  const refs = new Set(known)
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  } catch {
    return null
  }
  if (typeof raw?.objective !== 'string') return null

  return {
    objective: raw.objective,
    waiting: items(raw.waiting, refs),
    moving: items(raw.moving, refs),
    blocked: items(raw.blocked, refs),
    next: (Array.isArray(raw.next) ? raw.next : []).filter((one): one is string => typeof one === 'string').slice(0, 3),
  }
}

export async function readManager($: EngineInterface): Promise<Record<string, ManagerEntry>> {
  try {
    return JSON.parse(await $.fs.read(expandHome(MANAGER_FILE, await homeDir($))))
  } catch {
    return {}
  }
}

async function saveEntry($: EngineInterface, name: string, entry: ManagerEntry) {
  const all = { ...(await readManager($)), [name]: entry }
  await $.fs.write(expandHome(MANAGER_FILE, await homeDir($)), `${JSON.stringify(all, null, 2)}\n`)
  await setData($, data => ({ ...data, manager: all }))
}

export const isDue = (entry: ManagerEntry | undefined, hash: string, now: number): boolean => entry === undefined || (entry.hash !== hash && now - entry.at >= MANAGER_GAP_MS)

const running = new Set<string>()

export async function runManager($: EngineInterface, project: DeskProject, pack: Awaited<ReturnType<typeof managerPack>>, run: RunSetting | undefined, hash: string) {
  if (running.has(project.name)) return
  running.add(project.name)
  await setData($, data => ({ ...data }))
  try {
    const refs = new Set([...pack.issues, ...pack.prs, ...pack.reviews, ...pack.chats].map(one => one.ref))
    const reply = await $.model
      .complete({
        model: run?.model ?? FALLBACK.manager!.model!,
        effort: (run?.effort ?? FALLBACK.manager!.effort) as ModelEffort,
        system: MANAGER_PROMPT,
        prompt: JSON.stringify(pack),
        schema: SUMMARY_SCHEMA,
        maxTokens: 2000,
        timeoutMs: 120_000,
      })
      .catch((error: unknown) => ({ isAnswered: false as const, reason: error instanceof Error ? error.message : String(error) }))
    const summary = reply.isAnswered ? parseSummary(reply.text, refs) : null
    const before = (await readManager($))[project.name]
    await saveEntry($, project.name, summary ? { hash, at: Date.now(), summary, error: null } : { hash: before?.hash ?? '', at: Date.now(), summary: before?.summary ?? null, error: reply.isAnswered ? 'the reply was not a summary' : `no reply: ${reply.reason}` })
  } finally {
    running.delete(project.name)
  }
}

export async function updateManagers($: EngineInterface, projects: DeskProject[], models: Record<string, ProjectModel>, agents: LinkedAgent[], runs: Partial<Record<string, RunSetting>>, isForced = false) {
  const stored = await readManager($)
  await setData($, data => ({ ...data, manager: stored }))
  for (const project of projects) {
    const pack = await managerPack($, project, models[project.name]!, agents)
    if (pack.issues.length + pack.prs.length + pack.reviews.length + pack.chats.length === 0) continue
    const hash = packHash(JSON.stringify(pack))
    if (isForced || isDue(stored[project.name], hash, Date.now())) void runManager($, project, pack, runs.manager, hash)
  }
}

export const isManaging = (name: string): boolean => running.has(name)

export async function runManagerNow($: EngineInterface, name: string) {
  const data = await readData($)
  if (data.config === null || !('config' in data.config)) return
  const project = data.config.config.projects.find(one => one.name === name)
  if (project === undefined) return
  const agents = await currentAgents($, data, false)
  const pack = await managerPack($, project, buildProject(project, data, agents), agents)
  await runManager($, project, pack, data.config.config.runs.manager, packHash(JSON.stringify(pack)))
}
