import type { EngineInterface, RenderInput } from 'claude-code'

import { hover, titled } from '../sessions'

import { CONFIG_FILE, layoutFor } from './config'
import { prsTab } from './prs-view'
import { refreshDesk } from './refresh'
import { readData, readDesk, setDesk } from './state'
import { clip } from './ui'
import type { DeskContext, Ui } from './ui'
import type { DeskProject } from './types'

export const TABS = [
  { id: 'issues', label: 'Issues', hotkey: 'i' },
  { id: 'prs', label: 'PRs', hotkey: 'p' },
  { id: 'agents', label: 'Agents', hotkey: 'g' },
] as const


function projectsColumn($: EngineInterface, ui: Ui, projects: DeskProject[], active: string | null, width: number) {
  const { Box, Button, Text } = ui

  return (
    <Box flexDirection="column" width={width} flexShrink={0}>
      <Text dimColor>Projects</Text>
      {projects.map(one => (
        <Button key={`project:${one.name}`} plain hover={hover(`project:${one.name}`)} onPress={() => setDesk($, { project: one.name, selected: null, confirm: null })}>
          <Text bold={one.name === active}>{clip(one.name, width - 2)}</Text>
        </Button>
      ))}
    </Box>
  )
}

function tabBar($: EngineInterface, ctx: DeskContext) {
  const { ui, state } = ctx
  const { Box, Button, Text } = ui

  return (
    <Box flexDirection="row" gap={2}>
      {TABS.map(tab => (
        <Button key={`tab:${tab.id}`} plain hotkey={state.selected === null ? tab.hotkey : undefined} hover={hover(`tab:${tab.id}`)} onPress={() => setDesk($, { tab: tab.id, selected: null, confirm: null })}>
          <Text bold={tab.id === state.tab} color={tab.id === state.tab ? 'suggestion' : undefined}>{tab.label}</Text>
        </Button>
      ))}
    </Box>
  )
}

function content($: EngineInterface, ctx: DeskContext) {
  const { ui } = ctx
  const { Text } = ui
  if (ctx.state.tab === 'prs') return prsTab($, ctx)

  return <Text dimColor>Nothing here yet.</Text>
}

export async function deskPane($: EngineInterface, e: RenderInput<'Pane'>) {
  const ui = $.ui.resolve(e)
  const { Box, Button, Text } = ui
  const width = Math.max(30, e.props.bodyColumns)
  const data = await readData($)
  const state = await readDesk($)
  if (data.at === null && !data.isLoading) void refreshDesk($)
  if (data.config === null) return titled(ui, 'Issue Desk', width, <Text dimColor>Loading…</Text>)
  if ('error' in data.config) return titled(ui, 'Issue Desk', width, <Text dimColor>{data.config.error}</Text>)
  const { projects } = data.config.config
  if (projects.length === 0) return titled(ui, 'Issue Desk', width, <Text dimColor>{`No projects in ${CONFIG_FILE}.`}</Text>)

  const layout = layoutFor(width)
  const current = projects.find(one => one.name === state.project) ?? (layout === 'columns' ? projects[0]! : null)
  const ctx = current && ({ e, ui, data, state, project: current, width } satisfies DeskContext)
  const side = 22
  const next = () => setDesk($, { project: projects[(projects.indexOf(current ?? projects[0]!) + 1) % projects.length]!.name, selected: null })
  const back = state.selected !== null || (layout === 'drill' && current !== null)
  const onBack = () => (state.selected !== null ? setDesk($, { selected: null, confirm: null }) : setDesk($, { project: null }))

  const main = ctx && (
    <Box flexDirection="column" flexGrow={1}>
      <Box flexDirection="row" gap={2}>
        {back && <Button key="back" plain hotkey="b" hover={hover('back')} label={`◂ ${state.selected !== null ? current!.name : 'Projects'}`} onPress={onBack} />}
        {state.selected === null && tabBar($, ctx)}
        <Box flexGrow={1} />
        <Button key="next-project" plain hotkey="n" hover={hover('next-project')} label="n next project" onPress={next} />
      </Box>
      <Box marginTop={1} flexDirection="column">
        {content($, ctx)}
      </Box>
    </Box>
  )

  const body =
    layout === 'columns' ? (
      <Box flexDirection="row" gap={2}>
        {projectsColumn($, ui, projects, current!.name, side)}
        {main}
      </Box>
    ) : (
      main ?? projectsColumn($, ui, projects, null, width)
    )

  return titled(ui, 'Issue Desk', width, body, data.at === null ? '' : 'refreshed')
}
