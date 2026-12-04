import type { EngineInterface, Register } from 'claude-code'

import type { Agent } from '../../types'

import { expandHome, homeDir, loadConfig } from './config'
import { CHATS_DIR, MANAGER_GAP_MS, isWorkChat, readChatReport } from './manager-pack'
import type { ChatReport } from './types'

export const CHAT_PROMPT = `For the project manager, not for the user: say where this chat stands. You have no tools; answer at once, without thinking it over.
Answer with JSON only: {"goal": what this chat is trying to finish, "done": what is finished, "now": what it does now, "waiting": what it waits on, or "" if nothing}. One short line each.`

const field = (raw: Record<string, unknown>, key: string): string => (typeof raw[key] === 'string' ? (raw[key] as string).slice(0, 200) : '')

export function parseReport(text: string): Omit<ChatReport, 'sessionId' | 'name' | 'at'> | null {
  try {
    const raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as Record<string, unknown>
    return typeof raw.goal === 'string' ? { goal: field(raw, 'goal'), done: field(raw, 'done'), now: field(raw, 'now'), waiting: field(raw, 'waiting') } : null
  } catch {
    return null
  }
}

async function selfAgent($: EngineInterface, sessionId: string): Promise<Agent | null> {
  try {
    const cached = JSON.parse(await $.fs.read(`${$.plugin.root}/../../cache/agents.json`)) as { agents: Agent[] }
    const found = cached.agents.find(one => one.sessionId === sessionId)
    if (found !== undefined) return found
  } catch {}
  try {
    const ran = await $.process.run(['/bin/zsh', '-lc', 'claude agents --json'], { timeoutMs: 30_000 })
    return ran.exitCode === 0 ? ((JSON.parse(ran.stdout) as Agent[]).find(one => one.sessionId === sessionId) ?? null) : null
  } catch {
    return null
  }
}

let isReporting = false

export async function reportChat($: EngineInterface): Promise<void> {
  if (isReporting) return
  isReporting = true
  try {
    const config = await loadConfig($)
    const cwd = await $.session.cwd()
    if (!('config' in config) || !config.config.projects.some(project => project.repos.some(repo => cwd.startsWith(repo.path)))) return
    const sessionId = await $.session.id()
    const agent = await selfAgent($, sessionId)
    if (agent === null || !isWorkChat(agent.name)) return
    const last = await readChatReport($, sessionId)
    if (last !== null && Date.now() - last.at < MANAGER_GAP_MS) return
    const reply = await $.model.fork({ prompt: CHAT_PROMPT })
    const report = reply.isAnswered ? parseReport(reply.text) : null
    if (report === null) return
    const out: ChatReport = { sessionId, name: agent.name, at: Date.now(), ...report }
    await $.fs.write(`${expandHome(CHATS_DIR, await homeDir($))}/${sessionId}.json`, `${JSON.stringify(out)}\n`)
  } finally {
    isReporting = false
  }
}

export function chatReport(on: Parameters<Register>[0]): void {
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.reason === 'answer' && e.agentId === undefined) void reportChat($).catch(() => undefined)
    return result
  })
}
