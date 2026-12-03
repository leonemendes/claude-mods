import type { EngineInterface } from 'claude-code'

import { FAILED, PASSED, gh } from '../prs'

import type { DeskPr } from './types'

const OPEN_FIELDS = 'number,title,author,headRefName,isDraft,reviewDecision,statusCheckRollup,additions,deletions,changedFiles'
const MERGED_FIELDS = `${OPEN_FIELDS},mergedAt,mergeCommit`
const MERGED_LIMIT = 8

type Check = { conclusion?: string | null; state?: string | null; status?: string | null }
type Raw = Record<string, any>

function checksOf(rollup: Check[] | null): DeskPr['checks'] {
  const states = (rollup ?? []).map(one => one.conclusion || one.state || one.status || '')
  if (states.length === 0) return 'none'
  if (states.some(one => FAILED.has(one))) return 'fail'

  return states.every(one => PASSED.has(one)) ? 'pass' : 'pending'
}

function toPr(raw: Raw, slug: string, login: string | null, asksMe: boolean): DeskPr {
  const author = String(raw.author?.login ?? '')

  return {
    repo: slug,
    number: Number(raw.number),
    title: String(raw.title ?? ''),
    author,
    headRefName: String(raw.headRefName ?? ''),
    isDraft: raw.isDraft === true,
    review: raw.reviewDecision === 'APPROVED' ? 'approved' : raw.reviewDecision === 'CHANGES_REQUESTED' ? 'changes' : 'none',
    checks: checksOf(raw.statusCheckRollup),
    additions: Number(raw.additions ?? 0),
    deletions: Number(raw.deletions ?? 0),
    changedFiles: Number(raw.changedFiles ?? 0),
    mine: login !== null && author === login,
    asksMe,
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

export async function ghLogin($: EngineInterface): Promise<string | null> {
  return ((await gh($, ['api', 'user', '--jq', '.login'])) ?? '').trim() || null
}

export async function listOpenPrs($: EngineInterface, slug: string, login: string | null): Promise<DeskPr[] | null> {
  const base = ['pr', 'list', '-R', slug, '--state', 'open', '--json', OPEN_FIELDS]
  const all = parseList(await gh($, base))
  if (all === null) return null
  const asking = new Set((parseList(await gh($, [...base, '--search', 'review-requested:@me'])) ?? []).map(one => Number(one.number)))

  return all.map(one => toPr(one, slug, login, asking.has(Number(one.number))))
}

export async function listMergedPrs($: EngineInterface, slug: string, login: string | null, limit = MERGED_LIMIT): Promise<DeskPr[]> {
  const list = parseList(await gh($, ['pr', 'list', '-R', slug, '--state', 'merged', '--limit', String(limit), '--json', MERGED_FIELDS]))

  return (list ?? []).map(one => toPr(one, slug, login, false))
}

export const prUrl = (pr: DeskPr): string => `https://github.com/${pr.repo}/pull/${pr.number}`
export const prFilesUrl = (pr: DeskPr): string => `${prUrl(pr)}/files`
export const prGraphiteUrl = (pr: DeskPr): string => `https://app.graphite.com/github/pr/${pr.repo}/${pr.number}`
