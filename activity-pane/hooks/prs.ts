import type { EngineInterface } from 'claude-code'

import type { PrStatus, PullRequest } from '../types'

const FIELDS = 'title,state,isDraft,additions,deletions,reviewDecision,statusCheckRollup'
const TIMEOUT_MS = 30_000
export const PASSED = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL'])
export const FAILED = new Set(['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'])
export const RATE_LIMITED = 2
export const GH_CACHE_DIR = '.claude/cache/desk-gh'
export const BACKOFF_FILE = `${GH_CACHE_DIR}/backoff.json`
const BACKOFF_MS = 5 * 60_000

const ERR = `err=$(mktemp)
trap 'rm -f "$err"' EXIT`
const LIMITED = `grep -qi 'rate limit' "$err" && { cat "$err" >&2; exit ${RATE_LIMITED}; }`
const tryAll = (view: string) => `${view} 2>"$err" && exit 0
${LIMITED}
for u in $(gh auth status --json hosts --jq '.hosts["github.com"][].login' 2>/dev/null); do
  GH_TOKEN="$(gh auth token --user "$u")" ${view} 2>"$err" && exit 0
  ${LIMITED}
done
exit 1`
const anyAccount = (view: string) => `${ERR}
${tryAll(view)}`
const SCRIPT = anyAccount(`gh pr view "$2" -R "$1" --json ${FIELDS}`)
const BRANCH_SCRIPT = anyAccount('gh pr view --json url -q .url')
const GH_SCRIPT = anyAccount('gh "$@"')
const LOGINS = `$(gh auth status --json hosts --jq '.hosts["github.com"][].login' 2>/dev/null)`
const PROBE = `for u in ${LOGINS}; do [ "\${u:l}" = "$1" ] && echo "$u" && exit 0; done
for u in ${LOGINS}; do
  GH_TOKEN="$(gh auth token --user "$u")" gh api "user/memberships/orgs/$1" --jq .state 2>/dev/null | grep -qx active && echo "$u" && exit 0
done
exit 1`
const LOGIN = /^[A-Za-z0-9-]+$/
const asAccount = (login: string) => `${ERR}
GH_TOKEN="$(gh auth token --user ${login})" gh "$@" 2>"$err" && exit 0
${LIMITED}
${tryAll('gh "$@"')}`
const accounts = new Map<string, Promise<string | null>>()

export function ownerOf(args: string[]): string | null {
  const at = args.findIndex(one => one === '-R' || one === '--repo' || one === '--owner')
  const path = args[0] === 'api' ? args.find(one => one.startsWith('repos/')) : undefined
  const owner = (at >= 0 ? (args[at + 1] ?? '').split('/')[0]! : (path?.split('/')[1] ?? '')).toLowerCase()

  return LOGIN.test(owner) ? owner : null
}

async function findAccount($: EngineInterface, owner: string): Promise<string | null> {
  try {
    const ran = await $.process.run(['/bin/zsh', '-lc', PROBE, 'zsh', owner], { timeoutMs: TIMEOUT_MS })
    const login = ran.exitCode === 0 ? ran.stdout.trim() : ''

    return LOGIN.test(login) ? login : null
  } catch {
    return null
  }
}

export function accountFor($: EngineInterface, owner: string): Promise<string | null> {
  if (!accounts.has(owner)) {
    const found = findAccount($, owner)
    accounts.set(owner, found)
    void found.then(login => login === null && accounts.delete(owner))
  }

  return accounts.get(owner)!
}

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

async function markRateLimited($: EngineInterface): Promise<void> {
  const home = await $.env.get('HOME').catch(() => undefined)
  if (home) await $.fs.write(`${home}/${BACKOFF_FILE}`, JSON.stringify({ until: Date.now() + BACKOFF_MS })).catch(() => undefined)
}

export async function gh($: EngineInterface, args: string[], cwd?: string): Promise<string | null> {
  try {
    const owner = ownerOf(args)
    const login = owner === null ? null : await accountFor($, owner)
    const ran = await $.process.run(['/bin/zsh', '-lc', login === null ? GH_SCRIPT : asAccount(login), 'zsh', ...args], { cwd, timeoutMs: TIMEOUT_MS })
    if (ran.exitCode === RATE_LIMITED) await markRateLimited($)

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
