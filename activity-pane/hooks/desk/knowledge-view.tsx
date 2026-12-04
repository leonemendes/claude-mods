import type { EngineInterface } from 'claude-code'

import { wrapCell } from '../blocks'
import { hover } from '../sessions'

import { FOCUS_REF, SECTION_REF, acceptLearned, openKnowledge, saveNote } from './knowledge-actions'
import { SECTIONS, SECTION_HINT, commentsOf, focusOf, sectionOf } from './knowledge'
import { dropLearned } from './manager'
import { setDesk } from './state'
import { COLOR } from './ui'
import type { DeskContext } from './ui'
import type { Tab } from './card'

const wrap = (text: string, width: number, indent: string): string => wrapCell(text, Math.max(10, width - indent.length)).join(`\n${indent}`)

export const knowledgeOf = (ctx: DeskContext): string => ctx.data.knowledge[ctx.project.name] ?? ''

export function toggleNote($: EngineInterface, ctx: DeskContext, ref: string) {
  const text = ref.startsWith(SECTION_REF) ? '' : ref === FOCUS_REF ? focusOf(knowledgeOf(ctx)) : (commentsOf(knowledgeOf(ctx)).get(ref) ?? '')

  return setDesk($, { managerNote: ctx.state.managerNote?.ref === ref ? null : { ref, text } })
}

export function noteBox($: EngineInterface, ctx: DeskContext, ref: string) {
  const { Box, Input, Text } = ctx.ui
  const note = ctx.state.managerNote
  if (note === null || note.ref !== ref) return null

  return (
    <Box flexDirection="column" marginLeft={2}>
      <Text color={COLOR.dim}>{ref === FOCUS_REF ? 'Your focus for this project · an empty line clears it' : ref.startsWith(SECTION_REF) ? `Add to ${ref.slice(SECTION_REF.length)}` : 'Comment for the Manager · an empty line removes it'}</Text>
      <Input key="mgr-note" rows={2} autoFocus value={note.text} placeholder={ref === FOCUS_REF ? 'What matters now?' : 'Type and press Enter'} submitLabel="save" onInput={value => setDesk($, { managerNote: { ...note, text: value } })} onSubmit={value => saveNote($, ctx.project.name, ref, value)} />
    </Box>
  )
}

export function commentLine(ctx: DeskContext, ref: string) {
  const comment = commentsOf(knowledgeOf(ctx)).get(ref)
  if (comment === undefined || ctx.state.managerNote?.ref === ref) return null

  return <ctx.ui.Text color={COLOR.purple}>{`  ✎ ${wrap(comment, ctx.width, '    ')}`}</ctx.ui.Text>
}

export function focusLine($: EngineInterface, ctx: DeskContext) {
  const { Box, Button, Text } = ctx.ui
  const focus = focusOf(knowledgeOf(ctx))

  return (
    <Box flexDirection="column">
      <Box flexDirection="row" gap={1}>
        <Text bold color={COLOR.purple}>YOUR FOCUS</Text>
        <Button key="mgr-focus" plain hover={hover('mgr-focus')} onPress={() => toggleNote($, ctx, FOCUS_REF)}>
          <Text color={COLOR.blue}>{focus === '' ? '+ set' : '✎ edit'}</Text>
        </Button>
      </Box>
      {focus !== '' && ctx.state.managerNote?.ref !== FOCUS_REF && <Text color={COLOR.text}>{wrap(focus, ctx.width, '')}</Text>}
      {noteBox($, ctx, FOCUS_REF)}
    </Box>
  )
}

export function learnedSection($: EngineInterface, ctx: DeskContext, facts: string[]) {
  const { Box, Button, Text } = ctx.ui
  if (facts.length === 0) return null

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text bold color={COLOR.purple}>ADD TO KNOWLEDGE?</Text>
      {facts.map((fact, i) => (
        <Box flexDirection="column">
          <Text color={COLOR.text}>{wrap(fact, ctx.width, '')}</Text>
          <Box flexDirection="row" gap={2}>
            <Button key={`mgr-learn:${i}`} plain hover={hover(`mgr-learn:${i}`)} onPress={() => acceptLearned($, ctx.project.name, fact)}>
              <Text color={COLOR.green}>✓ add</Text>
            </Button>
            <Button key={`mgr-forget:${i}`} plain hover={hover(`mgr-forget:${i}`)} onPress={() => dropLearned($, ctx.project.name, fact)}>
              <Text color={COLOR.dim}>✕ dismiss</Text>
            </Button>
          </Box>
        </Box>
      ))}
    </Box>
  )
}

function refTitle(ctx: DeskContext, ref: string): string {
  const pack = ctx.data.manager[ctx.project.name]?.pack
  const item = pack ? [...pack.issues, ...pack.prs, ...pack.reviews, ...pack.chats].find(one => one.ref === ref) : undefined

  return String(item?.title ?? item?.name ?? ref)
}

export function knowledgeTab($: EngineInterface, ctx: DeskContext): Tab {
  return { body: knowledgePage($, ctx), entries: [], extra: [{ id: 'kb-open', hotkey: 'e', label: 'open file', onPress: () => openKnowledge($, ctx.project.name) }] }
}

function knowledgePage($: EngineInterface, ctx: DeskContext) {
  const { Box, Button, Text } = ctx.ui
  const text = knowledgeOf(ctx)
  const line = (body: string, color: string) => <Text color={color}>{`  ${wrap(body, ctx.width, '    ')}`}</Text>

  return (
    <Box flexDirection="column">
      <Box flexDirection="row">
        <Text bold color={COLOR.purple}>{`KNOWLEDGE · ${ctx.project.name}`}</Text>
        <Box flexGrow={1} />
        <Button key="mgr-kb-file" plain hover={hover('mgr-kb-file')} onPress={() => openKnowledge($, ctx.project.name)}>
          <Text color={COLOR.blue}>✎ open file</Text>
        </Button>
      </Box>
      <Text color={COLOR.dim}>The Manager reads this on every run and follows it over its own reading of titles.</Text>
      {SECTIONS.map(title => {
        const ref = title === 'Focus' ? FOCUS_REF : `${SECTION_REF}${title}`
        const items = title === 'Comments' ? [...commentsOf(text)].map(([on, comment]) => [refTitle(ctx, on), comment] as const) : sectionOf(text, title).map(one => [null, one.replace(/^- /, '')] as const)

        return (
          <Box flexDirection="column" marginTop={1}>
            <Box flexDirection="row" gap={1}>
              <Text bold color={COLOR.text}>{`${title.toUpperCase()} · ${items.length}`}</Text>
              <Text color={COLOR.dim}>{SECTION_HINT[title]}</Text>
              <Box flexGrow={1} />
              {title !== 'Comments' && (
                <Button key={`mgr-kb:${title}`} plain hover={hover(`mgr-kb:${title}`)} onPress={() => toggleNote($, ctx, ref)}>
                  <Text color={COLOR.blue}>{title === 'Focus' ? (items.length === 0 ? '+ set' : '✎ edit') : '+ add'}</Text>
                </Button>
              )}
            </Box>
            {items.length === 0 && line(title === 'Comments' ? '— press m on an item in Manager' : '—', COLOR.dim)}
            {items.map(([on, body]) => (on === null ? line(`• ${body}`, COLOR.text) : (
              <Box flexDirection="column">
                {line(`• ${on}`, COLOR.dim)}
                {line(`  ✎ ${body}`, COLOR.purple)}
              </Box>
            )))}
            {noteBox($, ctx, ref)}
          </Box>
        )
      })}
    </Box>
  )
}
