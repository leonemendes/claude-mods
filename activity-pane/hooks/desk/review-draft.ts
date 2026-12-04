import type { EngineInterface } from 'claude-code'

import { gh } from '../prs'

import { homeDir } from './config'
import type { DeskPr } from './types'

export const EVENTS = { REQUEST_CHANGES: 'Request changes', COMMENT: 'Comment', APPROVE: 'Approve' } as const
export type ReviewEvent = keyof typeof EVENTS
const KEPT = ['path', 'line', 'side', 'start_line', 'start_side', 'body'] as const

export type InlineComment = { path: string; line: number | null; body: string; fields: Record<string, unknown> }
export type ReviewDraft = { body: string; comments: InlineComment[]; commitId: string | null; suggested: ReviewEvent | null }

const draftDir = (home: string): string => `${home}/.claude/cache/desk-reviews`
const draftName = (pr: DeskPr): string => `${pr.repo.replace('/', '__')}__${pr.number}.json`
export const draftPath = (home: string, pr: DeskPr): string => `${draftDir(home)}/${draftName(pr)}`
export const isStale = (draft: ReviewDraft, pr: DeskPr): boolean => draft.commitId !== null && pr.head !== undefined && draft.commitId !== pr.head
export const withNote = (note: string, body: string): string => (note.trim() === '' ? body : `${note.trim()}\n\n${body}`)
export const postArgs = (pr: DeskPr, path: string): string[] => ['api', '--method', 'POST', `repos/${pr.repo}/pulls/${pr.number}/reviews`, '--input', path]

export const draftPrompt = (path: string): string =>
  `When your review is final, do not post it to GitHub and do not ask to post it. Write it to ${path} as JSON: {"commit_id": "<head commit you reviewed>", "event": "REQUEST_CHANGES" | "COMMENT" | "APPROVE", "body": "<the review comment>", "comments": [{"path": "<file>", "line": <line in the new file>, "side": "RIGHT", "body": "<inline comment>"}]}. "event" is only your suggestion: the user reads the review in the Issue Desk, picks Approve, Comment or Request changes there, and the desk posts your body and inline comments. When the user asks for changes, rewrite the file.`

export function parseDraft(text: string): ReviewDraft | null {
  try {
    const raw = JSON.parse(text)
    const comments: unknown = raw?.comments ?? []
    if (typeof raw?.body !== 'string' || !Array.isArray(comments)) return null
    if (!comments.every(one => typeof one?.path === 'string' && typeof one?.body === 'string')) return null

    return {
      body: raw.body,
      comments: comments.map(one => ({ path: one.path, line: typeof one.line === 'number' ? one.line : null, body: one.body, fields: Object.fromEntries(KEPT.filter(key => one[key] !== undefined).map(key => [key, one[key]])) })),
      commitId: typeof raw.commit_id === 'string' ? raw.commit_id : null,
      suggested: Object.hasOwn(EVENTS, raw.event) ? raw.event : null,
    }
  } catch {
    return null
  }
}

export async function readDraft($: EngineInterface, pr: DeskPr): Promise<ReviewDraft | null> {
  return parseDraft(await $.fs.read(draftPath(await homeDir($), pr)).catch(() => ''))
}

export async function readDrafts($: EngineInterface, prs: DeskPr[]): Promise<Record<string, ReviewDraft>> {
  const home = await homeDir($)
  const names = new Set(await $.fs.list(draftDir(home)).then(entries => entries.map(one => one.name), () => [] as string[]))
  const found = await Promise.all(
    prs.filter(pr => names.has(draftName(pr))).map(async (pr): Promise<[string, ReviewDraft | null]> => [`${pr.repo}#${pr.number}`, parseDraft(await $.fs.read(draftPath(home, pr)).catch(() => ''))]),
  )

  return Object.fromEntries(found.filter((one): one is [string, ReviewDraft] => one[1] !== null))
}

export async function postDraft($: EngineInterface, pr: DeskPr, draft: ReviewDraft, event: ReviewEvent, body: string): Promise<boolean> {
  const path = draftPath(await homeDir($), pr)
  const payload = path.replace(/\.json$/, '.payload')
  await $.fs.write(payload, JSON.stringify({ ...(draft.commitId && { commit_id: draft.commitId }), event, body, comments: draft.comments.map(one => one.fields) }))
  const isPosted = (await gh($, postArgs(pr, payload))) !== null
  await $.fs.remove(payload).catch(() => undefined)
  if (isPosted) await $.fs.rename(path, path.replace(/\.json$/, '.posted'))

  return isPosted
}
