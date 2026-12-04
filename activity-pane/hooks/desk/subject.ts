import type { EngineInterface } from 'claude-code'

import { homeDir, runFlags } from './config'
import type { RunSetting } from './types'

export const CLASSIFY_PROMPT =
  'Group these work items into broad areas of the product or codebase, such as Auth, Billing, Desktop app or Data pipeline. Use 3 to 6 areas of 1 or 2 words, and pick the general area over a specific feature. If the first line lists existing areas, reuse those names whenever an item fits. Answer with only a JSON object mapping each id to its area.'

const STORE_KEY = 'desk-subjects'
const TIMEOUT_MS = 120_000
const LEADING_TAG = /^\s*\[([^\]]+)\]\s*/

export type Item = { id: string; title: string; labels: string[] }

export const classifyArgv = (run: RunSetting = {}): string[] => ['claude', '-p', ...runFlags({ model: 'haiku', ...run }), '--output-format', 'text', CLASSIFY_PROMPT, '--tools', '']

export const stripTag = (title: string): string => title.replace(LEADING_TAG, '')

export function parseSubjects(stdout: string): Record<string, string> {
  const start = stdout.indexOf('{')
  const end = stdout.lastIndexOf('}')
  if (start < 0 || end < start) return {}
  try {
    const raw = JSON.parse(stdout.slice(start, end + 1)) as Record<string, unknown>

    return Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''))
  } catch {
    return {}
  }
}

export function subjectOf(id: string, title: string, stored: Record<string, string>): string {
  return stored[id] ?? LEADING_TAG.exec(title)?.[1] ?? 'Other'
}

const line = (item: Item): string => [item.id, item.title, item.labels.join(',')].map(part => part.replace(/[\t\r\n]+/g, ' ')).join('\t')

export async function storedSubjects($: EngineInterface): Promise<Record<string, string>> {
  const saved = await $.store.get(STORE_KEY).catch(() => null)

  return saved !== null && typeof saved === 'object' ? (saved as Record<string, string>) : {}
}

const existing = (stored: Record<string, string>, isForced: boolean): string[] => {
  const areas = [...new Set(Object.values(stored))]

  return isForced || areas.length === 0 ? [] : [`Existing areas: ${areas.join(', ')}`]
}

export async function classifyItems($: EngineInterface, items: Item[], stored: Record<string, string>, isForced: boolean, run: RunSetting = {}): Promise<Record<string, string>> {
  const todo = isForced ? items : items.filter(one => stored[one.id] === undefined)
  if (todo.length === 0) return stored
  const ran = await $.process.run(classifyArgv(run), { cwd: await homeDir($), stdin: [...existing(stored, isForced), ...todo.map(line)].join('\n'), timeoutMs: TIMEOUT_MS })
  const found = parseSubjects(ran.stdout)
  if (ran.exitCode !== 0 || Object.keys(found).length === 0) {
    throw new Error((ran.stderr || ran.stdout).trim().split('\n')[0] || `exit ${ran.exitCode}`)
  }
  const merged = { ...stored, ...found }
  await $.store.set(STORE_KEY, merged).catch(() => undefined)

  return merged
}
