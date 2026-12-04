import type { EngineInterface } from 'claude-code'

import { gh } from '../prs'

import { homeDir } from './config'
import type { DeskPr } from './types'

export const EVENTS = { REQUEST_CHANGES: 'Request changes', COMMENT: 'Comment', APPROVE: 'Approve' } as const
export type ReviewEvent = keyof typeof EVENTS
const KEPT = ['path', 'line', 'side', 'start_line', 'start_side', 'body'] as const

export type InlineComment = { path: string; line: number | null; body: string; fields: Record<string, unknown> }
export type SentReview = { event: ReviewEvent; at: number; comments: number }
export type ReviewDraft = { body: string; comments: InlineComment[]; commitId: string | null; suggested: ReviewEvent | null; isEdited: boolean }

const draftDir = (home: string): string => `${home}/.claude/cache/desk-reviews`
const draftName = (pr: DeskPr): string => `${pr.repo.replace('/', '__')}__${pr.number}.json`
export const draftPath = (home: string, pr: DeskPr): string => `${draftDir(home)}/${draftName(pr)}`
const sentName = (pr: DeskPr): string => draftName(pr).replace(/\.json$/, '.sent')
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
      isEdited: false,
    }
  } catch {
    return null
  }
}

const MARK = /^<!-- inline (\d+) · .* -->$/
export const editPath = (home: string, pr: DeskPr): string => draftPath(home, pr).replace(/\.json$/, '.md')

export const toMarkdown = (draft: ReviewDraft): string =>
  `${[draft.body.trimEnd(), ...draft.comments.map((one, at) => `<!-- inline ${at + 1} · ${one.path}${one.line === null ? '' : `:${one.line}`} -->\n${one.body.trimEnd()}`)].join('\n\n')}\n`

export function applyEdits(draft: ReviewDraft, markdown: string): ReviewDraft {
  const parts: { at: number; lines: string[] }[] = [{ at: -1, lines: [] }]
  for (const line of markdown.split('\n')) {
    const hit = MARK.exec(line)
    if (hit) parts.push({ at: Number(hit[1]) - 1, lines: [] })
    else parts.at(-1)!.lines.push(line)
  }
  const text = (lines: string[]) => lines.join('\n').trim()
  const comments = parts.slice(1).flatMap(part => {
    const one = draft.comments[part.at]
    const body = text(part.lines)
    return one && body !== '' ? [{ ...one, body, fields: { ...one.fields, body } }] : []
  })

  return { ...draft, body: text(parts[0]!.lines), comments, isEdited: true }
}

async function loadDraft($: EngineInterface, home: string, pr: DeskPr): Promise<ReviewDraft | null> {
  const draft = parseDraft(await $.fs.read(draftPath(home, pr)).catch(() => ''))
  if (draft === null) return null
  const edited = await $.fs.read(editPath(home, pr)).then(String, () => null)

  return edited === null ? draft : applyEdits(draft, edited)
}

export async function readDraft($: EngineInterface, pr: DeskPr): Promise<ReviewDraft | null> {
  return loadDraft($, await homeDir($), pr)
}

export async function editDraft($: EngineInterface, pr: DeskPr): Promise<void> {
  const home = await homeDir($)
  const path = editPath(home, pr)
  if (!(await $.fs.exists(path))) {
    const draft = parseDraft(await $.fs.read(draftPath(home, pr)).catch(() => ''))
    if (draft === null) {
      $.ui.toast(`No review draft for #${pr.number}`)
      return
    }
    await $.fs.write(path, toMarkdown(draft))
  }
  const ran = await $.process.run(['open', '-t', path], { timeoutMs: 10_000 })
  $.ui.toast(ran.exitCode === 0 ? 'Opened in your editor: save, and the desk shows your changes' : `Could not open ${path}`)
}

export async function readSent($: EngineInterface, prs: DeskPr[]): Promise<Record<string, SentReview>> {
  const home = await homeDir($)
  const names = new Set(await $.fs.list(draftDir(home)).then(entries => entries.map(one => one.name), () => [] as string[]))
  const found = await Promise.all(
    prs.filter(pr => names.has(sentName(pr))).map(async (pr): Promise<[string, SentReview | null]> => {
      const raw = await $.fs.read(`${draftDir(home)}/${sentName(pr)}`).then(text => JSON.parse(String(text)), () => null)
      return [`${pr.repo}#${pr.number}`, raw && Object.hasOwn(EVENTS, raw.event) && typeof raw.at === 'number' ? { event: raw.event, at: raw.at, comments: Number(raw.comments) || 0 } : null]
    }),
  )

  return Object.fromEntries(found.filter((one): one is [string, SentReview] => one[1] !== null))
}

export async function readDrafts($: EngineInterface, prs: DeskPr[]): Promise<Record<string, ReviewDraft>> {
  const home = await homeDir($)
  const names = new Set(await $.fs.list(draftDir(home)).then(entries => entries.map(one => one.name), () => [] as string[]))
  const found = await Promise.all(
    prs.filter(pr => names.has(draftName(pr))).map(async (pr): Promise<[string, ReviewDraft | null]> => [`${pr.repo}#${pr.number}`, await loadDraft($, home, pr)]),
  )

  return Object.fromEntries(found.filter((one): one is [string, ReviewDraft] => one[1] !== null))
}

export async function postDraft($: EngineInterface, pr: DeskPr, draft: ReviewDraft, event: ReviewEvent, body: string): Promise<boolean> {
  const path = draftPath(await homeDir($), pr)
  const payload = path.replace(/\.json$/, '.payload')
  await $.fs.write(payload, JSON.stringify({ ...(draft.commitId && { commit_id: draft.commitId }), event, body, comments: draft.comments.map(one => one.fields) }))
  const isPosted = (await gh($, postArgs(pr, payload))) !== null
  await $.fs.remove(payload).catch(() => undefined)
  if (isPosted) {
    await $.fs.write(`${draftDir(await homeDir($))}/${sentName(pr)}`, JSON.stringify({ event, at: Date.now(), comments: draft.comments.length }))
    await $.fs.rename(path, path.replace(/\.json$/, '.posted'))
    await $.fs.rename(editPath(await homeDir($), pr), path.replace(/\.json$/, '.posted.md')).catch(() => undefined)
  }

  return isPosted
}
