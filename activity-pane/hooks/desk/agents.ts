import type { EngineInterface } from 'claude-code'

import type { Agent } from '../../types'

import { readAgents } from '../sessions'

import { mentions } from './classify'
import type { DeskData, DeskIssue, DeskRepo, LinkedAgent } from './types'

const AGENT_ID = /^[0-9a-f]{8}$/
const RUN_TIMEOUT_MS = 60_000
const LOG_LINES = 24
const PEEK_STEPS = 6
const PEEK_TEXT = 12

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
  return ['claude', '--bg', '-n', `code · ${issue.key}`, ...launch, prompt]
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
