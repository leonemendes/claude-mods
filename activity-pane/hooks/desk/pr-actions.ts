import type { EngineInterface } from 'claude-code'

import { gh } from '../prs'

import { approveArgs, initArgv, mergeArgs, noteArgs, reviewArgv, syncArgv } from './architecture'
import { homeDir } from './config'
import { EVENTS, draftPath, draftPrompt, postDraft, readDraft, withNote } from './review-draft'
import type { ReviewEvent } from './review-draft'
import { readDesk, setDesk, withBusy } from './state'
import type { DeskPr, NoteKind } from './types'

const RUN_TIMEOUT_MS = 60_000

export async function run($: EngineInterface, argv: string[], cwd: string, done: string): Promise<void> {
  try {
    const ran = await $.process.run(argv, { cwd, timeoutMs: RUN_TIMEOUT_MS })
    const said = (ran.stderr || ran.stdout).trim().split('\n')[0] ?? ''
    $.ui.toast(ran.exitCode === 0 ? done : `${argv[0]} failed: ${said || `exit ${ran.exitCode}`}`)
  } catch (error) {
    $.ui.toast(`Could not run ${argv[0]}: ${String(error)}`)
  }
}

export function reviewPr($: EngineInterface, launch: string[], pr: DeskPr, note = '') {
  return withBusy($, 'review', async () => {
    const box = (await readDesk($)).note
    if (box?.kind !== 'review' || box.key !== `${pr.repo}#${pr.number}`) return
    await setDesk($, { note: null })
    const home = await homeDir($)
    await run($, reviewArgv(launch, pr, note, draftPrompt(draftPath(home, pr))), home, `Started review · #${pr.number}`)
  })
}

export function pressApprove($: EngineInterface, pr: DeskPr) {
  return withBusy($, 'approve', async () => {
    const id = `approve:${pr.repo}#${pr.number}`
    if ((await readDesk($)).confirm !== id) {
      await setDesk($, { confirm: id })
      return
    }
    await setDesk($, { confirm: null })
    const draft = await readDraft($, pr)
    if (draft !== null) {
      $.ui.toast((await postDraft($, pr, draft, 'APPROVE', draft.body)) ? `Approved #${pr.number} with Claude's review` : `gh could not approve #${pr.number}`)
      return
    }
    $.ui.toast((await gh($, approveArgs(pr))) === null ? `gh could not approve #${pr.number}` : `Approved #${pr.number}`)
  })
}

export function pressMerge($: EngineInterface, pr: DeskPr) {
  return withBusy($, 'merge', async () => {
    const id = `merge:${pr.repo}#${pr.number}`
    if ((await readDesk($)).confirm !== id) {
      await setDesk($, { confirm: id })
      return
    }
    await setDesk($, { confirm: null })
    $.ui.toast((await gh($, mergeArgs(pr))) === null ? `gh could not merge #${pr.number}` : `Merged #${pr.number}`)
  })
}

export function sendNote($: EngineInterface, kind: NoteKind, pr: DeskPr, text: string) {
  return withBusy($, 'note', async () => {
    const draft = await readDraft($, pr)
    if (draft === null && text.trim() === '') {
      $.ui.toast('Write something first')
      return
    }
    const failed = draft === null ? (await gh($, noteArgs(kind, pr, text))) === null : !(await postDraft($, pr, draft, kind === 'request' ? 'REQUEST_CHANGES' : 'COMMENT', withNote(text, draft.body)))
    $.ui.toast(failed ? `gh could not post on #${pr.number}` : kind === 'request' ? `Requested changes on #${pr.number}` : `Commented on #${pr.number}`)
    if (!failed) await setDesk($, { note: null })
  })
}

export function postReview($: EngineInterface, pr: DeskPr, event: ReviewEvent) {
  return withBusy($, 'post-review', async () => {
    const id = `post:${event}:${pr.repo}#${pr.number}`
    if ((await readDesk($)).confirm !== id) {
      await setDesk($, { confirm: id })
      return
    }
    await setDesk($, { confirm: null })
    const draft = await readDraft($, pr)
    if (draft === null) {
      $.ui.toast(`No review draft for #${pr.number}`)
      return
    }
    const isPosted = await postDraft($, pr, draft, event, draft.body)
    $.ui.toast(isPosted ? `${EVENTS[event]} posted on #${pr.number} with ${draft.comments.length} inline comments` : `gh could not post the review on #${pr.number}`)
    if (isPosted) await setDesk($, { openDraft: null, ...((await readDesk($)).note?.key === `${pr.repo}#${pr.number}` && { note: null }) })
  })
}

export function syncMap($: EngineInterface, launch: string[], slug: string, main: string) {
  return withBusy($, 'sync', async () => run($, syncArgv(launch, slug.split('/')[1] ?? slug), main, `Started arch · ${slug} sync`))
}

export function initMap($: EngineInterface, launch: string[], slug: string, path: string) {
  return withBusy($, 'init', async () => run($, initArgv(launch, slug.split('/')[1] ?? slug), path, `Started arch · ${slug} init`))
}
