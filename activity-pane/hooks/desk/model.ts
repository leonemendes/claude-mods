import { classify, linkPr } from './classify'
import type { DeskData, DeskIssue, DeskPr, DeskProject, Group, LinkedAgent } from './types'

export type Row = { issue: DeskIssue; group: Group; agents: LinkedAgent[]; prs: DeskPr[] }
export type ProjectModel = {
  groups: Record<Group, Row[]>
  issueCount: number
  openPrs: DeskPr[]
  watched: DeskPr[]
  reviewed: DeskPr[]
  team: DeskPr[]
  mentions: DeskPr[]
  review: DeskPr[]
  loose: DeskPr[]
  needs: number
  agents: LinkedAgent[]
  issuesError: string | null
}

const rank = (issue: DeskIssue) => (issue.priority === 0 ? 9 : issue.priority)

export function buildProject(project: DeskProject, data: DeskData, agents: LinkedAgent[]): ProjectModel {
  const seen = new Set<string>()
  const issues: DeskIssue[] = []
  let issuesError: string | null = null
  for (const name of project.linear) {
    const result = data.issues[name]
    if (result?.error) issuesError = result.error
    for (const one of result?.issues ?? []) {
      if (!seen.has(one.key)) {
        seen.add(one.key)
        issues.push(one)
      }
    }
  }
  const openPrs = project.repos.flatMap(repo => data.repos[repo.slug]?.open ?? [])
  const groups: Record<Group, Row[]> = { needs: [], progress: [], todo: [], backlog: [] }
  for (const issue of issues.sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key))) {
    const group = classify(issue, agents, openPrs)
    groups[group].push({ issue, group, agents: agents.filter(one => one.issue === issue.key), prs: openPrs.filter(one => linkPr(one, issue)) })
  }
  const linked = new Set(project.repos.map(repo => repo.slug))
  const found = project.repos.flatMap(repo => data.repos[repo.slug]?.mentions ?? []).filter(pr => !linked.has(pr.repo))
  const mentions = [...new Map(found.map(pr => [`${pr.repo}#${pr.number}`, pr])).values()]
  const review = openPrs.filter(one => one.asksMe)
  const loose = openPrs.filter(one => one.mine && (one.review === 'changes' || one.checks === 'fail') && !issues.some(issue => linkPr(one, issue)))

  return {
    groups,
    issueCount: issues.length,
    openPrs,
    watched: openPrs.filter(one => one.mine || one.asksMe),
    reviewed: openPrs.filter(one => one.reviewedByMe),
    team: openPrs.filter(one => !one.mine && !one.asksMe && !one.reviewedByMe),
    mentions,
    review,
    loose,
    needs: groups.needs.length + loose.length + review.length,
    agents: agents.filter(one => one.issue !== null && seen.has(one.issue)),
    issuesError,
  }
}
