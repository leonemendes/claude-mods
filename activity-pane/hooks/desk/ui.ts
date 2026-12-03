import type { EngineInterface, RenderInput } from 'claude-code'

import type { ProjectModel } from './model'
import type { DeskData, DeskProject, DeskUi, LinkedAgent } from './types'

export type Ui = ReturnType<EngineInterface['ui']['resolve']>
export type DeskContext = {
  e: RenderInput<'Pane'>
  ui: Ui
  data: DeskData
  state: DeskUi
  project: DeskProject
  model: ProjectModel
  agents: LinkedAgent[]
  unlinked: LinkedAgent[]
  launch: string[]
  pendingStop: string | null
  isRepoFound: boolean
  now: number
  width: number
}

export const clip = (text: string, width: number): string => (text.length > width ? text.slice(0, Math.max(1, width - 1)) + '…' : text)
