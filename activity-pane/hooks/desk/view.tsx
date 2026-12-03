import type { EngineInterface, RenderInput } from 'claude-code'

import { hover, readPendingStop, titled } from '../sessions'

import { agentsTab } from './agents-view'
import { currentAgents, pathExists } from './agents'
import { CONFIG_FILE, layoutFor } from './config'
import { issuesTab } from './issues-view'
import { buildProject } from './model'
import type { ProjectModel } from './model'
import { prsTab } from './prs-view'
import { runClassify, toggleGroup } from './subject-actions'
import { refreshDesk } from './refresh'
import { readData, readDesk, setDesk } from './state'
import { clip } from './ui'
import type { DeskContext, Ui } from './ui'
import type { DeskData, DeskProject } from './types'

const SIDE = 24

function projectsColumn($: EngineInterface, ui: Ui, data: DeskData, projects: DeskProject[], models: Record<string, ProjectModel>, active: string | null, width: number) {
  const { Box, Button, Text } = ui
  const hasNoMap = (project: DeskProject) => data.at !== null && project.repos.length > 0 && project.repos.every(repo => data.repos[repo.slug]?.arch === null)

  return (
    <Box flexDirection="column" width={width} flexShrink={0}>
      <Text dimColor>Projects</Text>
      {projects.map(one => {
        const needs = models[one.name]!.needs

        return (
          <Button key={`project:${one.name}`} plain hover={hover(`project:${one.name}`)} onPress={() => setDesk($, { project: one.name, selected: null, confirm: null })}>
            <Text bold={one.name === active}>{clip(one.name, width - 6)}</Text>
            {needs > 0 && <Text color="warning">{` ${needs} ●`}</Text>}
            {hasNoMap(one) && <Text dimColor> no map</Text>}
          </Button>
        )
      })}
    </Box>
  )
}

function tabBar($: EngineInterface, ctx: DeskContext) {
  const { ui, state, model } = ctx
  const { Box, Button, Text } = ui
  const tabs = [
    { id: 'issues', label: 'Issues', hotkey: 'i', count: model.issueCount },
    { id: 'prs', label: 'PRs', hotkey: 'p', count: model.openPrs.length },
    { id: 'agents', label: 'Agents', hotkey: 'g', count: model.agents.length + ctx.unlinked.length },
  ] as const

  return (
    <Box flexDirection="row" gap={2}>
      {tabs.map(tab => (
        <Button key={`tab:${tab.id}`} plain hotkey={state.selected === null ? tab.hotkey : undefined} hover={hover(`tab:${tab.id}`)} onPress={() => setDesk($, { tab: tab.id, selected: null, confirm: null })}>
          <Text bold={tab.id === state.tab} color={tab.id === state.tab ? 'suggestion' : undefined}>{`${tab.label} ${tab.count}`}</Text>
        </Button>
      ))}
      {state.tab !== 'agents' && (
        <Box flexDirection="row" gap={2}>
          {state.isClassifying ? (
            <Text dimColor>classifying…</Text>
          ) : (
            <Button key="classify" plain hotkey="c" hover={hover('classify')} label="c Classify" onPress={() => runClassify($, ctx, false)} />
          )}
          {Object.keys(ctx.data.subjects).length > 0 && !state.isClassifying && <Button key="classify-all" plain hotkey="a" hover={hover('classify-all')} label="a all" onPress={() => runClassify($, ctx, true)} />}
          <Button key="group-toggle" plain hotkey="u" hover={hover('group-toggle')} label={`u by ${state.groupBy === 'subject' ? 'status' : 'subject'}`} onPress={() => toggleGroup($, ctx)} />
          {state.classifyError !== null && <Text color="error">{state.classifyError}</Text>}
        </Box>
      )}
    </Box>
  )
}

function content($: EngineInterface, ctx: DeskContext) {
  if (ctx.state.tab === 'issues') return issuesTab($, ctx)
  if (ctx.state.tab === 'prs') return prsTab($, ctx)

  return agentsTab($, ctx)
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

  const agents = await currentAgents($, data, true)
  const models = Object.fromEntries(projects.map(one => [one.name, buildProject(one, data, agents)]))
  const layout = layoutFor(width)
  const current = projects.find(one => one.name === state.project) ?? (layout === 'columns' ? projects[0]! : null)
  const repo = current?.repos[state.repo] ?? current?.repos[0]
  const isRepoFound = state.confirm === null || repo === undefined || (await pathExists($, repo.path))
  const ctx =
    current &&
    ({
      e,
      ui,
      data,
      state,
      project: current,
      model: models[current.name]!,
      agents,
      unlinked: agents.filter(one => one.issue === null),
      launch: data.config.config.launch,
      pendingStop: await readPendingStop($),
      isRepoFound,
      now: Date.now(),
      width,
    } satisfies DeskContext)
  const next = () => setDesk($, { project: projects[(projects.indexOf(current ?? projects[0]!) + 1) % projects.length]!.name, selected: null, confirm: null })
  const back = state.selected !== null || (layout === 'drill' && current !== null)
  const onBack = () => (state.confirm !== null ? setDesk($, { confirm: null }) : state.selected !== null ? setDesk($, { selected: null }) : setDesk($, { project: null }))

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
        {projectsColumn($, ui, data, projects, models, current!.name, SIDE)}
        {main}
      </Box>
    ) : (
      main ?? projectsColumn($, ui, data, projects, models, null, width)
    )

  return titled(ui, 'Issue Desk', width, body, data.at === null ? '' : 'refreshed')
}
