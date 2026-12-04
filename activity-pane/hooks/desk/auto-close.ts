import type { EngineInterface } from 'claude-code'

import { stopSession } from '../sessions'

import { withState } from './agents'
import { isReview, reviewName, reviewTarget } from './architecture'
import { linkPr } from './classify'
import type { DeskData, DeskIssue, DeskPr, LinkedAgent } from './types'

export const IDLE_MS = 3 * 24 * 60 * 60 * 1000
const tried = new Set<string>()

export type Closing = { agent: LinkedAgent; why: string }

export function toClose(agents: LinkedAgent[], open: DeskPr[], merged: DeskPr[], issues: DeskIssue[], now: number): Closing[] {
  return agents.flatMap(agent => {
    if (agent.state === 'working') return []
    const issue = agent.issue === null ? undefined : issues.find(one => one.key === agent.issue)
    const isReviewChat = isReview(agent.name)
    if (!isReviewChat && issue === undefined) return []
    const reviewed = isReviewChat ? merged.find(pr => reviewTarget(reviewName(pr)) === reviewTarget(agent.name)) : undefined
    const isIssueDone = issue !== undefined && merged.some(pr => linkPr(pr, issue)) && !open.some(pr => linkPr(pr, issue))
    if (reviewed) return [{ agent, why: `#${reviewed.number} merged` }]
    if (isIssueDone) return [{ agent, why: `${issue.key} PR merged` }]
    if (agent.needs === null && now - (agent.activeAt ?? agent.startedAt) > IDLE_MS) return [{ agent, why: 'idle for 3 days' }]

    return []
  })
}

export async function closeFinished($: EngineInterface, agents: LinkedAgent[], data: DeskData): Promise<void> {
  const repos = Object.values(data.repos)
  const issues = Object.values(data.issues).flatMap(result => result.issues ?? [])
  const candidates = await Promise.all(agents.filter(one => !tried.has(one.id)).map(one => withState($, one)))
  for (const { agent, why } of toClose(candidates, repos.flatMap(one => one.open), repos.flatMap(one => one.merged), issues, Date.now())) {
    tried.add(agent.id)
    await stopSession($, agent.id, `Closed ${agent.name}: ${why}`)
  }
}
