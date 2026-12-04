import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { DeskData, DeskUi } from './types'

const ui: DeskUi = { project: null, tab: 'issues', selected: null, cursor: null, confirm: null, draft: null, note: null, reply: null, repo: 0, folded: ['issues:Backlog'], isMergedOpen: false, isTeamDraftsOpen: false, openDraft: null, draftReturn: 0, logs: {}, chats: {}, chatScroll: 0, picker: null, newAgent: null, todoDraft: '', isProjectTodosShown: false, chatFile: null, groupBy: 'status', isClassifying: false, classifyError: null, returnTab: null, managerNote: null, page: { key: '', offset: 0 } }
const data: DeskData = { config: null, todos: null, linearAt: null, repos: {}, issues: {}, details: {}, me: { logins: [], email: null }, map: null, subjects: {}, manager: {}, knowledge: {}, at: null, isLoading: false }

const desk = atom({ plugin: 'activity-pane', key: 'desk' } as const, ui)
const deskData = atom({ plugin: 'activity-pane', key: 'deskData' } as const, data)
const deskNeedsCount = atom({ plugin: 'activity-pane', key: 'deskNeedsCount' } as const, 0)

const deskBusy = atom({ plugin: 'activity-pane', key: 'deskBusy' } as const, null as string | null)
let tokens = 0

export async function withBusy($: EngineInterface, name: string, work: () => Promise<void>): Promise<void> {
  const token = `${name}:${++tokens}`
  await update($, deskBusy, current => current ?? token)
  const holder = await read($, deskBusy)
  if (holder !== token) {
    $.ui.toast(`Not done: ${String(holder).split(':')[0]} is still running, try again`)
    return
  }
  try {
    await work()
  } catch (error) {
    $.ui.toast(`${name} failed: ${error instanceof Error ? error.message : String(error)}`)
  } finally {
    await update($, deskBusy, current => (current === token ? null : current))
  }
}

export async function readDesk($: EngineInterface): Promise<DeskUi> {
  return { ...ui, ...(await read($, desk)) }
}

export function setDesk($: EngineInterface, patch: Partial<DeskUi>) {
  return update($, desk, state => ({ ...ui, ...state, ...patch }))
}

export async function readData($: EngineInterface): Promise<DeskData> {
  return { ...data, ...(await read($, deskData)) }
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
