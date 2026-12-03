import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { DeskData, DeskUi } from './types'

const ui: DeskUi = { project: null, tab: 'issues', selected: null, confirm: null, repo: 0, isBacklogOpen: false, logs: {}, groupBy: 'status', isClassifying: false, classifyError: null }
const data: DeskData = { config: null, repos: {}, issues: {}, details: {}, me: { login: null, email: null }, map: null, subjects: {}, at: null, isLoading: false }

const desk = atom({ plugin: 'activity-pane', key: 'desk' } as const, ui)
const deskData = atom({ plugin: 'activity-pane', key: 'deskData' } as const, data)
const deskNeedsCount = atom({ plugin: 'activity-pane', key: 'deskNeedsCount' } as const, 0)

export function readDesk($: EngineInterface): Promise<DeskUi> {
  return read($, desk)
}

export function setDesk($: EngineInterface, patch: Partial<DeskUi>) {
  return update($, desk, state => ({ ...state, ...patch }))
}

export function readData($: EngineInterface): Promise<DeskData> {
  return read($, deskData)
}

export function setData($: EngineInterface, change: (data: DeskData) => DeskData) {
  return update($, deskData, change)
}

export function readNeeds($: EngineInterface): Promise<number> {
  return read($, deskNeedsCount)
}

export function setNeeds($: EngineInterface, count: number) {
  return update($, deskNeedsCount, () => count)
}
