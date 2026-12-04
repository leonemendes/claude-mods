import type { EngineInterface } from 'claude-code'

import { FAILED, PASSED, gh } from '../prs'

import type { DeskPr } from './types'

const BASE_FIELDS = 'number,title,author,headRefName,headRefOid,baseRefName,isDraft,reviewDecision,statusCheckRollup,additions,deletions,changedFiles'
const OPEN_FIELDS = `${BASE_FIELDS},reviewRequests,latestReviews`
const MERGED_FIELDS = `${BASE_FIELDS},mergedAt,mergeCommit`
const MERGED_LIMIT = 8
const OPEN_LIMIT = 200
const MENTION_LIMIT = 20
const MENTION_FIELDS = 'number,title,author,isDraft,repository'

type Check = { conclusion?: string | null; state?: string | null; status?: string | null }
type Raw = Record<string, any>

function checksOf(rollup: Check[] | null): DeskPr['checks'] {
  const states = (rollup ?? []).map(one => one.conclusion || one.state || one.status || '')
  if (states.length === 0) return 'none'
  if (states.some(one => FAILED.has(one))) return 'fail'

  return states.every(one => PASSED.has(one)) ? 'pass' : 'pending'
}

function toPr(raw: Raw, slug: string, logins: string[], asksMe: boolean): DeskPr {
  const author = String(raw.author?.login ?? '')
  const isAsked = asksMe || (Array.isArray(raw.reviewRequests) ? raw.reviewRequests : []).some((one: Raw) => logins.includes(String(one?.login ?? '')))
  const isReviewed = (Array.isArray(raw.latestReviews) ? raw.latestReviews : []).some((one: Raw) => logins.includes(String(one?.author?.login ?? '')))

  return {
    repo: slug,
    number: Number(raw.number),
    title: String(raw.title ?? ''),
    author,
    headRefName: String(raw.headRefName ?? ''),
    baseRefName: String(raw.baseRefName ?? ''),
    isDraft: raw.isDraft === true,
    review: raw.reviewDecision === 'APPROVED' ? 'approved' : raw.reviewDecision === 'CHANGES_REQUESTED' ? 'changes' : 'none',
    checks: checksOf(raw.statusCheckRollup),
    additions: Number(raw.additions ?? 0),
    deletions: Number(raw.deletions ?? 0),
    changedFiles: Number(raw.changedFiles ?? 0),
    mine: logins.includes(author),
    asksMe: isAsked,
    reviewedByMe: isReviewed && !isAsked && !logins.includes(author),
    ...(raw.headRefOid ? { head: String(raw.headRefOid) } : {}),
    ...(raw.mergedAt ? { mergedAt: String(raw.mergedAt) } : {}),
    ...(raw.mergeCommit?.oid ? { mergeCommit: String(raw.mergeCommit.oid) } : {}),
  }
}

function parseList(text: string | null): Raw[] | null {
  try {
    const list = JSON.parse(text ?? '')

    return Array.isArray(list) ? list : null
  } catch {
    return null
  }
}

export async function ghLogins($: EngineInterface): Promise<string[]> {
  const accounts = ((await gh($, ['auth', 'status', '--json', 'hosts', '--jq', '.hosts["github.com"][].login'])) ?? '').split('\n').map(one => one.trim())
  const logins = accounts.filter(Boolean)
  if (logins.length > 0) return logins
  const current = ((await gh($, ['api', 'user', '--jq', '.login'])) ?? '').trim()

  return current === '' ? [] : [current]
}

export async function listOpenPrs($: EngineInterface, slug: string, logins: string[]): Promise<DeskPr[] | null> {
  const base = ['pr', 'list', '-R', slug, '--state', 'open', '--limit', String(OPEN_LIMIT), '--json', OPEN_FIELDS]
  const all = parseList(await gh($, base))
  if (all === null) return null
  const search = ['--search', 'review-requested:@me']
  const asked = parseList(await gh($, ['pr', 'list', '-R', slug, '--state', 'open', '--limit', String(OPEN_LIMIT), '--json', 'number', ...search])) ?? []
  const askingNumbers = new Set(asked.map(one => Number(one.number)))
  const known = new Set(all.map(one => Number(one.number)))
  const missing = [...askingNumbers].some(number => !known.has(number)) ? (parseList(await gh($, [...base, ...search])) ?? []).filter(one => !known.has(Number(one.number))) : []

  return [...all, ...missing].map(one => toPr(one, slug, logins, askingNumbers.has(Number(one.number))))
}

export async function listMergedPrs($: EngineInterface, slug: string, logins: string[], limit = MERGED_LIMIT): Promise<DeskPr[]> {
  const list = parseList(await gh($, ['pr', 'list', '-R', slug, '--state', 'merged', '--limit', String(limit), '--json', MERGED_FIELDS]))

  return (list ?? []).map(one => toPr(one, slug, logins, false))
}

export async function listMentionPrs($: EngineInterface, slug: string, logins: string[]): Promise<DeskPr[]> {
  const [owner, name] = slug.split('/')
  if (!owner || !name) return []
  const argv = ['search', 'prs', `"${name}"`, '--owner', owner, '--state', 'open', '--match', 'title', '--match', 'body', '--limit', String(MENTION_LIMIT), '--json', MENTION_FIELDS]
  const list = parseList(await gh($, argv)) ?? []

  return list
    .map(one => ({ one, repo: String(one.repository?.nameWithOwner ?? '') }))
    .filter(({ repo }) => repo !== '' && repo !== slug)
    .map(({ one, repo }) => toPr(one, repo, logins, false))
}

export const prUrl =(pr: DeskPr): string => `https://github.com/${pr.repo}/pull/${pr.number}`
export const prGraphiteUrl = (pr: DeskPr): string => `https://app.graphite.com/github/pr/${pr.repo}/${pr.number}`
