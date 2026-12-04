import type { EngineInterface } from 'claude-code'

import { hover } from '../sessions'

import { cursorId } from './card'
import type { Tab } from './card'
import { EFFORTS, FALLBACK, MODELS, RUN_KINDS, saveDiffs, saveRun } from './config'
import { setData, setDesk, withBusy } from './state'
import { COLOR, clip } from './ui'
import type { DeskContext } from './ui'
import type { RunKind, RunSetting } from './types'

const LABEL: Record<RunKind, string> = { review: 'Review a PR', act: 'Code an issue', sync: 'Architecture sync', classify: 'Classify subjects', manager: 'Project manager' }
const DEFAULT = 'default'
const NAME_WIDTH = 26
const MODEL_WIDTH = 20
const FIELDS = ['model', 'effort'] as const

const pickerOf = (kind: RunKind, field: keyof RunSetting): string => `${kind}:${field}`

function save($: EngineInterface, ctx: DeskContext, kind: RunKind, field: keyof RunSetting, value: string | undefined) {
  void setDesk($, { picker: null })

  return withBusy($, 'settings', async () => {
    const { [field]: _old, ...rest } = ctx.runs[kind] ?? {}
    try {
      const config = await saveRun($, kind, value === undefined ? rest : { ...rest, [field]: value })
      await setData($, data => ({ ...data, config }))
    } catch (error) {
      $.ui.toast(`Could not save settings: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
}

function toggle($: EngineInterface, ctx: DeskContext, kind: RunKind, field: keyof RunSetting) {
  const id = pickerOf(kind, field)

  return setDesk($, { cursor: `run:${kind}`, picker: ctx.state.picker === id ? null : id })
}

function toggleDiffs($: EngineInterface, isOn: boolean) {
  return withBusy($, 'settings', async () => {
    try {
      const config = await saveDiffs($, isOn)
      await setData($, data => ({ ...data, config }))
    } catch (error) {
      $.ui.toast(`Could not save settings: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
}

const launchText = (launch: string[]): string => {
  const mods = launch.filter(arg => arg === '--plugin-dir').length
  const rest = launch.filter((arg, i) => arg !== '--plugin-dir' && launch[i - 1] !== '--plugin-dir')

  return [...rest, ...(mods > 0 ? [`+ ${mods} mods`] : [])].join(' ')
}

export function settingsTab($: EngineInterface, ctx: DeskContext): Tab {
  const { Box, Button, Text } = ctx.ui
  const entries = RUN_KINDS.map(kind => ({ id: `run:${kind}`, open: () => toggle($, ctx, kind, 'model') }))
  const current = cursorId(entries, ctx.state.cursor)
  const isDiffs = ctx.data.config !== null && 'config' in ctx.data.config && ctx.data.config.config.managerDiffs
  const selected = RUN_KINDS.find(kind => `run:${kind}` === current) ?? RUN_KINDS[0]!
  const fallback = (kind: RunKind, field: keyof RunSetting): string => (FALLBACK[kind]?.[field] ? `${DEFAULT} · ${FALLBACK[kind][field]}` : DEFAULT)
  const shown = (kind: RunKind, field: keyof RunSetting): string => ctx.runs[kind]?.[field] ?? fallback(kind, field)
  const value = (kind: RunKind, field: keyof RunSetting) => {
    const isOpen = ctx.state.picker === pickerOf(kind, field)

    return (
      <Button key={`run:${kind}:${field}`} plain hover={hover(`run:${kind}:${field}`)} onPress={() => toggle($, ctx, kind, field)}>
        <Text color={isOpen ? COLOR.blue : undefined}>{`${shown(kind, field)} ${isOpen ? '▴' : '▾'}`}</Text>
      </Button>
    )
  }
  const options = (kind: RunKind) => {
    const field = FIELDS.find(one => ctx.state.picker === pickerOf(kind, one))
    if (field === undefined) return null
    const now = ctx.runs[kind]?.[field] ?? DEFAULT

    return (
      <Box flexDirection="column" marginLeft={NAME_WIDTH + (field === 'effort' ? MODEL_WIDTH : 0)}>
        {[DEFAULT, ...(field === 'model' ? MODELS : EFFORTS)].map(one => (
          <Box hover={{ scope: hover(`pick:${kind}:${field}:${one}`).scope, backgroundColor: COLOR.selected }}>
            <Button key={`pick:${kind}:${field}:${one}`} plain hover={hover(`pick:${kind}:${field}:${one}`)} onPress={() => save($, ctx, kind, field, one === DEFAULT ? undefined : one)}>
              <Text color={one === now ? COLOR.blue : undefined} bold={one === now}>{`${one === now ? '● ' : '  '}${one === DEFAULT ? fallback(kind, field) : one}`.padEnd(MODEL_WIDTH - 2)}</Text>
            </Button>
          </Box>
        ))}
      </Box>
    )
  }

  const body = (
    <Box flexDirection="column">
      <Text color={COLOR.dim}>Runs the desk starts · every project</Text>
      <Box flexDirection="row" marginTop={1}>
        <Box width={NAME_WIDTH}>
          <Text color={COLOR.dim}>run</Text>
        </Box>
        <Box width={MODEL_WIDTH}>
          <Text color={COLOR.dim}>model</Text>
        </Box>
        <Text color={COLOR.dim}>effort</Text>
      </Box>
      {RUN_KINDS.map(kind => {
        const isCursor = `run:${kind}` === current
        return (
          <Box flexDirection="column">
            <Box flexDirection="row" backgroundColor={isCursor ? COLOR.selected : undefined}>
              <Box width={NAME_WIDTH}>
                <Button key={`run:${kind}`} plain hover={hover(`run:${kind}`)} onPress={() => setDesk($, { cursor: `run:${kind}` })}>
                  <Text color={isCursor ? COLOR.blue : undefined}>{`${isCursor ? '▸ ' : '  '}${LABEL[kind]}`}</Text>
                </Button>
              </Box>
              <Box width={MODEL_WIDTH}>{value(kind, 'model')}</Box>
              {value(kind, 'effort')}
            </Box>
            {options(kind)}
          </Box>
        )
      })}
      <Box flexDirection="row" marginTop={1}>
        <Box width={NAME_WIDTH}>
          <Text>{'  Manager reads diffs'}</Text>
        </Box>
        <Button key="manager-diffs" plain hover={hover('manager-diffs')} onPress={() => toggleDiffs($, !isDiffs)}>
          <Text color={isDiffs ? COLOR.amber : COLOR.dim}>{isDiffs ? '● on' : '○ off'}</Text>
        </Button>
      </Box>
      <Text color={COLOR.dim}>{clip('  only your own PRs · 20 KB each · secret-looking lines removed', ctx.width)}</Text>
      <Box marginTop={1} flexDirection="column">
        <Text color={COLOR.dim}>{clip(`Shared launch flags: ${launchText(ctx.launch)}`, ctx.width)}</Text>
        <Text color={COLOR.dim}>{clip('default lets the CLI pick · saved to ~/.claude/issue-desk.json', ctx.width)}</Text>
      </Box>
    </Box>
  )

  return {
    body,
    entries,
    extra: [
      { id: 'model', hotkey: 'm', label: 'model', onPress: () => toggle($, ctx, selected, 'model') },
      { id: 'effort', hotkey: 'e', label: 'effort', onPress: () => toggle($, ctx, selected, 'effort') },
    ],
  }
}
