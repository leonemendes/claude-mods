import type { EngineInterface, UiScrollInput, UiScrollResult } from 'claude-code'

import { readDesk, setDesk } from './state'
import type { DeskUi } from './types'

export const DESK_PANE = 'desk'

let isPaged = false

export const setPaged = (on: boolean): void => {
  isPaged = on
}

export const pageKey = (state: DeskUi): string => `${state.project}|${state.tab}|${state.selected}`

export const pageOffset = (state: DeskUi): number => (state.page.key === pageKey(state) ? state.page.offset : 0)

export const clampOffset = (offset: number, by: number, contentRows: number, bodyRows: number): number => Math.max(0, Math.min(contentRows - bodyRows, offset + by))

export async function pageScroll($: EngineInterface, e: UiScrollInput, next: (e: UiScrollInput) => Promise<UiScrollResult>): Promise<UiScrollResult> {
  if (!isPaged || e.origin.kind !== 'person') return next(e)
  const state = await readDesk($)
  await setDesk($, { page: { key: pageKey(state), offset: clampOffset(pageOffset(state), e.by, e.contentRows, e.bodyRows) } })

  return next({ ...e, offset: 0 })
}

export async function openDraftAt($: EngineInterface, key: string): Promise<void> {
  await setDesk($, { openDraft: key, draftReturn: pageOffset(await readDesk($)) })
}

export async function hideDraft($: EngineInterface): Promise<void> {
  const state = await readDesk($)
  if (state.openDraft === null) return
  await setDesk($, { openDraft: null, page: { key: pageKey(state), offset: state.draftReturn } })
  await $.ui.scroll({ to: 'start', in: DESK_PANE }).catch(() => undefined)
}
