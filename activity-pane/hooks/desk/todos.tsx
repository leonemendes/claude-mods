import type { EngineInterface } from 'claude-code'

import { hover } from '../sessions'

import { cursorId, group, isFolded } from './card'
import type { Entry, KeyDef, Tab } from './card'
import { expandHome, homeDir } from './config'
import { readDesk, setData, setDesk, withBusy } from './state'
import { COLOR, clip } from './ui'
import type { DeskContext } from './ui'
import type { Todo } from './types'

export const TODO_FILE = '~/.claude/issue-desk-todos.json'

export function parseTodos(text: string): Todo[] {
  try {
    const list = (JSON.parse(text) as { todos?: unknown })?.todos

    return Array.isArray(list)
      ? list.flatMap((one: Record<string, unknown>) =>
          typeof one?.id === 'string' && typeof one.text === 'string'
            ? [{ id: one.id, text: one.text, project: typeof one.project === 'string' ? one.project : null, isDone: one.isDone === true, at: Number(one.at ?? 0) }]
            : [],
        )
      : []
  } catch {
    return []
  }
}

export async function readTodos($: EngineInterface): Promise<Todo[]> {
  const path = expandHome(TODO_FILE, await homeDir($))

  return $.fs.read(path).then(parseTodos, () => [])
}

export async function loadTodos($: EngineInterface): Promise<Todo[]> {
  const todos = await readTodos($)
  await setData($, data => ({ ...data, todos }))

  return todos
}

function changeTodos($: EngineInterface, change: (todos: Todo[]) => Todo[]) {
  return withBusy($, 'todos', async () => {
    const path = expandHome(TODO_FILE, await homeDir($))
    const todos = change(await readTodos($))
    try {
      await $.fs.write(path, JSON.stringify({ todos }, null, 2) + '\n')
      await setData($, data => ({ ...data, todos }))
    } catch (error) {
      $.ui.toast(`Could not save todos: ${error instanceof Error ? error.message : String(error)}`)
    }
  })
}

function addTodo($: EngineInterface, project: string | null, text: string) {
  if (text.trim() === '') return
  void setDesk($, { todoDraft: '' })

  return changeTodos($, todos => [...todos, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, text: text.trim(), project, isDone: false, at: Date.now() }])
}

function toggleTodo($: EngineInterface, id: string) {
  return changeTodos($, todos => todos.map(one => (one.id === id ? { ...one, isDone: !one.isDone } : one)))
}

async function pressRemove($: EngineInterface, id: string) {
  const confirm = `todo-x:${id}`
  if ((await readDesk($)).confirm !== confirm) return setDesk($, { confirm })
  await setDesk($, { confirm: null })

  return changeTodos($, todos => todos.filter(one => one.id !== id))
}

export const openCount = (todos: Todo[] | null, project: string | null): number => (todos ?? []).filter(one => one.project === project && !one.isDone).length

export function todosTab($: EngineInterface, ctx: DeskContext, isGlobal: boolean): Tab {
  const { Box, Button, Input, Text } = ctx.ui
  const todos = ctx.data.todos ?? []
  const owner = isGlobal ? null : ctx.project.name
  const sorted = (list: Todo[]) => [...list.filter(one => !one.isDone), ...list.filter(one => one.isDone)]
  const projects = ctx.data.config && 'config' in ctx.data.config ? ctx.data.config.config.projects.map(one => one.name) : []
  const groups = [
    { title: isGlobal ? 'Global' : ctx.project.name, rows: sorted(todos.filter(one => one.project === owner)) },
    ...(isGlobal && ctx.state.isProjectTodosShown ? projects.map(name => ({ title: name, rows: sorted(todos.filter(one => one.project === name)) })).filter(one => one.rows.length > 0) : []),
  ]
  const entries: Entry[] = groups.filter(one => !isFolded(ctx, one.title)).flatMap(one => one.rows).map(one => ({ id: `todo:${one.id}`, open: () => toggleTodo($, one.id) }))
  const current = cursorId(entries, ctx.state.cursor)
  const done = todos.filter(one => one.project === owner && one.isDone)

  const row = (one: Todo) => {
    const isCursor = `todo:${one.id}` === current
    const isArmed = ctx.state.confirm === `todo-x:${one.id}`
    const background = isCursor ? COLOR.selected : undefined

    return (
      <Box flexDirection="row" marginLeft={2} backgroundColor={background}>
        <Button key={`todo:${one.id}`} plain hover={hover(`todo:${one.id}`)} onPress={() => (isCursor ? toggleTodo($, one.id) : setDesk($, { cursor: `todo:${one.id}` }))}>
          <Text backgroundColor={background} color={one.isDone ? COLOR.dim : COLOR.blue}>{one.isDone ? '☑ ' : '☐ '}</Text>
          <Text backgroundColor={background} color={one.isDone ? COLOR.dim : COLOR.text} strikethrough={one.isDone}>{clip(one.text, ctx.width - 16)}</Text>
        </Button>
        <Box flexGrow={1} />
        <Button key={`todo-x:${one.id}`} plain hover={hover(`todo-x:${one.id}`, 'error')} onPress={() => pressRemove($, one.id)}>
          <Text backgroundColor={background} color={isArmed ? COLOR.red : COLOR.dim}>{isArmed ? '✗ delete?' : '✗'}</Text>
        </Button>
      </Box>
    )
  }

  const body = (
    <Box flexDirection="column">
      {isGlobal && (
        <Box flexDirection="row" gap={2} marginBottom={1}>
          <Text color={COLOR.dim}>Todos that belong to no project</Text>
          <Box flexGrow={1} />
          <Button key="todos-projects" plain hover={hover('todos-projects')} onPress={() => setDesk($, { isProjectTodosShown: !ctx.state.isProjectTodosShown, cursor: null })}>
            <Text color={COLOR.blue}>{`${ctx.state.isProjectTodosShown ? '☑' : '☐'} show project todos`}</Text>
          </Button>
        </Box>
      )}
      <Input
        key="todo-new"
        value={ctx.state.todoDraft}
        placeholder={isGlobal ? 'Add a global todo' : `Add a todo for ${ctx.project.name}`}
        submitLabel="add"
        onInput={value => setDesk($, { todoDraft: value })}
        onSubmit={value => addTodo($, owner, value)}
      />
      {groups.map((one, i) => (
        <Box flexDirection="column">
          {group($, ctx, one.title, one.rows.filter(todo => !todo.isDone).length, i === 0 ? COLOR.text : COLOR.purple, false)}
          {isFolded(ctx, one.title) ? null : one.rows.length === 0 ? <Text color={COLOR.dim}>{'  Nothing to do.'}</Text> : one.rows.map(row)}
        </Box>
      ))}
      {done.length > 0 && (
        <Button key="todos-clear" plain hover={hover('todos-clear')} onPress={() => changeTodos($, list => list.filter(todo => !(todo.project === owner && todo.isDone)))}>
          <Text color={COLOR.dim}>{`  clear ${done.length} done`}</Text>
        </Button>
      )}
    </Box>
  )
  const extra: KeyDef[] = current === undefined ? [] : [{ id: 'todo-done', hotkey: 'x', label: 'done', onPress: () => toggleTodo($, current.slice('todo:'.length)) }]

  return { body, entries, extra }
}

