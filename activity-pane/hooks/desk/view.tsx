import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { openUrl } from '../prs'
import { initMap } from './pr-actions'
import { hover, readPendingStop, titled } from '../sessions'

import { agentsTab } from './agents-list'
import { agentFindings, currentAgents, pathExists } from './agents'
import { chatPage, closeChat } from './agents-view'
import { isReview } from './architecture'
import { slashCommands } from './slash'
import { keyDefs, keyLine, keyRows } from './card'
import type { KeyDef, Tab } from './card'
import { CONFIG_FILE, layoutFor } from './config'
import { knowledgeOf, knowledgeTab } from './knowledge-view'
import { knowledgeCount } from './knowledge'
import { managerTab, waitingCount } from './manager-view'
import { readDrafts, readSent } from './review-draft'
import { pageOffset, setPaged } from './page-scroll'
import { settingsTab } from './settings'
import { loadTodos, openCount, todosTab } from './todos'
import { compassView, loadThisChat, thisChatTab } from './this-chat'
import type { ThisChat } from './this-chat'
import { issuesTab } from './issues-list'
import { buildProject } from './model'
import type { ProjectModel } from './model'
import { prsTab } from './prs-list'
import { runClassify, toggleGroup } from './subject-actions'
import { isRefreshing, refreshDesk } from './refresh'
import { readData, readDesk, setDesk } from './state'
import { COLOR, ageText, clip, launchFor } from './ui'
import type { DeskContext, Ui } from './ui'
import type { DeskData, DeskProject, DeskUi } from './types'

const SIDE = 20
const GUTTER = 2
const TABS = ['issues', 'prs', 'agents', 'todos', 'manager', 'knowledge'] as const
const CHAT_TABS = [
  ['this-chat', 'Overview'],
  ['chat-compass', '◎ Compass'],
] as const

const isRepoAgent = (name: string, slug: string): boolean => {
  const short = slug.split('/')[1] ?? slug

  return name.includes(`· ${short}#`) || name.includes(`· ${short} `)
}

function projectsColumn($: EngineInterface, ctx: { ui: Ui; data: DeskData; state: DeskUi }, projects: DeskProject[], models: Record<string, ProjectModel>, active: string | null, width: number) {
  const { Box, Button, Text } = ctx.ui

  return (
    <Box flexDirection="column" width={width} flexShrink={0} paddingLeft={1}>
      <Text color={COLOR.dim}>Projects</Text>
      {projects.map(one => {
        const model = models[one.name]!
        const isActive = one.name === active
        const count = model.needs > 0 ? `${model.needs} ●` : String(model.issueCount)
        const room = Math.max(1, width - 3 - count.length - 1)
        const background = isActive ? COLOR.selected : undefined

        return (
          <Button key={`project:${one.name}`} plain hover={hover(`project:${one.name}`)} onPress={() => setDesk($, { project: one.name, ...(ctx.state.tab === 'all-todos' || ctx.state.tab === 'this-chat' || ctx.state.tab === 'chat-compass' || ctx.state.tab === 'settings' ? { tab: 'issues' as const } : {}), selected: null, cursor: null, confirm: null, returnTab: null })}>
            <Text backgroundColor={background} color={COLOR.blue}>{isActive ? '▌' : ' '}</Text>
            <Text backgroundColor={background} bold={isActive}>{` ${clip(one.name, room).padEnd(room)} `}</Text>
            <Text backgroundColor={background} color={model.needs > 0 ? COLOR.amber : COLOR.dim}>{count}</Text>
          </Button>
        )
      })}
    </Box>
  )
}

function columnFooter($: EngineInterface, ctx: DeskContext) {
  const { Box, Button, Text } = ctx.ui
  if (ctx.state.tab === 'agents') {
    const all = [...ctx.model.agents, ...ctx.unlinked]

    return (
      <Box flexDirection="column">
        <Text color={COLOR.dim}>{`Working ${all.filter(one => one.state === 'working').length}`}</Text>
        <Text color={COLOR.dim}>{`Waiting ${all.filter(one => one.state === 'blocked').length}`}</Text>
      </Box>
    )
  }
  if (ctx.state.tab !== 'prs' || ctx.project.repos.length === 0) return null

  return (
    <Box flexDirection="column">
      <Text color={COLOR.dim}>Architecture maps</Text>
      {ctx.project.repos.map(repo => {
        const name = repo.slug.split('/')[1] ?? repo.slug
        const map = ctx.data.map
        if (ctx.data.repos[repo.slug]?.arch === null) {
          return (
            <Box flexDirection="column">
              <Text color={COLOR.dim}>{clip(name, SIDE)}</Text>
              <Button key={`init:${repo.slug}`} plain hover={hover(`init:${repo.slug}`)} onPress={() => initMap($, launchFor(ctx, 'sync'), repo.slug, repo.path)}>
                <Text color={COLOR.blue}>{clip('  + create map', SIDE)}</Text>
              </Button>
            </Box>
          )
        }
        if (map === null) return <Text color={COLOR.dim}>{clip(name, SIDE)}</Text>

        return (
          <Button key={`map:${repo.slug}`} plain hover={hover(`map:${repo.slug}`)} onPress={() => openUrl($, map)}>
            <Text color={COLOR.blue}>{clip(`${name} ↗`, SIDE)}</Text>
          </Button>
        )
      })}
    </Box>
  )
}

function tabBar($: EngineInterface, ctx: DeskContext) {
  const { ui, state, model } = ctx
  const { Box, Button, Text } = ui
  const counts = { issues: model.issueCount, prs: model.watched.length + model.mentions.length, agents: model.agents.length + ctx.unlinked.length, todos: openCount(ctx.data.todos, ctx.project.name), manager: null, knowledge: knowledgeCount(knowledgeOf(ctx)) }
  const names = { issues: 'Issues', prs: 'PRs', agents: 'Agents', todos: 'Todos', manager: 'Manager', knowledge: 'Knowledge' }
  const waiting = waitingCount(ctx)
  const labels = TABS.map(id => `${counts[id] === null ? names[id] : `${names[id]} ${counts[id]}`}${id === 'prs' && model.review.length > 0 ? ' ●' : ''}${id === 'manager' && waiting > 0 ? ` ${waiting} ●` : ''}`)
  const isClassifyShown = labels.join('  ').length + `  Classify  by ${state.groupBy}`.length < ctx.width

  return (
    <Box flexDirection="row" gap={2}>
      {TABS.map(id => (
        <Button key={`tab:${id}`} plain hover={hover(`tab:${id}`)} onPress={() => setDesk($, { tab: id, selected: null, cursor: null, confirm: null, returnTab: null })}>
          <Text bold={id === state.tab} color={id === state.tab ? COLOR.blue : COLOR.dim}>
            {counts[id] === null ? names[id] : `${names[id]} ${counts[id]}`}
            {id === 'prs' && model.review.length > 0 && <Text color={COLOR.amber}>{' ●'}</Text>}
            {id === 'manager' && waiting > 0 && <Text color={COLOR.amber}>{` ${waiting} ●`}</Text>}
          </Text>
        </Button>
      ))}
      <Box flexGrow={1} />
      {(state.tab === 'issues' || state.tab === 'prs') &&
        isClassifyShown &&
        (state.isClassifying ? (
          <Text color={COLOR.dim}>classifying…</Text>
        ) : (
          <Box flexDirection="row" gap={2}>
            <Button key="classify-btn" plain hover={hover('classify-btn')} onPress={() => runClassify($, ctx, false)}>
              <Text color={COLOR.blue}>Classify</Text>
            </Button>
            <Button key="group-btn" plain hover={hover('group-btn')} onPress={() => toggleGroup($, ctx)}>
              <Text color={COLOR.dim}>{`by ${state.groupBy}`}</Text>
            </Button>
          </Box>
        ))}
    </Box>
  )
}

function subjectKeys($: EngineInterface, ctx: DeskContext): KeyDef[] {
  if ((ctx.state.tab !== 'issues' && ctx.state.tab !== 'prs') || ctx.state.isClassifying) return []

  return [
    { id: 'classify', hotkey: 'c', label: 'classify', onPress: () => runClassify($, ctx, false) },
    ...(Object.keys(ctx.data.subjects).length > 0 ? [{ id: 'classify-all', hotkey: 'z', label: 'classify all', onPress: () => runClassify($, ctx, true) }] : []),
    { id: 'group-toggle', hotkey: 'g', label: 'group', onPress: () => toggleGroup($, ctx) },
  ]
}

function chatTabs($: EngineInterface, ctx: DeskContext) {
  const { Box, Button, Text } = ctx.ui

  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box flexDirection="row" gap={2}>
        {CHAT_TABS.map(([id, label]) => (
          <Button key={`chat-tab:${id}`} plain hover={hover(`chat-tab:${id}`)} onPress={() => setDesk($, { tab: id, picker: null })}>
            <Text bold={id === ctx.state.tab} color={id === ctx.state.tab ? COLOR.blue : COLOR.dim}>{label}</Text>
          </Button>
        ))}
      </Box>
      <Text color={COLOR.border}>{'─'.repeat(ctx.width)}</Text>
    </Box>
  )
}

function content($: EngineInterface, ctx: DeskContext, thisChat: ThisChat | null, compass: RenderElement | null): Tab {
  const talking = ctx.state.reply === null ? undefined : ctx.agents.find(one => one.id === ctx.state.reply!.id)
  if (talking !== undefined) return { body: chatPage($, ctx, talking), entries: [], isFill: true }
  if (ctx.state.tab === 'this-chat' || ctx.state.tab === 'chat-compass') {
    const inner = ctx.state.tab === 'this-chat' && thisChat !== null ? thisChatTab($, ctx, thisChat) : { body: compass ?? <ctx.ui.Text color={COLOR.dim}>The compass mod is not loaded.</ctx.ui.Text>, entries: [] }

    return { ...inner, body: <ctx.ui.Box flexDirection="column">{chatTabs($, ctx)}{inner.body}</ctx.ui.Box> }
  }
  if (ctx.state.tab === 'issues') return issuesTab($, ctx)
  if (ctx.state.tab === 'prs') return prsTab($, ctx)
  if (ctx.state.tab === 'settings') return settingsTab($, ctx)
  if (ctx.state.tab === 'manager') return managerTab($, ctx)
  if (ctx.state.tab === 'knowledge') return knowledgeTab($, ctx)
  if (ctx.state.tab === 'todos' || ctx.state.tab === 'all-todos') return todosTab($, ctx, ctx.state.tab === 'all-todos')

  return agentsTab($, ctx)
}

export async function deskPane($: EngineInterface, e: RenderInput<'Pane'>) {
  const ui = $.ui.resolve(e)
  const { Box, Button, Text } = ui
  const width = Math.max(30, e.props.bodyColumns)
  const data = await readData($)
  const state = await readDesk($)
  if (data.at === null) void refreshDesk($)
  if (data.todos === null) void loadTodos($)
  if (data.config === null) return titled(ui, 'Issue Desk', width, <Text dimColor>Loading…</Text>)
  if ('error' in data.config) return titled(ui, 'Issue Desk', width, <Text dimColor>{data.config.error}</Text>)
  const { projects } = data.config.config
  if (projects.length === 0) return titled(ui, 'Issue Desk', width, <Text dimColor>{`No projects in ${CONFIG_FILE}.`}</Text>)

  const agents = await currentAgents($, data, true)
  const reviews = Object.fromEntries(await Promise.all(agents.filter(one => isReview(one.name)).map(async one => [one.id, await agentFindings($, one.sessionId)] as const)))
  const models = Object.fromEntries(projects.map(one => [one.name, buildProject(one, data, agents)]))
  const isTwoColumns = layoutFor(width) === 'columns'
  const layout = layoutFor(width)
  const isChatPage = state.tab === 'this-chat' || state.tab === 'chat-compass'
  const isGlobalPage = state.tab === 'all-todos' || isChatPage || state.tab === 'settings'
  const current = projects.find(one => one.name === state.project) ?? (isTwoColumns || isGlobalPage ? projects[0]! : null)
  const repo = current?.repos[state.repo] ?? current?.repos[0]
  const isRepoFound = state.confirm === null || repo === undefined || (await pathExists($, repo.path))
  const mainWidth = layout === 'columns' ? width - SIDE - GUTTER : width
  const drafts = current ? await readDrafts($, models[current.name]!.openPrs) : {}
  const sent = current ? await readSent($, models[current.name]!.openPrs) : {}
  const ctx =
    current &&
    ({
      e,
      ui,
      data,
      state,
      reviews,
      drafts,
      sent,
      commands: await slashCommands($),
      project: current,
      model: models[current.name]!,
      agents,
      unlinked: agents.filter(one => one.issue === null && current.repos.some(repo => (one.cwd ?? '').startsWith(repo.path) || isRepoAgent(one.name, repo.slug))),
      launch: data.config.config.launch,
      runs: data.config.config.runs,
      pendingStop: await readPendingStop($),
      isRepoFound,
      now: Date.now(),
      width: mainWidth,
    } satisfies DeskContext)
  const next = () => setDesk($, { project: projects[(projects.indexOf(current ?? projects[0]!) + 1) % projects.length]!.name, selected: null, cursor: null, confirm: null, returnTab: null })
  const cycle = () => setDesk($, { tab: TABS[(TABS.indexOf(state.tab as (typeof TABS)[number]) + 1) % TABS.length]!, selected: null, cursor: null, confirm: null, returnTab: null })
  const isReturn = state.returnTab !== null && state.tab !== state.returnTab
  const back = state.reply !== null || isReturn || state.selected !== null || (layout === 'drill' && current !== null)
  const onBack = () => (state.reply !== null ? closeChat($) : state.confirm !== null ? setDesk($, { confirm: null }) : isReturn ? setDesk($, { tab: state.returnTab!, selected: null, cursor: null, returnTab: null }) : state.selected !== null ? setDesk($, { selected: null }) : setDesk($, { project: null, ...(isGlobalPage ? { tab: 'issues' as const } : {}) }))
  const out = ctx && content($, ctx, state.tab === 'this-chat' ? await loadThisChat($) : null, state.tab === 'chat-compass' ? await compassView($, mainWidth) : null)
  const isList = state.selected === null
  const below = layout === 'columns' && ctx ? columnFooter($, ctx) : null
  const isPinned = e.props.placement !== 'widget'

  const defs = ctx && out && isList ? keyDefs($, out.entries, out.entries.find(one => one.id === state.cursor)?.id ?? out.entries[0]?.id, [...(out.extra ?? []), ...subjectKeys($, ctx)], next, cycle) : null
  const keys = ctx && defs && keyLine(ctx, defs)
  const bodyRows = e.props.scroll?.bodyRows ?? 0
  const fill = isPinned ? Math.max(0, bodyRows - 1) : undefined
  const isPaged = (e.props.placement === 'dock' || e.props.placement === 'full') && bodyRows > 0 && Boolean(out)
  setPaged(isPaged)
  const offset = isPaged ? pageOffset(state) : 0
  const isFill = isPaged && out?.isFill === true
  const footerRows = 1 + (layout === 'columns' ? Math.max(1, defs ? keyRows(defs, mainWidth) : 1) : defs ? keyRows(defs, mainWidth) : 0)
  const pinned = (node: RenderElement): RenderElement => (isPaged ? <Box position="absolute" top={(fill ?? 0) - footerRows + (e.props.scroll?.offset ?? 0)} left={0} width={layout === 'columns' ? width : mainWidth} flexDirection="column" backgroundColor={COLOR.pane}>{node}</Box> : node)
  const features = (
    <Box flexDirection="column">
      <Button key="tab:all-todos" plain hover={hover('tab:all-todos')} onPress={() => setDesk($, { tab: state.tab === 'all-todos' ? 'issues' : 'all-todos', selected: null, cursor: null, confirm: null, returnTab: null })}>
        <Text bold={state.tab === 'all-todos'} color={state.tab === 'all-todos' ? COLOR.blue : COLOR.dim}>
          {`   ☐ Todos ${openCount(data.todos, null)}`}
        </Text>
      </Button>
      <Button key="tab:this-chat" plain hover={hover('tab:this-chat')} onPress={() => setDesk($, { tab: isChatPage ? 'issues' : 'this-chat', selected: null, cursor: null, confirm: null, picker: null, returnTab: null })}>
        <Text bold={isChatPage} color={isChatPage ? COLOR.blue : COLOR.dim}>
          {'   ◎ This chat'}
        </Text>
      </Button>
    </Box>
  )
  const settingsButton = (
    <Button key="tab:settings" plain hover={hover('tab:settings')} onPress={() => setDesk($, { tab: state.tab === 'settings' ? 'issues' : 'settings', selected: null, cursor: null, confirm: null, returnTab: null })}>
      <Text bold={state.tab === 'settings'} color={state.tab === 'settings' ? COLOR.blue : COLOR.dim}>
        {'⚙ Settings'}
      </Text>
    </Button>
  )
  const main = ctx && out && (
    <Box flexDirection="column" width={mainWidth} flexShrink={0} flexGrow={1} height={isFill && layout !== 'columns' ? fill : undefined} paddingBottom={isPaged && layout !== 'columns' && keys ? footerRows : 0}>
      {back && <Button key="back" plain hotkey="b" hover={hover('back')} label={`◂ ${state.reply !== null ? 'Close chat' : isReturn ? 'Manager' : state.selected !== null ? current!.name : 'Projects'}`} onPress={onBack} />}
      {isList && !isGlobalPage && tabBar($, ctx)}
      {isList && !isGlobalPage && <Text color={COLOR.border}>{'─'.repeat(mainWidth)}</Text>}
      {state.classifyError !== null && <Text color={COLOR.red}>{clip(state.classifyError, mainWidth)}</Text>}
      <Box marginTop={1} flexDirection="column" flexGrow={1} flexShrink={isFill ? 1 : undefined} minHeight={isFill ? 0 : undefined} overflow={isPaged ? 'hidden' : undefined}>
        {isFill ? out.body : isPaged ? <Box flexDirection="column" flexShrink={0} position="relative" top={-offset}>{out.body}</Box> : out.body}
      </Box>
      {keys && layout !== 'columns' && pinned(<Box flexDirection="column"><Text color={COLOR.border}>{'─'.repeat(mainWidth)}</Text>{keys}</Box>)}
    </Box>
  )

  const body =
    layout === 'columns' ? (
      <Box flexDirection="column" minHeight={fill} height={isFill ? fill : undefined} paddingBottom={isPaged ? footerRows : 0}>
      <Box flexDirection="row" gap={GUTTER} flexGrow={1} flexShrink={1} overflow={isFill ? 'hidden' : undefined}>
        <Box flexDirection="column" width={SIDE} flexShrink={0}>
          {projectsColumn($, { ui, data, state }, projects, models, isGlobalPage ? null : current!.name, SIDE)}
          <Text color={COLOR.border}>{'─'.repeat(SIDE)}</Text>
          {features}
          {below !== null && (
            <Box marginTop={1} flexDirection="column">
              <Text color={COLOR.border}>{'─'.repeat(SIDE)}</Text>
              {below}
            </Box>
          )}
        </Box>
        {main}
      </Box>
      {pinned(
        <Box flexDirection="column">
          <Text color={COLOR.border}>{'─'.repeat(width)}</Text>
          <Box flexDirection="row" gap={GUTTER}>
            <Box width={SIDE} flexShrink={0}>{settingsButton}</Box>
            <Box width={mainWidth} flexShrink={0}>{keys}</Box>
          </Box>
        </Box>,
      )}
      </Box>
    ) : (
      main || (
        <Box flexDirection="column" minHeight={fill}>
          {projectsColumn($, { ui, data, state }, projects, models, null, width)}
          <Text color={COLOR.border}>{'─'.repeat(width)}</Text>
          {features}
          <Box flexGrow={1} />
          <Text color={COLOR.border}>{'─'.repeat(width)}</Text>
          {settingsButton}
        </Box>
      )
    )

  return (
    <Box flexDirection="column" backgroundColor={COLOR.pane} minHeight={e.props.scroll?.bodyRows}>
      {titled(ui, 'Issue Desk', width, body, ageText(data.at, Date.now(), data.isLoading && isRefreshing()))}
    </Box>
  )
}
