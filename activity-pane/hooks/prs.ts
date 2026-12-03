import type { EngineInterface } from 'claude-code'

import type { PrStatus, PullRequest } from '../types'

const FIELDS = 'title,state,isDraft,additions,deletions,reviewDecision,statusCheckRollup'
const TIMEOUT_MS = 30_000
export const PASSED = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL'])
export const FAILED = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'])
const anyAccount = (view: string) => `${view} 2>/dev/null && exit 0
for u in $(gh auth status --json hosts --jq '.hosts["github.com"][].login' 2>/dev/null); do
  GH_TOKEN="$(gh auth token --user "$u")" ${view} 2>/dev/null && exit 0
done
exit 1`
const SCRIPT = anyAccount(`gh pr view "$2" -R "$1" --json ${FIELDS}`)
const BRANCH_SCRIPT = anyAccount('gh pr view --json url -q .url')
const GH_SCRIPT = anyAccount('gh "$@"')

type Check = { conclusion?: string | null; state?: string | null; status?: string | null }

export function parseStatus(json: string, at: number): PrStatus {
  const raw = JSON.parse(json) as Record<string, unknown>
  const checks = ((raw.statusCheckRollup as Check[] | null) ?? []).map(one => one.conclusion || one.state || one.status || '')

  return {
    title: String(raw.title ?? ''),
    state: String(raw.state ?? ''),
    isDraft: raw.isDraft === true,
    additions: Number(raw.additions ?? 0),
    deletions: Number(raw.deletions ?? 0),
    review: typeof raw.reviewDecision === 'string' && raw.reviewDecision ? raw.reviewDecision : null,
    passed: checks.filter(one => PASSED.has(one)).length,
    failed: checks.filter(one => FAILED.has(one)).length,
    total: checks.length,
    fetchedAt: at,
  }
}

export async function fetchStatus($: EngineInterface, pr: PullRequest): Promise<PrStatus | null> {
  try {
    const ran = await $.process.run(['/bin/zsh', '-lc', SCRIPT, 'zsh', `${pr.owner}/${pr.repo}`, String(pr.number)], { timeoutMs: TIMEOUT_MS })

    return ran.exitCode === 0 ? parseStatus(ran.stdout, Date.now()) : null
  } catch {
    return null
  }
}

export async function branchPrUrl($: EngineInterface, cwd?: string): Promise<string> {
  try {
    const ran = await $.process.run(['/bin/zsh', '-lc', BRANCH_SCRIPT], { cwd, timeoutMs: TIMEOUT_MS })

    return ran.exitCode === 0 ? ran.stdout.trim() : ''
  } catch {
    return ''
  }
}

export function lineCounts(diff: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const line of diff.split('\n')) {
    if (line.startsWith('@@')) continue
    if (line.startsWith('+')) added++
    else if (line.startsWith('-')) removed++
  }

  return { added, removed }
}

export function statusColor(status: PrStatus): string {
  if (status.failed > 0) return 'error'
  if (status.state === 'MERGED') return 'merged'
  if (status.state === 'CLOSED' || status.isDraft) return 'subtle'
  if (status.total > status.passed) return 'warning'
  return status.review === 'APPROVED' ? 'success' : 'suggestion'
}

export async function gh($: EngineInterface, args: string[], cwd?: string): Promise<string | null> {
  try {
    const ran = await $.process.run(['/bin/zsh', '-lc', GH_SCRIPT, 'zsh', ...args], { cwd, timeoutMs: TIMEOUT_MS })

    return ran.exitCode === 0 ? ran.stdout : null
  } catch {
    return null
  }
}

export async function openUrl($: EngineInterface, url: string): Promise<void> {
  try {
    await $.process.run(['open', url], { timeoutMs: 10_000 })
  } catch {
    $.ui.toast('Could not open the link')
  }
}
