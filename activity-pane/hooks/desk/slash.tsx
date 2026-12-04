import type { CommandInfo, EngineInterface } from 'claude-code'

import { hover } from '../sessions'

import { COLOR, clip } from './ui'
import type { DeskContext } from './ui'

const SHOWN = 6
const INSET = 10
const SLASH = /^\/(\S*)$/

let cache: Promise<CommandInfo[]> | null = null

export function slashCommands($: EngineInterface): Promise<CommandInfo[]> {
  cache ??= $.command.list().catch(() => {
    cache = null
    return []
  })

  return cache
}

export function slashMatches(commands: CommandInfo[], text: string): CommandInfo[] {
  const typed = SLASH.exec(text.trimStart())?.[1]
  if (typed === undefined) return []
  const word = typed.toLowerCase()
  const name = (one: CommandInfo) => one.name.toLowerCase()
  const part = (one: CommandInfo) => name(one).split(/[:-]/).some(piece => piece.startsWith(word))
  const ranked = [...commands.filter(one => name(one).startsWith(word)), ...commands.filter(one => !name(one).startsWith(word) && part(one))]

  return ranked.filter(one => one.name !== typed).slice(0, SHOWN)
}

export function slashList(ctx: DeskContext, key: string, text: string, onPick: (text: string) => unknown) {
  const found = slashMatches(ctx.commands, text)
  if (found.length === 0) return null
  const { Box, Button, Text } = ctx.ui
  const width = Math.max(...found.map(one => one.name.length)) + 3
  const room = Math.max(20, ctx.width - INSET)

  return (
    <Box>
      <Box flexDirection="column" paddingX={1} backgroundColor={COLOR.pane}>
      {found.map(one => (
        <Button key={`slash:${key}:${one.name}`} plain hover={hover(`slash:${key}:${one.name}`)} onPress={() => onPick(`/${one.name} `)}>
          <Text color={COLOR.blue} backgroundColor={COLOR.pane}>{`/${one.name}`.padEnd(width)}</Text>
          <Text color={COLOR.dim} backgroundColor={COLOR.pane}>{clip(one.description.replace(/\s+/g, ' '), Math.max(8, room - width)).padEnd(Math.max(8, room - width))}</Text>
        </Button>
      ))}
      </Box>
    </Box>
  )
}
