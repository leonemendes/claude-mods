import { atom, read } from 'claude-code'
import type { EngineInterface, RenderElement } from 'claude-code'

import type { FileEdit, PrStatus, PullRequest } from '../../types'

import { lineCounts, openUrl, statusColor } from '../prs'
import { choices, choose, hover } from '../sessions'

import type { Tab } from './card'
import { EFFORTS, MODELS } from './config'
import { setDesk } from './state'
import { COLOR, clip } from './ui'
import type { DeskContext } from './ui'

const edits = atom({ plugin: 'activity-pane', key: 'edits' } as const, [])
const prs = atom({ plugin: 'activity-pane', key: 'prs' } as const, [])
const prStatus = atom({ plugin: 'activity-pane', key: 'prStatus' } as const, {})
const linkHost = atom({ plugin: 'activity-pane', key: 'linkHost' } as const, 'graphite')

const PICK_WIDTH = 18
const LABEL_WIDTH = 8
const FIELDS = ['model', 'effort'] as const

export type ThisChat = { edits: FileEdit[]; prs: PullRequest[]; statuses: Record<string, PrStatus>; host: 'graphite' | 'github'; model: string | undefined; effort: string | undefined; cwd: string; home: string }

export function compassView($: EngineInterface, columns: number): Promise<RenderElement | null> {
  return $.ui.render({ plugin: 'session-compass', component: 'summary', props: { columns } } as never).catch(() => null)
}

export async function loadThisChat($: EngineInterface): Promise<ThisChat> {
  const picked = await choices($)

  return {
    edits: await read($, edits),
    prs: await read($, prs),
    statuses: await read($, prStatus),
    host: await read($, linkHost),
    model: picked.model,
    effort: picked.effort,
    cwd: await $.session.cwd(),
    home: (await $.env.get('HOME').catch(() => undefined)) ?? '',
  }
}

const prKey = (pr: PullRequest): string => `${pr.owner}/${pr.repo}#${pr.number}`.toLowerCase()
const prUrl = (pr: PullRequest, host: ThisChat['host']): string =>
  host === 'github' ? `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}` : `https://app.graphite.com/github/pr/${pr.owner}/${pr.repo}/${pr.number}`
const shortPath = (path: string, chat: ThisChat): string =>
  path.startsWith(chat.cwd + '/') ? path.slice(chat.cwd.length + 1) : chat.home && path.startsWith(chat.home + '/') ? `~${path.slice(chat.home.length)}` : path
const diffOf = (edit: FileEdit): string => (typeof edit.diff === 'string' ? edit.diff : '')

function pick($: EngineInterface, field: (typeof FIELDS)[number], value: string) {
  void setDesk($, { picker: null })

  return choose($, field, value)
}

export function thisChatTab($: EngineInterface, ctx: DeskContext, chat: ThisChat): Tab {
  const { Box, Button, Code, Text } = ctx.ui
  const files = [...new Set(chat.edits.map(one => one.path).reverse())]
  const counts = (path: string) =>
    chat.edits
      .filter(one => one.path === path)
      .map(one => lineCounts(diffOf(one)))
      .reduce((sum, one) => ({ added: sum.added + one.added, removed: sum.removed + one.removed }), { added: 0, removed: 0 })
  const open = chat.edits.filter(one => one.path === ctx.state.chatFile)
  const countText = (path: string) => `+${counts(path).added} −${counts(path).removed}`
  const countWidth = Math.max(0, ...files.map(path => countText(path).length))
  const room = Math.max(10, ctx.width - countWidth - 6)

  const picker = (field: (typeof FIELDS)[number]) => {
    const id = `chat:${field}`
    const isOpen = ctx.state.picker === id
    const now = chat[field]

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1}>
          <Text color={COLOR.dim}>{(field === 'model' ? 'Model' : 'Effort').padEnd(LABEL_WIDTH - 1)}</Text>
          <Button key={id} plain hover={hover(id)} onPress={() => setDesk($, { picker: isOpen ? null : id })}>
            <Text color={isOpen ? COLOR.blue : COLOR.text}>{`${now ?? 'unknown'} ${isOpen ? '▴' : '▾'}`}</Text>
          </Button>
        </Box>
        {isOpen &&
          (field === 'model' ? MODELS : EFFORTS).map(one => (
            <Box marginLeft={LABEL_WIDTH} hover={{ scope: hover(`${id}:${one}`).scope, backgroundColor: COLOR.selected }}>
              <Button key={`${id}:${one}`} plain hover={hover(`${id}:${one}`)} onPress={() => pick($, field, one)}>
                <Text color={one === now ? COLOR.blue : undefined} bold={one === now}>{`${one === now ? '● ' : '  '}${one}`.padEnd(PICK_WIDTH - 6)}</Text>
              </Button>
            </Box>
          ))}
      </Box>
    )
  }

  const body = (
    <Box flexDirection="column">
      {picker('model')}
      {picker('effort')}
      <Box marginTop={1}>
        <Text bold color={COLOR.text}>{`Files · ${files.length}`}</Text>
      </Box>
      {files.length === 0 && <Text color={COLOR.dim}>{'  No files changed yet.'}</Text>}
      {files.map(path => {
        const { added, removed } = counts(path)
        const isOpen = path === ctx.state.chatFile

        return (
          <Box flexDirection="column">
            <Button key={`this-chat:file:${path}`} plain hover={hover(`this-chat:file:${path}`)} onPress={() => setDesk($, { chatFile: isOpen ? null : path })}>
              <Text color={isOpen ? COLOR.blue : COLOR.text}>{`  ${clip(shortPath(path, chat), room).padEnd(room)}  ${' '.repeat(countWidth - countText(path).length)}`}</Text>
              <Text color={COLOR.green}>{`+${added}`}</Text>
              <Text color={COLOR.red}>{` −${removed}`}</Text>
              <Text color={COLOR.dim}>{isOpen ? ' ▾' : ' ›'}</Text>
            </Button>
            {isOpen && open.map(one => <Code format="diff" path={path} source={diffOf(one)} />)}
          </Box>
        )
      })}
      <Box marginTop={1}>
        <Text bold color={COLOR.text}>{`PRs · ${chat.prs.length}`}</Text>
      </Box>
      {chat.prs.length === 0 && <Text color={COLOR.dim}>{'  No PRs in this chat yet.'}</Text>}
      {chat.prs.map(pr => {
        const status = chat.statuses[prKey(pr)]

        return (
          <Box flexDirection="row" gap={1}>
            <Button key={`this-chat:pr:${prKey(pr)}`} plain hover={hover(`this-chat:pr:${prKey(pr)}`)} onPress={() => openUrl($, prUrl(pr, chat.host))}>
              <Text color={status ? statusColor(status) : COLOR.dim}>{'  ● '}</Text>
              <Text color={COLOR.text}>{`${pr.owner}/${pr.repo}#${pr.number}`}</Text>
            </Button>
            {(['github', 'graphite'] as const).map(host => (
              <Button key={`this-chat:${host}:${prKey(pr)}`} plain hover={hover(`this-chat:${host}:${prKey(pr)}`)} onPress={() => openUrl($, prUrl(pr, host))}>
                <Text color={COLOR.blue}>{`${host === 'github' ? 'GitHub' : 'Graphite'} ↗`}</Text>
              </Button>
            ))}
          </Box>
        )
      })}
    </Box>
  )

  return { body, entries: [] }
}
