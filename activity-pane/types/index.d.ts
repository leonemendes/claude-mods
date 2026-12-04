export type FileEdit = {
  id: string
  path: string
  tool: string
  diff: string
}

export type PullRequest = { owner: string; repo: string; number: number }

export type PrStatus = {
  title: string
  state: string
  isDraft: boolean
  additions: number
  deletions: number
  review: string | null
  passed: number
  failed: number
  total: number
  fetchedAt: number
}

export type Run = {
  status: 'running' | 'done' | 'failed'
  output: string
  command?: string
  exitCode?: number
  sent?: boolean
}

export type Drawing = { isDrawn: boolean; text: string }

export type Agent = { id: string; sessionId: string; name: string; state: string; startedAt: number; activeAt?: number; kind?: string; cwd?: string }

export type Picked = { model?: string; effort?: string; at: number }

export type Meeting = { id: string; title: string; start: string; end: string; url: string | null; description?: string; location?: string }

export type Agenda = { meetings: Meeting[]; error: string | null; fetchedAt: number | null }

export type DeskRepo = { slug: string; path: string }
export type DeskProject = { name: string; repos: DeskRepo[]; linear: string[] }
export type RunKind = 'review' | 'act' | 'sync' | 'classify' | 'manager'
export type RunSetting = { model?: string; effort?: string }
export type DeskConfig = { projects: DeskProject[]; launch: string[]; runs: Partial<Record<RunKind, RunSetting>>; managerDiffs: boolean; githubLogins: string[] }
export type ConfigResult = { config: DeskConfig } | { error: string }

export type DeskPr = {
  repo: string
  number: number
  title: string
  author: string
  headRefName: string
  head?: string
  baseRefName?: string
  isDraft: boolean
  review: 'approved' | 'changes' | 'none'
  checks: 'pass' | 'fail' | 'pending' | 'none'
  additions: number
  deletions: number
  changedFiles: number
  mine: boolean
  asksMe: boolean
  reviewedByMe?: boolean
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

export type NoteKind = 'request' | 'comment' | 'review'
export type Group = 'needs' | 'progress' | 'todo' | 'backlog'
export type ArchState = 'unsynced' | 'changed' | 'none' | 'model'

export type Todo = { id: string; text: string; project: string | null; isDone: boolean; at: number }
export type ReviewFinding = { severity: string; text: string }
export type ChatLine = { role: 'you' | 'agent'; text: string; isQueued?: boolean }

export type ManagerItem = { ref: string; title: string; why: string }
export type ManagerSummary = { objective: string; waiting: ManagerItem[]; moving: ManagerItem[]; blocked: ManagerItem[]; next: string[]; learned?: string[] }
export type ManagerEntry = { hash: string; at: number; summary: ManagerSummary | null; error: string | null; pack?: ManagerPack; fullAt?: number }
export type PackItem = { ref: string } & Record<string, unknown>
export type ManagerPack = { project: string; issues: PackItem[]; prs: PackItem[]; reviews: PackItem[]; chats: PackItem[]; todos: string[]; knowledge: string }
export type ChatReport = { sessionId: string; name: string; at: number; goal: string; done: string; now: string; waiting: string }

export type LinkedAgent = Agent & { issue: string | null; needs: string | null; detail: string | null; tokens: number | null }

export type RepoData = { open: DeskPr[]; merged: DeskPr[]; mentions: DeskPr[]; arch: Record<number, ArchState> | null; main: string | null; error: string | null }

export type DeskData = {
  config: ConfigResult | null
  todos: Todo[] | null
  linearAt: number | null
  repos: Record<string, RepoData>
  issues: Record<string, IssuesResult>
  details: Record<string, IssueDetail | null>
  me: { logins: string[]; email: string | null }
  map: string | null
  subjects: Record<string, string>
  manager: Record<string, ManagerEntry>
  knowledge: Record<string, string>
  at: number | null
  isLoading: boolean
}

export type DeskUi = {
  project: string | null
  tab: 'issues' | 'prs' | 'agents' | 'todos' | 'manager' | 'knowledge' | 'all-todos' | 'this-chat' | 'chat-compass' | 'settings'
  selected: string | null
  cursor: string | null
  confirm: string | null
  draft: { key: string; text: string } | null
  note: { key: string; kind: NoteKind; text: string; openedAt?: number } | null
  reply: { id: string; text: string } | null
  repo: number
  folded: string[]
  isMergedOpen: boolean
  isTeamDraftsOpen: boolean
  openDraft: string | null
  draftReturn: number
  logs: Record<string, string>
  chats: Record<string, ChatLine[]>
  chatScroll: number
  picker: string | null
  newAgent: string | null
  todoDraft: string
  isProjectTodosShown: boolean
  chatFile: string | null
  groupBy: 'status' | 'subject'
  isClassifying: boolean
  classifyError: string | null
  returnTab: 'manager' | null
  managerNote: { ref: string; text: string } | null
  page: { key: string; offset: number }
}

declare module 'claude-code' {
  interface PluginState {
    'activity-pane': { edits: FileEdit[]; selected: string | null; runs: Record<string, Run>; prs: PullRequest[]; prStatus: Record<string, PrStatus>; agents: Agent[]; pendingStop: string | null; isDoneShown: boolean; picked: Picked | null; linkHost: 'graphite' | 'github'; openPopup: string | null; openEvents: string[]; drawings: Record<string, Drawing>; agenda: Agenda; now: number; desk: DeskUi; deskData: DeskData; deskNeedsCount: number; deskBusy: string | null; turnEffort: string | null }
  }
}
