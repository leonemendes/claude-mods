import type { EngineInterface } from 'claude-code'

import { agendaParts } from './agenda'

export async function writeFooter($: EngineInterface, buttonWidth: number): Promise<void> {
  try {
    const path = `${$.plugin.root}/../../cache/activity-footer/${await $.session.id()}.json`
    await $.fs.write(path, JSON.stringify({ calendar: await agendaParts($), buttonWidth, at: Date.now() }))
  } catch {
    return
  }
}

export async function layoutShape($: EngineInterface): Promise<string> {
  try {
    const cache = `${await $.env.get('HOME')}/.claude/cache`
    const sid = await $.session.id()
    const { rows, widths, columns } = JSON.parse(await $.fs.read(`${cache}/footer-layout/${sid}.json`))
    const keys = (rows as { keys: string[] }[]).flatMap(row => row.keys)
    const own = await Promise.all(keys.map(key => $.fs.read(`${cache}/${key}-footer/${sid}.json`).then(text => JSON.parse(text).buttonWidth, () => null)))

    return JSON.stringify({ rows, widths, columns, own })
  } catch {
    return ''
  }
}

export type Slot = { top: number; col: number; columns?: number }

export async function footerSlot($: EngineInterface, key: string): Promise<Slot | undefined> {
  try {
    const cache = `${await $.env.get('HOME')}/.claude/cache`
    const sid = await $.session.id()
    const layout = JSON.parse(await $.fs.read(`${cache}/footer-layout/${sid}.json`))
    const row = layout.rows.find((one: { keys: string[] }) => one.keys.includes(key))
    let col: number = row.col
    for (const before of row.keys.slice(0, row.keys.indexOf(key))) {
      const own = await $.fs.read(`${cache}/${before}-footer/${sid}.json`).then((text) => JSON.parse(text).buttonWidth, () => undefined)
      col += (own ?? layout.widths[before]) + 2
    }
    return { top: row.top, col, columns: typeof layout.columns === "number" ? layout.columns : undefined }
  } catch {
    return undefined
  }
}

// TODO(shortcut): footer padding measured on Claude Code 2.1.336 (status text at column 2, SessionMode ends at columns - 2); re-measure if the buttons drift.
export const slotLeft = (slot: Slot, columns: number, modes: readonly string[]): number =>
  slot.col + 2 - ((slot.columns ?? columns) - 3 - modes.join(' & ').length)

export const ANCHOR = 'footer-anchor'
export const hasAnchor = (node: unknown): boolean =>
  typeof node === 'object' &&
  node !== null &&
  ((node as { props?: { key?: unknown } }).props?.key === ANCHOR || ((node as { children?: unknown[] }).children ?? []).some(hasAnchor))

