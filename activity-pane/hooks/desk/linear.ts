import type { EngineInterface } from 'claude-code'

import type { DeskIssue, IssueDetail, IssuesResult } from './types'

const SERVERS = ['claude.ai Linear', 'claude_ai_Linear']
const FIELDS = ['id', 'title', 'status', 'statusType', 'labels', 'assignee', 'project', 'priority', 'gitBranchName', 'url']
const CALL_TIMEOUT_MS = 45_000
const PAGE = 100
const MAX_PAGES = 20
const CACHE_KEY = 'desk-issues'
const CLOSED = new Set(['completed', 'canceled'])

type Raw = Record<string, any>

export async function callLinear($: EngineInterface, tool: string, args: Record<string, unknown>): Promise<any> {
  let failure: unknown = new Error('Linear is not connected')
  for (const server of SERVERS) {
    try {
      const result = await Promise.race([$.mcp.call(server, tool, args), new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${tool} timed out`)), CALL_TIMEOUT_MS))])
      const text = result.content.map(block => (block.type === 'text' ? block.text : '')).join('')
      if (result.isError) throw new Error(text || `${tool} failed`)

      return JSON.parse(text)
    } catch (error) {
      failure = error
    }
  }
  throw failure
}

function toIssue(raw: Raw, project: string): DeskIssue {
  return {
    key: String(raw.id ?? ''),
    title: String(raw.title ?? ''),
    status: String(raw.status ?? ''),
    statusType: String(raw.statusType ?? ''),
    labels: Array.isArray(raw.labels) ? raw.labels.map(String) : [],
    assignee: typeof raw.assignee === 'string' ? raw.assignee : null,
    priority: Number(raw.priority?.value ?? raw.priority ?? 0) || 0,
    branch: String(raw.gitBranchName ?? ''),
    url: String(raw.url ?? ''),
    project: String(raw.project ?? project),
  }
}

async function cached($: EngineInterface, project: string): Promise<DeskIssue[] | undefined> {
  const all = (await $.store.get(CACHE_KEY).catch(() => null)) as Record<string, DeskIssue[]> | null

  return all?.[project]
}

export async function listIssues($: EngineInterface, project: string): Promise<IssuesResult> {
  const issues: DeskIssue[] = []
  try {
    let cursor: string | undefined
    const seen = new Set<string>()
    for (let pages = 0; pages < MAX_PAGES; pages++) {
      const page = await callLinear($, 'list_issues', { project, limit: PAGE, fields: FIELDS, ...(cursor ? { cursor } : {}) })
      issues.push(...((page.issues ?? []) as Raw[]).map(one => toIssue(one, project)))
      cursor = page.hasNextPage && page.cursor ? String(page.cursor) : undefined
      if (cursor === undefined || seen.has(cursor)) break
      seen.add(cursor)
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error), issues: await cached($, project) }
  }
  const open = issues.filter(one => !CLOSED.has(one.statusType))
  const all = ((await $.store.get(CACHE_KEY).catch(() => null)) as Record<string, DeskIssue[]> | null) ?? {}
  await $.store.set(CACHE_KEY, { ...all, [project]: open }).catch(() => undefined)

  return { issues: open }
}

export async function whoEmail($: EngineInterface): Promise<string | null> {
  try {
    const me = await callLinear($, 'whoami', {})

    return String(me.email ?? me.user?.email ?? '') || null
  } catch {
    return null
  }
}

export async function getIssue($: EngineInterface, key: string): Promise<IssueDetail | null> {
  try {
    const issue = await callLinear($, 'get_issue', { id: key })
    const comments = await callLinear($, 'list_comments', { issueId: key }).catch(() => ({ comments: [] }))

    return { description: String(issue.description ?? ''), comments: Array.isArray(comments.comments) ? comments.comments.length : 0 }
  } catch {
    return null
  }
}
