export type ReplyIcon = { glyph: string; color?: string; isDim?: boolean }

export function replyIcon(text: string): ReplyIcon {
  if (/^\s*result:/im.test(text)) return { glyph: '✓', color: 'success' }
  if (/^\s*failed:/im.test(text)) return { glyph: '✗', color: 'error' }
  const lastLine = text.trimEnd().split('\n').at(-1) ?? ''
  if (/^\s*needs input:/im.test(text) || lastLine.trimEnd().endsWith('?')) return { glyph: '?', color: 'warning' }

  return { glyph: '▸', isDim: true }
}
