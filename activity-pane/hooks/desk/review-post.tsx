import type { EngineInterface } from 'claude-code'

import { openUrl } from '../prs'
import { hover } from '../sessions'

import { hideDraft, openDraftAt } from './page-scroll'
import { postReview } from './pr-actions'
import { EVENTS, editDraft, isStale } from './review-draft'
import type { ReviewEvent } from './review-draft'
import { COLOR, clip } from './ui'
import type { DeskContext } from './ui'
import type { DeskPr } from './types'

const TONE: Record<ReviewEvent, string> = { APPROVE: COLOR.green, COMMENT: COLOR.blue, REQUEST_CHANGES: COLOR.amber }
const ORDER: ReviewEvent[] = ['APPROVE', 'REQUEST_CHANGES', 'COMMENT']

export function draftPanel($: EngineInterface, ctx: DeskContext, pr: DeskPr, chat?: () => void) {
  const key = `${pr.repo}#${pr.number}`
  const draft = ctx.drafts[key]
  if (draft === undefined) return undefined
  const { Box, Button, Markdown, Text } = ctx.ui
  const isOpen = ctx.state.openDraft === key
  const bg = COLOR.pane
  const link = (id: string, label: string, color: string, onPress: () => unknown) => (
    <Button key={`draft:${key}:${id}`} plain hover={hover(`draft:${key}:${id}`)} onPress={onPress}>
      <Text color={color} backgroundColor={bg}>{label}</Text>
    </Button>
  )
  const post = (event: ReviewEvent) => {
    const isArmed = ctx.state.confirm === `post:${event}:${key}`
    const label = isArmed ? ` ${EVENTS[event]}? press again ` : ` ${EVENTS[event]} `
    return (
      <Button key={`draft:${key}:post:${event}`} plain hover={hover(`draft:${key}:post:${event}`)} onPress={() => postReview($, pr, event)}>
        <Text color={isArmed ? COLOR.pane : TONE[event]} backgroundColor={isArmed ? TONE[event] : COLOR.card} bold={draft.suggested === event}>{label}</Text>
      </Button>
    )
  }

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={COLOR.green} backgroundColor={bg} paddingX={1} marginTop={1}>
      <Box flexDirection="row">
        <Text bold color={COLOR.green} backgroundColor={bg}>{`Review ready · ${draft.comments.length} inline${draft.isEdited ? ' · ✎ edited' : ''}`}</Text>
        <Box flexGrow={1} />
        {draft.suggested !== null && (
          <Text color={COLOR.dim} backgroundColor={bg}>
            {'suggests '}
            <Text color={TONE[draft.suggested]} backgroundColor={bg}>{EVENTS[draft.suggested]}</Text>
          </Text>
        )}
      </Box>
      {isStale(draft, pr) && <Text color={COLOR.amber} backgroundColor={bg}>Reviewed an older commit: inline comments may show as outdated.</Text>}
      {isOpen && link('top', '▾ hide review', COLOR.green, () => hideDraft($))}
      {isOpen && (
        <Box flexDirection="column" marginTop={1}>
          <Markdown text={draft.body} />
          {draft.comments.map(one => (
            <Box flexDirection="column" marginTop={1}>
              <Text color={COLOR.blue} backgroundColor={bg}>{clip(`${one.path}${one.line === null ? '' : `:${one.line}`}`, ctx.width - 6)}</Text>
              <Markdown text={one.body} />
            </Box>
          ))}
        </Box>
      )}
      <Box flexDirection="row" gap={2} marginTop={isOpen ? 1 : 0}>
        {link('view', isOpen ? '▾ hide review' : '▸ view review', COLOR.green, () => (isOpen ? hideDraft($) : openDraftAt($, key)))}
        {link('edit', '✎ edit', COLOR.text, () => editDraft($, pr))}
        {chat && link('chat', 'chat with review', COLOR.purple, chat)}
      </Box>
      <Box flexDirection="row" gap={1} marginTop={1}>
        {ORDER.map(post)}
      </Box>
      <Text color={COLOR.dim} backgroundColor={bg}>{`Each posts the comment above with its ${draft.comments.length} inline comments as you`}</Text>
    </Box>
  )
}

export function sentPanel($: EngineInterface, ctx: DeskContext, pr: DeskPr, chat?: () => void) {
  const sent = ctx.sent[`${pr.repo}#${pr.number}`]
  if (sent === undefined) return undefined
  const { Box, Text } = ctx.ui
  const bg = COLOR.pane
  const key = `${pr.repo}#${pr.number}`
  const when = new Date(sent.at).toTimeString().slice(0, 5)
  const link = (id: string, label: string, color: string, onPress: () => unknown) => {
    const { Button } = ctx.ui
    return (
      <Button key={`sent:${key}:${id}`} plain hover={hover(`sent:${key}:${id}`)} onPress={onPress}>
        <Text color={color} backgroundColor={bg}>{label}</Text>
      </Button>
    )
  }

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={COLOR.border} backgroundColor={bg} paddingX={1} marginTop={1}>
      <Text backgroundColor={bg}>
        <Text bold color={COLOR.green} backgroundColor={bg}>{'✓ Your review is posted · '}</Text>
        <Text color={TONE[sent.event]} backgroundColor={bg}>{EVENTS[sent.event]}</Text>
        <Text color={COLOR.dim} backgroundColor={bg}>{` · ${sent.comments} inline · ${when}`}</Text>
      </Text>
      <Box flexDirection="row" gap={2}>
        {link('github', 'see it on GitHub ↗', COLOR.blue, () => openUrl($, `https://github.com/${pr.repo}/pull/${pr.number}`))}
        {chat && link('chat', 'chat with review', COLOR.purple, chat)}
      </Box>
    </Box>
  )
}
