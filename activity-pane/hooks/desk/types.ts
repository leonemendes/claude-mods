import type { Agent } from '../../types'

export type DeskRepo = { slug: string; path: string }
export type DeskProject = { name: string; repos: DeskRepo[]; linear: string[] }
export type DeskConfig = { projects: DeskProject[]; launch: string[] }
export type ConfigResult = { config: DeskConfig } | { error: string }

export type DeskPr = {
  repo: string
  number: number
  title: string
  author: string
  headRefName: string
  isDraft: boolean
  review: 'approved' | 'changes' | 'none'
  checks: 'pass' | 'fail' | 'pending' | 'none'
  additions: number
  deletions: number
  changedFiles: number
  mine: boolean
  asksMe: boolean
  mergedAt?: string
  mergeCommit?: string
}

export type DeskIssue = {
  key: string
  title: string
  statusType: string
  status: string
  labels: string[]
  assignee: string | null
  priority: number
  branch: string
  url: string
  project: string
}

export type IssueDetail = { description: string; comments: number }
export type IssuesResult = { issues?: DeskIssue[]; error?: string }

export type NoteKind = 'request' | 'comment'
export type Group = 'needs' | 'progress' | 'todo' | 'backlog'
export type ArchState = 'unsynced' | 'changed' | 'none' | 'model'

export type LinkedAgent = Agent & { issue: string | null; needs: string | null; detail: string | null; tokens: number | null }

export type RepoData = { open: DeskPr[]; merged: DeskPr[]; mentions: DeskPr[]; arch: Record<number, ArchState> | null; main: string | null; error: string | null }

export type DeskData = {
  config: ConfigResult | null
  repos: Record<string, RepoData>
  issues: Record<string, IssuesResult>
  details: Record<string, IssueDetail | null>
  me: { logins: string[]; email: string | null }
  map: string | null
  subjects: Record<string, string>
  at: number | null
  isLoading: boolean
}

export type DeskUi = {
  project: string | null
  tab: 'issues' | 'prs' | 'agents'
  selected: string | null
  cursor: string | null
  confirm: string | null
  draft: { key: string; text: string } | null
  note: { key: string; kind: NoteKind; text: string } | null
  reply: { id: string; text: string } | null
  repo: number
  isBacklogOpen: boolean
  isMergedOpen: boolean
  logs: Record<string, string>
  groupBy: 'status' | 'subject'
  isClassifying: boolean
  classifyError: string | null
}
