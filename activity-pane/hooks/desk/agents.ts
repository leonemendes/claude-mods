import type { EngineInterface } from 'claude-code'

import type { Agent } from '../../types'

import { readAgents } from '../sessions'

import { mentions } from './classify'
import type { ChatLine, DeskData, DeskIssue, DeskRepo, LinkedAgent, ReviewFinding } from './types'
import { deskName } from './ui'

const AGENT_ID = /^[0-9a-f]{8}$/
const RUN_TIMEOUT_MS = 60_000
const LOG_LINES = 24
const PEEK_STEPS = 6
const PEEK_TEXT = 12
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const CHAT_ROWS = 800
const CHAT_BYTES = 3_000_000
const CHAT_KEEP = 16
const CHAT_TIMEOUT_MS = 10_000
export const DESK_NOTE = '[The user typed this in the Issue Desk chat, which shows your transcript. It is the user, not another session: answer in your own reply and send nothing back to the relaying session.]\n\n'
const PEER = /<cross-session-message[^>]*>\n?([\s\S]*?)\n?<\/cross-session-message>/
const REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g
const TAG = /<[^>]+>/g

export function linkAgents(agents: Agent[], issueKeys: string[]): LinkedAgent[] {
  return agents.map(agent => {
    const places = [agent.name, ...(agent.cwd ?? '').split('/')]
    const issue = issueKeys.find(key => places.some(place => mentions(place, key))) ?? null

    return { ...agent, issue, needs: null, detail: null, tokens: null }
  })
}

export async function withState($: EngineInterface, agent: LinkedAgent): Promise<LinkedAgent> {
  if (!AGENT_ID.test(agent.id)) return agent
  try {
    const state = JSON.parse(await $.fs.read(`${$.plugin.root}/../../jobs/${agent.id}/state.json`)) as Record<string, any>
    const needs = state.needs ?? state.needsAsk?.text

    return {
      ...agent,
      needs: typeof needs === 'string' && needs !== '' ? needs : null,
      detail: typeof state.detail === 'string' ? state.detail : null,
      tokens: typeof state.tokens === 'number' ? state.tokens : null,
    }
  } catch {
    return agent
  }
}

export function actPrompt(issue: DeskIssue, repo: DeskRepo): string {
  return `Work on Linear issue ${issue.key}. Read it with the Linear connector first. Repo: ${repo.path}. Make a worktree named ${issue.key.toLowerCase()}${issue.branch === '' ? '' : ` on branch ${issue.branch}`}. Stop at a draft PR.`
}

export function actArgv(launch: string[], issue: DeskIssue, repo: DeskRepo, prompt: string = actPrompt(issue, repo)): string[] {
  return ['claude', '--bg', '-n', deskName(`code · ${issue.key}`), ...launch, prompt]
}

export async function pathExists($: EngineInterface, path: string): Promise<boolean> {
  return $.fs.stat(path).then(
    () => true,
    () => false,
  )
}

export async function act($: EngineInterface, argv: string[], repo: DeskRepo, cwd: string): Promise<string> {
  if (!(await pathExists($, repo.path))) throw new Error('path not found')
  const ran = await $.process.run(argv, { cwd, timeoutMs: RUN_TIMEOUT_MS })
  if (ran.exitCode !== 0) throw new Error((ran.stderr || ran.stdout || `exit ${ran.exitCode}`).trim().split('\n')[0])

  return ran.stdout.trim().split('\n')[0] ?? ''
}

export async function currentAgents($: EngineInterface, data: DeskData, isDetailed: boolean): Promise<LinkedAgent[]> {
  const me = await $.session.id().catch(() => '')
  const keys = Object.values(data.issues).flatMap(result => (result.issues ?? []).map(one => one.key))
  const linked = linkAgents((await readAgents($)).filter(one => one.sessionId !== me), keys)

  return isDetailed ? Promise.all(linked.map(one => withState($, one))) : linked
}

type Step = { at?: string; state?: string; detail?: string; text?: string }

const clock = (at: string | undefined): string => (at === undefined ? '' : new Date(at).toTimeString().slice(0, 5))

export function peek(timeline: string): string {
  const steps = timeline
    .split('\n')
    .filter(Boolean)
    .flatMap(line => {
      try {
        return [JSON.parse(line) as Step]
      } catch {
        return []
      }
    })
  if (steps.length === 0) return ''
  const lines = steps.slice(-PEEK_STEPS).map(one => `${clock(one.at)} ${one.state ?? ''} · ${one.detail ?? ''}`.trim())
  const said = [...steps].reverse().find(one => (one.text ?? '').trim() !== '')?.text ?? ''
  const tail = said.trim().split('\n').slice(-PEEK_TEXT)

  return [...lines, ...(tail.length > 0 && tail[0] !== '' ? ['', ...tail] : [])].slice(-LOG_LINES).join('\n')
}

export async function agentLogs($: EngineInterface, id: string): Promise<string> {
  if (!AGENT_ID.test(id)) return ''

  return $.fs.read(`${$.plugin.root}/../../jobs/${id}/timeline.jsonl`).then(peek, () => '')
}

type Row = { type?: string; isMeta?: boolean; isSidechain?: boolean; message?: { content?: unknown } }

function rowText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''

  return content.flatMap(block => (block?.type === 'text' && typeof block.text === 'string' ? [block.text] : [])).join('\n')
}

function chatLine(row: Row): ChatLine[] {
  if (row.isSidechain || (row.type !== 'user' && row.type !== 'assistant')) return []
  const raw = rowText(row.message?.content).replace(REMINDER, '')
  const peer = PEER.exec(raw)?.[1]
  if (row.isMeta && peer === undefined) return []
  const isTagged = peer === undefined && row.type === 'user' && raw.trimStart().startsWith('<')
  if (isTagged && !raw.includes('<command-name>')) return []
  const text = (peer ?? (isTagged ? raw.replace(TAG, ' ').replace(/\s+/g, ' ') : raw)).replace(DESK_NOTE.trim(), '').trim()
  if (text === '') return []

  return [{ role: row.type === 'user' ? 'you' : 'agent', text }]
}

const cells = (row: string): string[] => row.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim())

// shortcut: Markdown lays tables out wider than a desk card, so rows become bullets; drop this once Markdown fits its box.
export function tablesAsLists(text: string): string {
  return text
    .split('\n')
    .filter(line => !/^\s*\|?\s*:?-{3,}/.test(line))
    .map((line, i, all) => {
      if (!line.trimStart().startsWith('|')) return line
      const [first = '', ...rest] = cells(line)
      const isHeader = !all[i - 1]?.trimStart().startsWith('|')
      return isHeader ? `**${[first, ...rest].join(' · ')}**` : `- **${first}** · ${rest.join(' · ')}`
    })
    .join('\n')
}

function wrapRows(line: string, width: number): number {
  let rows = 1
  let col = 0
  for (const word of line.split(/\s+/).filter(Boolean)) {
    const len = [...word].length
    col = col === 0 ? len : col + 1 + len <= width ? col + 1 + len : ((rows += 1), len)
    while (col > width) {
      rows += 1
      col -= width
    }
  }
  return rows
}

export function markdownRows(text: string, width: number): number {
  let isFence = false
  let rows = 0
  for (const raw of text.split('\n')) {
    if (/^\s*```/.test(raw)) {
      isFence = !isFence
      continue
    }
    const line = isFence ? raw : raw.replace(/^#{1,6}\s+/, '').replace(/\*\*|`/g, '')
    const indent = /^\s*([-*]|\d+\.)\s/.test(line) ? 2 : 0
    rows += wrapRows(line, Math.max(10, width - indent))
  }
  return rows
}

export function chatLines(jsonl: string): ChatLine[] {
  return jsonl
    .split('\n')
    .flatMap(line => {
      try {
        return chatLine(JSON.parse(line) as Row)
      } catch {
        return []
      }
    })
    .slice(-CHAT_KEEP)
}

async function transcriptTail($: EngineInterface, sessionId: string): Promise<string> {
  if (!SESSION_ID.test(sessionId)) return ''
  const ran = await $.process.run(['/bin/zsh', '-c', `tail -n ${CHAT_ROWS} "$HOME"/.claude/projects/*/"$1".jsonl | grep -v -e '"tool_use_id"' -e '"type":"tool_use"' -e '"type":"thinking"' | grep -E '"type":"(user|assistant)"' | tail -c ${CHAT_BYTES}`, 'zsh', sessionId], { timeoutMs: CHAT_TIMEOUT_MS })

  return ran.exitCode === 0 ? ran.stdout : ''
}

export async function agentChat($: EngineInterface, sessionId: string): Promise<ChatLine[]> {
  return chatLines(await transcriptTail($, sessionId))
}

type ToolUse = { type?: string; name?: string; input?: { findings?: { severity?: unknown; short_summary?: unknown; summary?: unknown }[] } }

export function reviewFindings(jsonl: string): ReviewFinding[] | null {
  const rows = jsonl.split('\n').flatMap(line => {
    try {
      return [JSON.parse(line) as Row]
    } catch {
      return []
    }
  })
  const call = rows
    .filter(row => row.type === 'assistant' && !row.isSidechain && Array.isArray(row.message?.content))
    .flatMap(row => row.message!.content as ToolUse[])
    .filter(block => block?.type === 'tool_use' && block.name === 'ReportFindings')
    .at(-1)
  if (call === undefined) return null

  return (call.input?.findings ?? []).map(one => ({ severity: String(one.severity ?? 'important'), text: String(one.short_summary ?? one.summary ?? '') }))
}

export async function agentFindings($: EngineInterface, sessionId: string): Promise<ReviewFinding[] | null> {
  return reviewFindings(await transcriptTail($, sessionId))
}
