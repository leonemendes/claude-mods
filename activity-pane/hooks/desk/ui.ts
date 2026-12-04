import type { EngineInterface, RenderInput, CommandInfo } from 'claude-code'

import type { ProjectModel } from './model'
import { runFlags } from './config'
import type { ReviewDraft, SentReview } from './review-draft'
import type { DeskData, DeskProject, DeskUi, LinkedAgent, ReviewFinding, RunKind, RunSetting } from './types'

export type Ui = ReturnType<EngineInterface['ui']['resolve']>
export type DeskContext = {
  e: RenderInput<'Pane'>
  ui: Ui
  data: DeskData
  state: DeskUi
  project: DeskProject
  model: ProjectModel
  agents: LinkedAgent[]
  reviews: Record<string, ReviewFinding[] | null>
  drafts: Record<string, ReviewDraft>
  sent: Record<string, SentReview>
  commands: CommandInfo[]
  unlinked: LinkedAgent[]
  launch: string[]
  runs: Partial<Record<RunKind, RunSetting>>
  pendingStop: string | null
  isRepoFound: boolean
  now: number
  width: number
}

export const DESK_TAG = 'desk · '

export const deskName = (name: string): string => `${DESK_TAG}${name}`

export const isDeskAgent = (name: string): boolean => name.startsWith(DESK_TAG)

export const clip = (text: string, width: number): string => (text.length > width ? text.slice(0, Math.max(1, width - 1)) + '…' : text)

export const COLOR = { pane: '#12151c', ink: '#0b1020', amber: '#f0b45a', green: '#5fd39a', blue: '#7aa2ff', red: '#ff7b7b', purple: '#c792ea', dim: '#8b93a3', text: '#c4c9d4', selected: '#1d2333', card: '#1a2030', border: '#2a2f3a', cardBorder: '#3a4258' } as const

export const CHECK = { pass: { mark: '✓', color: COLOR.green }, fail: { mark: '✗', color: COLOR.red }, pending: { mark: '…', color: COLOR.amber }, none: { mark: '', color: COLOR.dim } } as const

export type Seg ={ text: string; color?: string; bold?: boolean }

export const segLength = (segs: Seg[]): number => segs.reduce((sum, one) => sum + one.text.length, 0)

export function clipSegs(segs: Seg[], width: number): Seg[] {
  const out: Seg[] = []
  let room = width
  for (const one of segs) {
    if (room <= 0) break
    out.push(one.text.length > room ? { ...one, text: clip(one.text, room) } : one)
    room -= one.text.length
  }

  return out
}

export function fitSegs(segs: Seg[], width: number): Seg[] {
  const kept: Seg[] = []
  for (const one of segs) {
    if (segLength([...kept, one]) > width) break
    kept.push(one)
  }

  return kept
}

export function padLeft(segs: Seg[], width: number): Seg[] {
  const fitted = fitSegs(segs, width)
  const gap = width - segLength(fitted)

  return gap > 0 ? [{ text: ' '.repeat(gap) }, ...fitted] : fitted
}

export function ageText(at: number | null, now: number, isLoading: boolean): string {
  if (isLoading) return 'refreshing…'
  if (at === null) return ''
  const seconds = Math.max(0, Math.floor((now - at) / 1000))

  return `refreshed ${seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min`} ago`
}

export const launchFor = (ctx: DeskContext, kind: RunKind): string[] => [...ctx.launch, ...runFlags(ctx.runs[kind])]
