import type { EngineInterface } from 'claude-code'

import { classifyItems } from './subject'
import type { Item } from './subject'
import { readData, setData, setDesk, withBusy } from './state'
import type { DeskContext } from './ui'

export function projectItems(ctx: DeskContext): Item[] {
  const issues = Object.values(ctx.model.groups)
    .flat()
    .map(row => ({ id: row.issue.key, title: row.issue.title, labels: row.issue.labels }))
  const prs = ctx.model.openPrs.filter(pr => pr.mine || pr.asksMe).map(pr => ({ id: `pr:${pr.repo}#${pr.number}`, title: pr.title, labels: [] }))

  return [...issues, ...prs]
}

export function runClassify($: EngineInterface, ctx: DeskContext, isForced: boolean) {
  return withBusy($, 'classify', async () => {
    await setDesk($, { isClassifying: true, classifyError: null })
    try {
      const subjects = await classifyItems($, projectItems(ctx), (await readData($)).subjects, isForced)
      await setData($, data => ({ ...data, subjects }))
      await setDesk($, { groupBy: 'subject' })
    } catch (error) {
      await setDesk($, { classifyError: `classify failed: ${error instanceof Error ? error.message : String(error)}` })
    }
    await setDesk($, { isClassifying: false })
  })
}

export function toggleGroup($: EngineInterface, ctx: DeskContext) {
  return setDesk($, { groupBy: ctx.state.groupBy === 'subject' ? 'status' : 'subject' })
}
