import type { DeskIssue, DeskPr, Group, LinkedAgent } from './types'

export function linkPr(pr: DeskPr, issue: DeskIssue): boolean {
  const head = pr.headRefName.toLowerCase()

  return (issue.branch !== '' && pr.headRefName === issue.branch) || head.includes(issue.key.toLowerCase())
}

export function classify(issue: DeskIssue, agents: LinkedAgent[], prs: DeskPr[]): Group {
  const mine = agents.filter(one => one.issue === issue.key)
  const linked = prs.filter(one => linkPr(one, issue))
  if (mine.some(one => one.state === 'blocked') || linked.some(one => one.mine && (one.review === 'changes' || one.checks === 'fail'))) return 'needs'
  if (mine.some(one => one.state === 'working') || linked.length > 0 || issue.statusType === 'started') return 'progress'

  return issue.statusType === 'backlog' || issue.statusType === 'triage' ? 'backlog' : 'todo'
}
