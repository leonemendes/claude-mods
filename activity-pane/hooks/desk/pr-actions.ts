import type { EngineInterface } from 'claude-code'

import { gh } from '../prs'

import { approveArgs, initArgv, mergeArgs, noteArgs, reviewArgv, syncArgv } from './architecture'
import { homeDir } from './config'
import { readDesk, setDesk, withBusy } from './state'
import type { DeskPr, NoteKind } from './types'

const RUN_TIMEOUT_MS = 60_000

async function run($: EngineInterface, argv: string[], cwd: string, done: string): Promise<void> {
  try {
    const ran = await $.process.run(argv, { cwd, timeoutMs: RUN_TIMEOUT_MS })
    const said = (ran.stderr || ran.stdout).trim().split('\n')[0] ?? ''
    $.ui.toast(ran.exitCode === 0 ? done : `${argv[0]} failed: ${said || `exit ${ran.exitCode}`}`)
  } catch (error) {
    $.ui.toast(`Could not run ${argv[0]}: ${String(error)}`)
  }
}

export function reviewPr($: EngineInterface, launch: string[], pr: DeskPr) {
  return withBusy($, 'review', async () => run($, reviewArgv(launch, pr), await homeDir($), `Started review · #${pr.number}`))
}

export function pressApprove($: EngineInterface, pr: DeskPr) {
  return withBusy($, 'approve', async () => {
    const id = `approve:${pr.repo}#${pr.number}`
    if ((await readDesk($)).confirm !== id) {
      await setDesk($, { confirm: id })
      return
    }
    await setDesk($, { confirm: null })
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
    if (text.trim() === '') {
      $.ui.toast('Write something first')
      return
    }
    const failed = (await gh($, noteArgs(kind, pr, text))) === null
    $.ui.toast(failed ? `gh could not post on #${pr.number}` : kind === 'request' ? `Requested changes on #${pr.number}` : `Commented on #${pr.number}`)
    if (!failed) await setDesk($, { note: null })
  })
}

export function syncMap($: EngineInterface, launch: string[], slug: string, main: string) {
  return withBusy($, 'sync', async () => run($, syncArgv(launch, slug.split('/')[1] ?? slug), main, `Started arch · ${slug} sync`))
}

export function initMap($: EngineInterface, launch: string[], slug: string, path: string) {
  return withBusy($, 'init', async () => run($, initArgv(launch, slug.split('/')[1] ?? slug), path, `Started arch · ${slug} init`))
}
