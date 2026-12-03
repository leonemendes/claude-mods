import type { EngineInterface } from 'claude-code'

import { approveArgv, reviewArgv, syncArgv } from './architecture'
import { homeDir } from './config'
import { setDesk } from './state'
import type { DeskPr } from './types'

const RUN_TIMEOUT_MS = 60_000

async function run($: EngineInterface, argv: string[], cwd: string, done: string): Promise<boolean> {
  try {
    const ran = await $.process.run(argv, { cwd, timeoutMs: RUN_TIMEOUT_MS })
    const said = (ran.stderr || ran.stdout).trim().split('\n')[0] ?? ''
    $.ui.toast(ran.exitCode === 0 ? done : `${argv[0]} failed: ${said || `exit ${ran.exitCode}`}`)

    return ran.exitCode === 0
  } catch (error) {
    $.ui.toast(`Could not run ${argv[0]}: ${String(error)}`)

    return false
  }
}

export async function reviewPr($: EngineInterface, launch: string[], pr: DeskPr): Promise<void> {
  await run($, reviewArgv(launch, pr), await homeDir($), `Started review · #${pr.number}`)
}

export async function pressApprove($: EngineInterface, pr: DeskPr, confirm: string | null): Promise<void> {
  const id = `approve:${pr.repo}#${pr.number}`
  if (confirm !== id) {
    await setDesk($, { confirm: id })
    return
  }
  await run($, approveArgv(pr), await homeDir($), `Approved #${pr.number}`)
  await setDesk($, { confirm: null })
}

export async function syncMap($: EngineInterface, launch: string[], slug: string, main: string): Promise<void> {
  await run($, syncArgv(launch, slug.split('/')[1] ?? slug), main, `Started arch · ${slug} sync`)
}
