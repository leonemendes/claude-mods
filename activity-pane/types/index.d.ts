import type { DeskData, DeskUi } from '../hooks/desk/types'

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

declare module 'claude-code' {
  interface PluginState {
    'activity-pane': { edits: FileEdit[]; selected: string | null; runs: Record<string, Run>; prs: PullRequest[]; prStatus: Record<string, PrStatus>; agents: Agent[]; pendingStop: string | null; isDoneShown: boolean; picked: Picked | null; linkHost: 'graphite' | 'github'; openPopup: string | null; openEvents: string[]; drawings: Record<string, Drawing>; agenda: Agenda; now: number; desk: DeskUi; deskData: DeskData; deskNeedsCount: number; deskBusy: string | null; turnEffort: string | null }
  }
}
