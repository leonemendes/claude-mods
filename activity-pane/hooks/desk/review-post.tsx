import type { EngineInterface } from 'claude-code'

import { hover } from '../sessions'

import { EVENTS, isStale } from './review-draft'
import { hideDraft, openDraftAt } from './page-scroll'
import { COLOR, clip } from './ui'
import type { DeskContext } from './ui'
import type { DeskPr } from './types'

const SUGGESTED: Record<string, string> = { APPROVE: COLOR.green, COMMENT: COLOR.blue, REQUEST_CHANGES: COLOR.amber }

export function draftPanel($: EngineInterface, ctx: DeskContext, pr: DeskPr, chat?: () => void) {
  const key = `${pr.repo}#${pr.number}`
  const draft = ctx.drafts[key]
  if (draft === undefined) return undefined
  const { Box, Button, Markdown, Text } = ctx.ui
  const isOpen = ctx.state.openDraft === key
  const bg = COLOR.pane
  const inline = `${draft.comments.length} inline`

  return (
    <Box flexDirection="column" borderStyle="round" borderColor={COLOR.green} backgroundColor={bg} paddingX={1} marginTop={1}>
      <Box flexDirection="row">
        <Text bold color={COLOR.green} backgroundColor={bg}>{`Review ready · ${inline}`}</Text>
        <Box flexGrow={1} />
        {draft.suggested !== null && (
          <Text color={COLOR.dim} backgroundColor={bg}>
            {'suggests '}
            <Text color={SUGGESTED[draft.suggested]} backgroundColor={bg}>{EVENTS[draft.suggested]}</Text>
          </Text>
        )}
      </Box>
      {isStale(draft, pr) && <Text color={COLOR.amber} backgroundColor={bg}>Reviewed an older commit: inline comments may show as outdated.</Text>}
      {isOpen && (
        <Button key={`draft:${key}:top`} plain hover={hover(`draft:${key}:top`)} onPress={() => hideDraft($)}>
          <Text color={COLOR.green} backgroundColor={bg}>▾ hide review</Text>
        </Button>
      )}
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
        <Button key={`draft:${key}`} plain hover={hover(`draft:${key}`)} onPress={() => (isOpen ? hideDraft($) : openDraftAt($, key))}>
          <Text color={COLOR.green} backgroundColor={bg}>{isOpen ? '▾ hide review' : '▸ view review'}</Text>
        </Button>
        {chat && (
          <Button key={`chat:${key}`} plain hover={hover(`chat:${key}`)} onPress={chat}>
            <Text color={COLOR.purple} backgroundColor={bg}>chat with review</Text>
          </Button>
        )}
      </Box>
      <Text color={COLOR.dim} backgroundColor={bg}>Approve, Comment or Request changes posts it with the inline comments</Text>
    </Box>
  )
}
