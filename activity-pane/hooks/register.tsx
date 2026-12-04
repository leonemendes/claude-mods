import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { FileEdit, PrStatus, PullRequest, Run } from '../types'

import { refreshAgenda, tickNow } from './agenda'
import { drawTable, hash, parseBlocks } from './blocks'
import { buildDiff } from './diff'
import type { Block } from './blocks'
import { ANCHOR, footerSlot, hasAnchor, layoutShape, slotLeft, writeFooter } from './footer'
import { chatReport } from './desk/chat-report'
import { refreshDesk, REFRESH_MS } from './desk/refresh'
import { readNeeds } from './desk/state'
import { deskPane } from './desk/view'
import { chatScroll, disarm } from './desk/agents-view'
import { pageScroll } from './desk/page-scroll'
import { replyIcon } from './icon'
import { closeOthers, hover, popupClosed, sessions, startSessions, titled, withRowButtons, yieldToOtherPane } from './sessions'
import { branchPrUrl, fetchStatus, lineCounts, openUrl, statusColor } from './prs'

const PANE = 'activity'
const TITLE = 'Files'
const PR_PANE = 'prs'
const PR_TITLE = 'PRs'
const DESK_PANE = 'desk'
const DESK_TITLE = 'Issue Desk'
const KEEP = 200
const BACK = 'back'
const EDIT_TOOLS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit']

const edits = atom({ plugin: 'activity-pane', key: 'edits' } as const, [])
const selected = atom({ plugin: 'activity-pane', key: 'selected' } as const, null)
const runs = atom({ plugin: 'activity-pane', key: 'runs' } as const, {})
const prs = atom({ plugin: 'activity-pane', key: 'prs' } as const, [])
const drawings = atom({ plugin: 'activity-pane', key: 'drawings' } as const, {})
const prStatus = atom({ plugin: 'activity-pane', key: 'prStatus' } as const, {})
const linkHost = atom({ plugin: 'activity-pane', key: 'linkHost' } as const, 'graphite')
const LINK_HOST_KEY = 'linkHost'

async function loadLinkHost($: EngineInterface): Promise<void> {
  const saved = await $.store.get(LINK_HOST_KEY).catch(() => null)
  if (saved === 'github' || saved === 'graphite') await update($, linkHost, () => saved)
}

async function setLinkHost($: EngineInterface, host: 'graphite' | 'github'): Promise<void> {
  await update($, linkHost, () => host)
  await $.store.set(LINK_HOST_KEY, host).catch(() => undefined)
}

const STATUS_REFRESH_MS = 2 * 60_000
let isRefreshing = false

async function refreshStatus($: EngineInterface): Promise<void> {
  if (isRefreshing) {
    return
  }
  isRefreshing = true
  try {
    for (const pr of await read($, prs)) {
      const status = await fetchStatus($, pr)
      if (status) {
        await update($, prStatus, all => ({ ...all, [prKey(pr)]: status }))
      }
    }
  } finally {
    isRefreshing = false
  }
}

type Part = { text: string; color: string }

function statusParts(status: PrStatus): Part[] {
  const parts: Part[] = [
    { text: `+${status.additions}`, color: 'success' },
    { text: `-${status.deletions}`, color: 'error' },
  ]
  if (status.failed > 0) {
    parts.push({ text: `✗ ${status.failed}/${status.total}`, color: 'error' })
  } else if (status.total > 0) {
    parts.push(status.passed === status.total ? { text: '✔', color: 'success' } : { text: `${status.passed}/${status.total}`, color: 'warning' })
  }
  if (status.state === 'MERGED') {
    parts.push({ text: 'merged', color: 'merged' })
  } else if (status.state === 'CLOSED') {
    parts.push({ text: 'closed', color: 'subtle' })
  } else if (status.isDraft) {
    parts.push({ text: 'draft', color: 'subtle' })
  } else if (status.review === 'APPROVED') {
    parts.push({ text: 'approved', color: 'success' })
  } else if (status.review === 'CHANGES_REQUESTED') {
    parts.push({ text: 'changes requested', color: 'error' })
  } else if (status.review === 'REVIEW_REQUIRED') {
    parts.push({ text: 'needs review', color: 'subtle' })
  }

  return parts
}

const PR_LINK = /(?:github\.com\/([\w.-]+)\/([\w.-]+)\/pull|app\.graphite\.(?:com|dev)\/github\/pr\/([\w.-]+)\/([\w.-]+))\/(\d+)/g

function findPrs(text: string): PullRequest[] {
  return [...text.matchAll(PR_LINK)].map(m => ({ owner: m[1] ?? m[3]!, repo: m[2] ?? m[4]!, number: Number(m[5]) }))
}

async function notePrs($: EngineInterface, text: string): Promise<void> {
  const found = findPrs(text)
  if (found.length === 0) {
    return
  }
  await update($, prs, list => {
    const known = new Set(list.map(prKey))
    const fresh: PullRequest[] = []
    for (const pr of found) {
      if (!known.has(prKey(pr))) {
        known.add(prKey(pr))
        fresh.push(pr)
      }
    }

    return fresh.length > 0 ? [...list, ...fresh] : list
  })
}

const GH_PR_CREATE = /\bgh\s+pr\s+create\b/
const GT = /(^|[\s;&|(])gt\s/

const SCRIPT_RUN = /(?:^|[\s;&|(])(?:bash|sh|zsh)\s+["']?([^\s"';&|]+\.sh)/g
const PUSH = /(?:^|[\s;&|(])(?:gt\s+(?:submit|ss)|git\s+push)\b/
const CD = /(?:^|[\s;&|(])cd\s+["']?([^\s"';&|)]+)/g

async function expandPath($: EngineInterface, path: string): Promise<string> {
  const vars: Record<string, string> = {
    HOME: (await $.env.get('HOME').catch(() => undefined)) ?? '',
    CLAUDE_JOB_DIR: (await $.env.get('CLAUDE_JOB_DIR').catch(() => undefined)) ?? '',
    TMPDIR: (await $.env.get('TMPDIR').catch(() => undefined)) ?? '',
  }
  return path.replace(/^~(?=\/|$)/, '$HOME').replace(/\$\{?([A-Z_][A-Z0-9_]*)\}?/g, (_, name: string) => vars[name] ?? '')
}

async function scriptText($: EngineInterface, command: string): Promise<string> {
  const texts: string[] = []
  for (const match of command.matchAll(SCRIPT_RUN)) {
    texts.push(await $.fs.read(await expandPath($, match[1]!)).catch(() => ''))
  }
  return texts.join('\n')
}

function createdPrText(command: string, output: string): string {
  if (GH_PR_CREATE.test(command)) {
    return output
  }
  if (GT.test(command)) {
    return output.split('\n').filter(line => /\((?:created|updated)\)\s*$/.test(line)).join('\n')
  }

  return ''
}

async function notePushedBranch($: EngineInterface, command: string): Promise<void> {
  const dir = [...command.matchAll(CD)].at(-1)?.[1]
  const url = await branchPrUrl($, dir === undefined ? undefined : await expandPath($, dir))
  if (findPrs(url).length > 0) {
    await notePrs($, url)
    await syncFooter($)
    void refreshStatus($)
  }
}

function prKey(pr: PullRequest): string {
  return `${pr.owner}/${pr.repo}#${pr.number}`.toLowerCase()
}

function graphiteUrl(pr: PullRequest): string {
  return `https://app.graphite.com/github/pr/${pr.owner}/${pr.repo}/${pr.number}`
}

function githubUrl(pr: PullRequest): string {
  return `https://github.com/${pr.owner}/${pr.repo}/pull/${pr.number}`
}

export function prLink(pr: PullRequest, host: 'graphite' | 'github'): string {
  return host === 'github' ? githubUrl(pr) : graphiteUrl(pr)
}

const RUN_TIMEOUT_MS = 120_000
const OUTPUT_CHARS = 20_000
const OUTPUT_LINES = 15
const MERMAID_TIMEOUT_MS = 20_000
const drawing = new Set<string>()

async function drawMermaid($: EngineInterface, key: string, source: string, width: number): Promise<void> {
  if (drawing.has(key)) {
    return
  }
  drawing.add(key)
  let result = { isDrawn: false, text: '' }
  try {
    const ran = await $.process.run(['/bin/zsh', '-lc', `mermaid-ascii -f - --max-width ${width}`], { stdin: source, timeoutMs: MERMAID_TIMEOUT_MS })
    result = ran.exitCode === 0 && ran.stdout.trim()
      ? { isDrawn: true, text: ran.stdout.replace(/\s+$/, '') }
      : { isDrawn: false, text: (ran.stderr || ran.stdout || `exit ${ran.exitCode}`).trim().split('\n')[0]! }
  } catch (error) {
    result = { isDrawn: false, text: String(error) }
  }
  await update($, drawings, all => ({ ...all, [key]: result }))
}

async function copy($: EngineInterface, text: string, surface: Parameters<EngineInterface['ui']['copy']>[0]['surface']): Promise<void> {
  const copied = await $.ui.copy({ text, surface })
  $.ui.toast(copied.isCopied ? 'Copied' : 'Could not copy')
}

function capOutput(output: string): string {
  return output.length > OUTPUT_CHARS ? `${output.slice(0, OUTPUT_CHARS)}\n… (${output.length - OUTPUT_CHARS} more chars cut)` : output
}

async function runCommand($: EngineInterface, id: string, cmd: string, send = false): Promise<void> {
  await update($, runs, all => ({ ...all, [id]: { status: 'running' as const, output: '', command: cmd } }))
  let run: Run
  try {
    const ran = await $.process.run(['/bin/zsh', '-lc', cmd], { cwd: await $.session.cwd(), timeoutMs: RUN_TIMEOUT_MS })
    const output = [ran.stdout, ran.stderr].filter(Boolean).join('\n') || '(no output)'
    run = { status: ran.exitCode === 0 ? 'done' : 'failed', output: capOutput(output), command: cmd, exitCode: ran.exitCode }
  } catch (error) {
    run = { status: 'failed', output: `Could not run: ${String(error)}`, command: cmd }
  }
  await update($, runs, all => ({ ...all, [id]: run }))
  if (send) {
    await sendRun($, id, cmd)
  }
}

function runMessage(run: Run, cmd: string): string {
  const exit = run.exitCode === undefined ? 'it did not start' : `exit ${run.exitCode}`
  const fence = run.output.includes('```') ? '````' : '```'

  return `I ran this command from your reply (${exit}):\n\n\`\`\`bash\n${cmd}\n\`\`\`\n\nOutput:\n\n${fence}\n${run.output}\n${fence}`
}

async function sendRun($: EngineInterface, id: string, cmd: string): Promise<void> {
  const run = (await read($, runs))[id]
  if (!run || run.status === 'running' || run.sent) {
    return
  }
  await update($, runs, all => ({ ...all, [id]: { ...run, sent: true } }))
  try {
    await $.prompt.submit({ text: runMessage(run, run.command ?? cmd) })
  } catch (error) {
    await update($, runs, all => ({ ...all, [id]: { ...run, sent: false } }))
    $.ui.toast(`Could not send to Claude: ${String(error)}`)
  }
}

const AGENDA_REFRESH_MS = 5 * 60_000
const TICK_MS = 60_000
const LAYOUT_POLL_MS = 1_000
const LARGEST = { rows: 1000, columns: 1000 }
const SHORTCUT_HINT = /^\([^)]*\)\s*(·\s*)?/
const PR_PILL = /\s*·\s*PR #\d+/
// A full-width hint pushes SessionMode, and every footer button anchored on it, below the hint line; same reserve as statusline.ts.
const HINT_RESERVE = 7
// shortcut: the engine draws these labels before the hint and does not pass them; re-measure if a mode label changes.
const MODE_LABELS: Record<string, string> = {
  default: '',
  plan: '⏸ plan mode on · ',
  acceptEdits: '⏵⏵ accept edits on · ',
  auto: '⏵⏵ auto mode on · ',
  bypassPermissions: '⏵⏵ bypass permissions on · ',
}
const modeLabelWidth = (mode: string | undefined): number =>
  [...(MODE_LABELS[mode ?? ''] ?? MODE_LABELS.bypassPermissions!)].length

const FOOTER_GAP = 2
const DESK_MAX = 99

type Labels = { files: string; pulls: string; desk: string; needs: boolean }

async function footerLabels($: EngineInterface): Promise<Labels> {
  const files = new Set((await read($, edits)).map(one => one.path)).size
  const pulls = (await read($, prs)).length
  const needs = await readNeeds($)

  return { files: files > 0 ? `Files ${files} ›` : 'Files ›', pulls: pulls > 0 ? `PRs ${pulls} ›` : 'PRs ›', desk: (needs > 0 ? `Desk ${Math.min(needs, DESK_MAX)} ● ›` : 'Desk ›'), needs: needs > 0 }
}

const footerWidth = (labels: Labels) => labels.desk.length

async function isPaneShown($: EngineInterface, id: string = PANE): Promise<boolean> {
  return (await $.ui.panes().catch(() => [])).some(one => one.id === id && one.isShown)
}

let writtenWidth = -1

async function syncFooter($: EngineInterface, width?: number): Promise<void> {
  writtenWidth = width ?? footerWidth(await footerLabels($))
  await writeFooter($, writtenWidth)
}

async function togglePane($: EngineInterface, id: string = PANE): Promise<void> {
  if (await isPaneShown($, id)) {
    await $.ui.close({ id })
  } else {
    await closeOthers($, id)
    await $.ui.open({ id, title: id === PR_PANE ? PR_TITLE : id === DESK_PANE ? DESK_TITLE : TITLE, focus: true, ...LARGEST })
    if (id === DESK_PANE) {
      void refreshDesk($).then(() => syncFooter($))
    }
    if (id === PR_PANE) {
      void refreshStatus($)
    }
  }
  await syncFooter($)
}

async function openFile($: EngineInterface, path: string): Promise<void> {
  await update($, selected, () => path)
  void $.ui.focus({ requestId: PANE, key: BACK }).catch(() => undefined)
}

async function closeFile($: EngineInterface, path: string): Promise<void> {
  await update($, selected, () => null)
  void $.ui.focus({ requestId: PANE, key: `file:${path}` }).catch(() => undefined)
}

const RUN_MARK: Record<Run['status'], string> = { running: '…', done: '✓', failed: '✗' }
const RUN_COLOR: Record<Run['status'], string> = { running: 'subtle', done: 'success', failed: 'error' }

function clip(text: string, width: number): string {
  return text.length > width ? text.slice(0, Math.max(1, width - 1)) + '…' : text
}

function diffSource(edit: FileEdit): string {
  if (typeof edit.diff === 'string' && edit.diff) {
    return edit.diff
  }
  const legacy = ((edit as unknown as { lines?: { kind: string; text: string }[] }).lines ?? []).filter(line => line.kind !== ' ')
  const removed = legacy.filter(line => line.kind === '-').length

  return [`@@ -1,${removed} +1,${legacy.length - removed} @@`, ...legacy.map(line => `${line.kind}${line.text}`)].join('\n')
}

function shortPath(path: string, cwd: string, home = ''): string {
  if (path.startsWith(cwd + '/')) return path.slice(cwd.length + 1)
  return home && path.startsWith(home + '/') ? `~${path.slice(home.length)}` : path
}

function fitPath(path: string, width: number): string {
  if (path.length <= width) return path
  const folders = path.split('/')
  const name = folders.pop()!
  let tail = name
  while (folders.length > 0 && folders.at(-1)!.length + tail.length + 3 <= width) {
    tail = `${folders.pop()}/${tail}`
  }

  return tail.length + 2 <= width ? `…/${tail}` : clip(name, width)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'activity', description: 'Open the Files pane: files Claude changed, click one for its diff' })
    await $.command.register({ name: 'desk', description: 'Open the Issue Desk: projects with their issues, PRs and background agents' })
    void syncFooter($)
    void refreshAgenda($, () => syncFooter($))
    $.clock.every(AGENDA_REFRESH_MS, () => refreshAgenda($, () => syncFooter($)))
    $.clock.every(TICK_MS, () => tickNow($).then(() => syncFooter($)))
    let shape = await layoutShape($)
    $.clock.every(LAYOUT_POLL_MS, async () => {
      const now = await layoutShape($)
      if (now === shape) return
      shape = now
      $.ui.invalidate('ui.render')
    })
    $.clock.every(STATUS_REFRESH_MS, async () => {
      if (await isPaneShown($, PR_PANE)) {
        await refreshStatus($)
      }
    })
    $.clock.every(REFRESH_MS, async () => {
      if (await isPaneShown($, DESK_PANE)) {
        await refreshDesk($)
      }
    })
    await startSessions($)
    if (e.isInteractive) {
      void isPaneShown($, DESK_PANE).then(isShown => refreshDesk($, !isShown)).then(() => syncFooter($))
    }
    void loadLinkHost($)

    return next(e)
  })

  on('command.run', { command: 'activity' }, async $ => {
    await closeOthers($, PANE)
    await $.ui.open({ id: PANE, title: TITLE, ...LARGEST })
    await syncFooter($)

    return { text: 'Files pane opened.' }
  })

  on('command.run', { command: 'desk' }, async $ => {
    await togglePane($, DESK_PANE)

    return { text: 'Issue Desk toggled.' }
  })

  on('ui.render', { component: 'Pane', requestId: DESK_PANE }, ($, e) => deskPane($, e))
  on('ui.scroll', { component: 'Pane', requestId: DESK_PANE }, ($, e, next) => chatScroll($, e, inner => pageScroll($, inner, next)))
  on('ui.press', { plugin: 'activity-pane' }, ($, e, next) => disarm($, e, next))

  on('ui.open', async ($, e, next) => {
    const opened = await next(e)
    await yieldToOtherPane($, e.id)

    return opened
  }).catch(($, e, next) => next(e))

  on('ui.close', async ($, e, next) => {
    const closed = await next(e)
    await popupClosed($, e.id)
    if (e.id === PANE || e.id === PR_PANE || e.id === DESK_PANE) {
      await syncFooter($)
    }

    return closed
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e, next) => {
    const ran = await next(e)
    if (e.tool === 'Bash' && ran.deny === undefined) {
      const command = `${e.command}\n${await scriptText($, e.command)}`
      const created = createdPrText(command, ran.text ?? '')
      await notePrs($, created)
      if (findPrs(created).length > 0) {
        void refreshStatus($)
      } else if (PUSH.test(command)) {
        void notePushedBranch($, e.command)
      }
      await syncFooter($)
    }
    const input = e as unknown as Record<string, unknown>
    const path = input.file_path ?? input.notebook_path
    if (EDIT_TOOLS.includes(e.tool) && typeof path === 'string' && ran.deny === undefined && ran.isError !== true) {
      const edit: FileEdit = { id: e.tool_use_id, path, tool: e.tool, diff: await buildDiff($, e.tool, path, input) }
      await update($, edits, list => [...list, edit].slice(-KEEP))
      await syncFooter($)
    }

    return ran
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal') {
      return next(e)
    }
    const blocks = parseBlocks(e.props.text)
    const isPlain = blocks.every(block => block.kind === 'markdown')
    if (isPlain && !e.props.isFirstOfReply) {
      return next(e)
    }
    const { Box, Button, Markdown, Text } = $.ui.resolve(e)
    const allRuns = await read($, runs)
    const allDrawings = await read($, drawings)
    const width = Math.max(20, (e.viewport?.columns ?? 80) - 6)

    const copyButtons = (i: number, drawn: string | null, source: string, what: string) => (
      <Box flexDirection="row" gap={2}>
        {drawn !== null && <Button key={`copy:${i}`} plain hover={hover(`${e.requestId}:copy:${i}`, 'claude')} label="⧉ Copy" onPress={() => copy($, drawn, e.surface)} />}
        <Button key={`copy-src:${i}`} plain hover={hover(`${e.requestId}:copy-src:${i}`, 'claude')} label={`⧉ Copy ${what}`} onPress={() => copy($, source, e.surface)} />
      </Box>
    )

    const draw = (block: Block, i: number) => {
      if (block.kind === 'markdown') {
        return <Markdown text={block.text} />
      }

      if (block.kind === 'shell') {
        const id = `${e.requestId}:${i}`
        const run = allRuns[id]

        return (
          <Box flexDirection="column" marginBottom={1}>
            <Markdown text={block.text} />
            <Box flexDirection="row" gap={2}>
              {run ? (
                <Button key={`run:${i}`} plain hover={hover(`${e.requestId}:run:${i}`)} onPress={() => runCommand($, id, block.command)}>
                  <Text color={RUN_COLOR[run.status]}>{RUN_MARK[run.status]}</Text> Run again
                </Button>
              ) : (
                <Button key={`run:${i}`} plain hover={hover(`${e.requestId}:run:${i}`)} onPress={() => runCommand($, id, block.command)}>
                  <Text color="suggestion">▶ Run</Text>
                </Button>
              )}
              {!run && (
                <Button key={`run-send:${i}`} plain hover={hover(`${e.requestId}:run-send:${i}`)} onPress={() => runCommand($, id, block.command, true)}>
                  <Text color="suggestion">▶ Run → Claude</Text>
                </Button>
              )}
              {run && run.status !== 'running' && (
                <Button key={`send:${i}`} plain hover={hover(`${e.requestId}:send:${i}`)} onPress={() => sendRun($, id, block.command)}>
                  <Text color={run.sent ? 'success' : 'suggestion'}>{run.sent ? '✓ Sent to Claude' : '↑ Send to Claude'}</Text>
                </Button>
              )}
              <Button key={`copy-src:${i}`} plain hover={hover(`${e.requestId}:copy-src:${i}`, 'claude')} onPress={() => copy($, block.command, e.surface)}>
                <Text color="suggestion">⧉ Copy</Text>
              </Button>
            </Box>
            {run &&
              (run.output || 'running…')
                .split('\n')
                .slice(0, OUTPUT_LINES)
                .map(line => (
                  <Text color={run.status === 'failed' ? 'error' : undefined} dimColor={run.status !== 'failed'}>
                    {clip(line, width)}
                  </Text>
                ))}
          </Box>
        )
      }

      if (block.kind === 'quote') {
        return (
          <Box flexDirection="column" marginBottom={1}>
            <Markdown text={block.source} />
            <Button key={`copy-quote:${i}`} plain hover={hover(`${e.requestId}:copy-quote:${i}`, 'claude')} onPress={() => copy($, block.text, e.surface)}>
              <Text color="suggestion">⧉ Copy</Text>
            </Button>
          </Box>
        )
      }

      if (block.kind === 'table') {
        const table = drawTable(block.rows, width)

        return (
          <Box flexDirection="column" marginY={1}>
            {table.lines.map((line, n) => (
              <Text bold={n >= 1 && n <= table.headerLines}>{line}</Text>
            ))}
            {copyButtons(i, table.lines.join('\n'), block.source, 'markdown')}
          </Box>
        )
      }

      const key = `${hash(block.source)}:${width}`
      const drawn = allDrawings[key]
      if (!drawn) {
        void drawMermaid($, key, block.source, width)
      }

      return (
        <Box flexDirection="column" marginY={1}>
          {drawn?.isDrawn ? (
            drawn.text.split('\n').map(line => <Text>{line}</Text>)
          ) : (
            <Box flexDirection="column">
              <Text dimColor>{drawn ? `mermaid-ascii could not draw this: ${drawn.text}` : 'Drawing diagram…'}</Text>
              <Markdown text={`\`\`\`mermaid\n${block.source}\n\`\`\``} />
            </Box>
          )}
          {copyButtons(i, drawn?.isDrawn ? drawn.text : null, block.source, 'mermaid')}
        </Box>
      )
    }

    const body = isPlain ? <Markdown text={e.props.text} /> : <Box flexDirection="column">{blocks.map(draw)}</Box>
    if (!e.props.isFirstOfReply) {
      return body
    }
    const icon = replyIcon(e.props.text)

    return (
      <Box flexDirection="row" marginTop={1}>
        <Box width={2} flexShrink={0}>
          <Text color={icon.color} dimColor={icon.isDim}>
            {icon.glyph}
          </Text>
        </Box>
        <Box flexDirection="column" flexGrow={1}>
          {body}
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'SessionMode' }, async ($, e, next) => {
    if (e.surface !== 'terminal') {
      return next(e)
    }
    const { Box, Button, Text } = $.ui.resolve(e)
    const labels = await footerLabels($)
    const below = await withRowButtons($, e, await next(e))
    const button = (
      <Box flexDirection="row" gap={FOOTER_GAP}>
        <Button key="open-desk" plain hover={hover('open-desk', labels.needs ? 'warning' : undefined)} onPress={() => togglePane($, DESK_PANE)}>
          <Text color={labels.needs ? 'warning' : undefined}>{labels.desk}</Text>
        </Button>
      </Box>
    )
    const label = { length: footerWidth(labels) }
    if (label.length !== writtenWidth) void syncFooter($, label.length)
    const slot = await footerSlot($, 'activity')
    const columns = e.viewport?.columns

    if (slot === undefined || columns === undefined) {
      return (
        <Box flexDirection="row" gap={1}>
          {below}
          {button}
        </Box>
      )
    }
    return (
      <Box>
        {below}
        {hasAnchor(below) ? [] : [<Box key={ANCHOR} width={1} height={1} />]}
        <Box position="absolute" top={slot.top} left={slotLeft(slot, columns, e.props.modes)} width={label.length}>
          {button}
        </Box>
      </Box>
    )
  })

  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    const chars = [...e.props.hint.replace(SHORTCUT_HINT, '').replace(PR_PILL, '')]
    const mode = (await $.state.get({ plugin: 'engine', key: 'mode' }).catch(() => undefined))?.value
    const room = (e.viewport?.columns ?? Infinity) - HINT_RESERVE - modeLabelWidth(mode)
    const hint = chars.length > room ? `${chars.slice(0, Math.max(0, room - 1)).join('')}…` : chars.join('')

    return e.surface === 'terminal' && hint !== '' ? next({ ...e, props: { ...e.props, hint } }) : next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => titled($.ui.resolve(e), TITLE, e.props.bodyColumns, await (async () => {
    const { Box, Code, Text, Button } = $.ui.resolve(e)
    const list = await read($, edits)
    const path = await read($, selected)
    const cwd = await $.session.cwd()
    const home = (await $.env.get('HOME').catch(() => undefined)) ?? ''
    const width = Math.max(20, e.props?.bodyColumns ?? (e.viewport?.columns ?? 64) - 4)
    const rows = Math.max(6, (e.viewport?.rows ?? 24) - 4)

    const forFile = path === null ? [] : list.filter(one => one.path === path)
    if (path !== null && forFile.length > 0) {
      return (
        <Box flexDirection="column">
          <Button key={BACK} plain hotkey="b" label="‹ Back" onPress={() => closeFile($, path)} />
          <Box marginY={1}>
            <Text bold>{fitPath(shortPath(path, cwd, home), width)}</Text>
          </Box>
          {forFile.map((one, i) => (
            <Box flexDirection="column" marginBottom={1}>
              <Text dimColor>{`${one.tool} ${i + 1}/${forFile.length}`}</Text>
              <Code format="diff" path={path} source={diffSource(one)} />
            </Box>
          ))}
        </Box>
      )
    }

    if (list.length === 0) {
      return <Text dimColor>No files changed yet.</Text>
    }

    const files = [...new Set(list.map(one => one.path).reverse())]
    const fileRows = Math.max(1, rows - 1)
    const fileCounts = files.slice(0, fileRows).map(file => {
      const counts = list
        .filter(one => one.path === file)
        .map(one => lineCounts(diffSource(one)))
        .reduce((sum, one) => ({ added: sum.added + one.added, removed: sum.removed + one.removed }), { added: 0, removed: 0 })

      return { file, added: `+${counts.added}`, removed: `-${counts.removed}` }
    })
    const addedWidth = Math.max(0, ...fileCounts.map(one => one.added.length))
    const removedWidth = Math.max(0, ...fileCounts.map(one => one.removed.length))
    const pathRoom = Math.max(8, width - addedWidth - removedWidth - 5)

    return (
      <Box flexDirection="column">
        {fileCounts.map(({ file, added, removed }) => (
          <Button key={`file:${file}`} plain hover={hover(`file:${file}`)} onPress={() => openFile($, file)}>
            {fitPath(shortPath(file, cwd, home), pathRoom).padEnd(pathRoom)}{'  '}
            <Text color="success">{added.padStart(addedWidth)}</Text> <Text color="error">{removed.padEnd(removedWidth)}</Text> ›
          </Button>
        ))}
      </Box>
    )
  })()))

  on('ui.render', { component: 'Pane', requestId: PR_PANE }, async ($, e) => titled($.ui.resolve(e), PR_TITLE, e.props.bodyColumns, await (async () => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const pulls = await read($, prs)
    const statuses = await read($, prStatus)
    const host = await read($, linkHost)
    const isMultiRepo = new Set(pulls.map(prKey).map(key => key.split('#')[0])).size > 1
    const width = Math.max(20, e.props?.bodyColumns ?? (e.viewport?.columns ?? 64) - 4)

    if (pulls.length === 0) {
      return <Text dimColor>No PRs in this session yet.</Text>
    }

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={2}>
          <Text dimColor>links</Text>
          {(['graphite', 'github'] as const).map(one => (
            <Button key={`host:${one}`} plain hover={hover(`host:${one}`)} onPress={() => setLinkHost($, one)}>
              {one === host ? <Text bold color="claude">{`[${one}]`}</Text> : one}
            </Button>
          ))}
          <Box flexGrow={1} />
          <Button key="pr-copy-all" plain hover={hover('pr-copy-all', 'claude')} label={pulls.length === 1 ? '⧉ Copy link' : '⧉ Copy all'} onPress={() => copy($, pulls.map(pr => prLink(pr, host)).join('\n'), e.surface)} />
        </Box>
        {pulls.map(pr => {
          const status = statuses[prKey(pr)]
          const scope = `pr:${prKey(pr)}`
          const copyOne = <Button key={`copy:${prKey(pr)}`} plain hover={hover(`copy:${prKey(pr)}`, 'claude')} label="⧉" onPress={() => copy($, prLink(pr, host), e.surface)} />
          if (!status) {
            return (
              <Box flexDirection="row" gap={1}>
                <Button key={scope} plain hover={hover(scope)} label={clip(`${pr.owner}/${pr.repo}#${pr.number}`, width - 3)} onPress={() => openUrl($, prLink(pr, host))} />
                <Box flexGrow={1} />
                {copyOne}
              </Box>
            )
          }
          const parts = statusParts(status)
          const room = width - parts.reduce((sum, part) => sum + part.text.length + 1, 0) - 3
          const name = `${isMultiRepo ? pr.repo : ''}#${pr.number} ${status.title}`

          return (
            <Box flexDirection="row" gap={1}>
              <Button key={scope} plain hover={hover(scope, statusColor(status))} label={clip(name, Math.max(8, room))} onPress={() => openUrl($, prLink(pr, host))} />
              {parts.map(part => (
                <Text color={part.color}>{part.text}</Text>
              ))}
              <Box flexGrow={1} />
              {copyOne}
            </Box>
          )
        })}
      </Box>
    )
  })()))

  sessions(on)
  chatReport(on)
}
