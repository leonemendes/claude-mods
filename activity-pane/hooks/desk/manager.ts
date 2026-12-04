import type { EngineInterface, ModelEffort } from 'claude-code'

import { currentAgents } from './agents'
import { FALLBACK, expandHome, homeDir } from './config'
import { readKnowledge } from './knowledge'
import { MANAGER_GAP_MS, managerPack, packDelta, packRefs, packSize } from './manager-pack'
import { buildProject } from './model'
import type { ProjectModel } from './model'
import { readData, setData } from './state'
import type { DeskData, DeskProject, LinkedAgent, ManagerEntry, ManagerItem, ManagerPack, ManagerSummary, RunSetting } from './types'

export const MANAGER_FILE = '~/.claude/issue-desk-manager.json'
export const FULL_MS = 24 * 60 * 60_000
const MAX_ITEMS = 6

export function packHash(text: string): string {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)

  return (hash >>> 0).toString(16)
}

const ITEMS = { type: 'array', items: { type: 'object', additionalProperties: false, required: ['ref', 'title', 'why'], properties: { ref: { type: 'string' }, title: { type: 'string' }, why: { type: 'string' } } } }
export const SUMMARY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['objective', 'waiting', 'moving', 'blocked', 'next', 'learned'],
  properties: { objective: { type: 'string' }, waiting: ITEMS, moving: ITEMS, blocked: ITEMS, next: { type: 'array', items: { type: 'string' } }, learned: { type: 'array', items: { type: 'string' } } },
}

export const MANAGER_PROMPT = `You are the manager of one software project. Below is its state as JSON: Linear issues, open PRs (with changed files, and a diff when the user allowed it), local review results (posted:false means the review was not sent to GitHub), and the work chats of its agents with their own summaries.
Answer with JSON only: {"objective": one line on what the project is shipping now, "waiting": items that wait on the user (a question, an unposted review, a PR that asks for their review), "moving": items in progress, "blocked": items that cannot move, "next": up to 3 short actions for the user}.
Each item is {"ref": a ref copied from the input, "title": short, "why": one short line}. At most ${MAX_ITEMS} items per list. Use only refs from the input; never invent work.
"knowledge" is the user's own notes on this project: focus, decisions, things not to do, comments on items by ref, and a glossary. Follow it over your own reading of titles; never put work the user ruled out in the objective or in next.
Also return "learned": up to 3 short facts from the input worth keeping in that knowledge (a decision, a chosen tool, a rule) that it does not already hold, or [].`

export const DELTA_PROMPT = `${MANAGER_PROMPT}
This time the input is {"previous": your last summary, "changed": only the items that changed since, "removed": refs that are gone, "todos": the open todos if they changed, "knowledge": the user's notes if they changed}. Return the whole updated summary: keep what still holds, update what changed, drop removed refs.`

export function managerRequest(pack: ManagerPack, entry: ManagerEntry | undefined, now: number, isForced: boolean): { system: string; prompt: string; isFull: boolean } {
  const isFull = isForced || !entry?.summary || !entry.pack || entry.fullAt === undefined || now - entry.fullAt >= FULL_MS
  if (isFull) return { system: MANAGER_PROMPT, prompt: JSON.stringify(pack), isFull }

  return { system: DELTA_PROMPT, prompt: JSON.stringify({ previous: entry!.summary, ...packDelta(entry!.pack!, pack) }), isFull }
}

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
    learned: (Array.isArray(raw.learned) ? raw.learned : []).filter((one): one is string => typeof one === 'string' && one.trim() !== '').slice(0, 3),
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

export async function runManager($: EngineInterface, project: DeskProject, pack: ManagerPack, run: RunSetting | undefined, hash: string, isForced: boolean) {
  if (running.has(project.name)) return
  running.add(project.name)
  await setData($, data => ({ ...data }))
  try {
    const before = (await readManager($))[project.name]
    const request = managerRequest(pack, before, Date.now(), isForced)
    const reply = await $.model
      .complete({
        model: run?.model ?? FALLBACK.manager!.model!,
        effort: (run?.effort ?? FALLBACK.manager!.effort) as ModelEffort,
        system: request.system,
        prompt: request.prompt,
        schema: SUMMARY_SCHEMA,
        maxTokens: 2000,
        timeoutMs: 120_000,
      })
      .catch((error: unknown) => ({ isAnswered: false as const, reason: error instanceof Error ? error.message : String(error) }))
    const summary = reply.isAnswered ? parseSummary(reply.text, packRefs(pack)) : null
    const now = Date.now()
    await saveEntry($, project.name, summary ? { hash, at: now, summary, error: null, pack, fullAt: request.isFull ? now : before?.fullAt } : { ...before, hash: before?.hash ?? '', at: now, summary: before?.summary ?? null, error: reply.isAnswered ? 'the reply was not a summary' : `no reply: ${reply.reason}` })
  } finally {
    running.delete(project.name)
  }
}

export async function updateManagers($: EngineInterface, projects: DeskProject[], models: Record<string, ProjectModel>, agents: LinkedAgent[], data: DeskData, runs: Partial<Record<string, RunSetting>>) {
  const stored = await readManager($)
  const knowledge = Object.fromEntries(await Promise.all(projects.map(async project => [project.name, await readKnowledge($, project.name)] as const)))
  await setData($, data => ({ ...data, manager: stored, knowledge }))
  for (const project of projects) {
    const pack = await managerPack($, project, models[project.name]!, agents, data)
    if (packSize(pack) === 0) continue
    const hash = packHash(JSON.stringify(pack))
    if (isDue(stored[project.name], hash, Date.now())) void runManager($, project, pack, runs.manager, hash, false)
  }
}

export async function dropLearned($: EngineInterface, name: string, fact: string) {
  const entry = (await readManager($))[name]
  if (!entry?.summary) return
  await saveEntry($, name, { ...entry, summary: { ...entry.summary, learned: (entry.summary.learned ?? []).filter(one => one !== fact) } })
}

export const isManaging = (name: string): boolean => running.has(name)

export async function runManagerNow($: EngineInterface, name: string) {
  const data = await readData($)
  if (data.config === null || !('config' in data.config)) return
  const project = data.config.config.projects.find(one => one.name === name)
  if (project === undefined) return
  const agents = await currentAgents($, data, false)
  const pack = await managerPack($, project, buildProject(project, data, agents), agents, data)
  await runManager($, project, pack, data.config.config.runs.manager, packHash(JSON.stringify(pack)), true)
}
