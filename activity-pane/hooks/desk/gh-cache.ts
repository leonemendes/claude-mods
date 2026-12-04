import type { EngineInterface } from 'claude-code'

import { BACKOFF_FILE, GH_CACHE_DIR } from '../prs'

import { homeDir } from './config'
import type { DeskPr } from './types'

export const FRESH_MS = 105_000
const LOCK_MS = 60_000

export type SharedRepo = { at: number; open: DeskPr[] | null; merged: DeskPr[]; mentions: DeskPr[] }
export type SharedRead = { data: SharedRepo | null; backoffUntil: number | null }

async function readJson<T>($: EngineInterface, path: string): Promise<T | null> {
  try {
    return JSON.parse(String(await $.fs.read(path))) as T
  } catch {
    return null
  }
}

export async function backoffUntil($: EngineInterface): Promise<number | null> {
  const until = (await readJson<{ until?: number }>($, `${await homeDir($)}/${BACKOFF_FILE}`))?.until

  return typeof until === 'number' && until > Date.now() ? until : null
}

export async function sharedRepo($: EngineInterface, slug: string, fetch: () => Promise<SharedRepo>, isCacheOnly: boolean): Promise<SharedRead> {
  const home = await homeDir($)
  const path = `${home}/${GH_CACHE_DIR}/${slug.replace('/', '__')}.json`
  const lock = `${path}.lock`
  const cached = await readJson<SharedRepo>($, path)
  const now = Date.now()
  const until = await backoffUntil($)
  const lockAt = (await readJson<{ at?: number }>($, lock))?.at ?? 0
  const isCacheEnough = cached !== null && (isCacheOnly || now - cached.at < FRESH_MS)
  if (isCacheEnough || until !== null || now - lockAt < LOCK_MS) return { data: cached, backoffUntil: until }
  await $.fs.write(lock, JSON.stringify({ at: now }))
  try {
    const fresh = await fetch()
    if (fresh.open !== null) await $.fs.write(path, JSON.stringify(fresh))

    return { data: fresh.open !== null ? fresh : cached && { ...cached, merged: fresh.merged.length > 0 ? fresh.merged : cached.merged }, backoffUntil: await backoffUntil($) }
  } finally {
    await $.fs.remove(lock).catch(() => undefined)
  }
}
