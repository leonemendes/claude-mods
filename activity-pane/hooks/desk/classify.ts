import type { DeskIssue, DeskPr, Group, LinkedAgent } from './types'

const KEY_CHARS = /^[A-Za-z0-9-]+$/

export function mentions(text: string, key: string): boolean {
  return KEY_CHARS.test(key) && new RegExp(`(^|[^a-z0-9])${key}(?![0-9])`, 'i').test(text)
}

export function linkPr(pr: DeskPr, issue: DeskIssue): boolean {
  return (issue.branch !== '' && pr.headRefName === issue.branch) || mentions(pr.headRefName, issue.key)
}

export function classify(issue: DeskIssue, agents: LinkedAgent[], prs: DeskPr[]): Group {
  const mine = agents.filter(one => one.issue === issue.key)
  const linked = prs.filter(one => linkPr(one, issue))
  if (mine.some(one => one.state === 'blocked') || linked.some(one => one.mine && (one.review === 'changes' || one.checks === 'fail'))) return 'needs'
  if (mine.some(one => one.state === 'working') || linked.length > 0 || issue.statusType === 'started') return 'progress'

  return issue.statusType === 'backlog' || issue.statusType === 'triage' ? 'backlog' : 'todo'
}
