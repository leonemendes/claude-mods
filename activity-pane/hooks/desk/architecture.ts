import type { EngineInterface } from 'claude-code'

import { pathExists } from './agents'
import { expandHome, homeDir } from './config'
import type { ArchState, DeskPr, DeskRepo, NoteKind } from './types'
import { deskName } from './ui'

const GIT_TIMEOUT_MS = 20_000
const CHECK_TIMEOUT_MS = 60_000
const ARCH_TOOL = '~/.claude/skills/h-architecture/tools/arch.ts'
const ARTIFACT_FILE = '~/.claude/skills/h-architecture/customizations/artifact.json'

async function git($: EngineInterface, repo: DeskRepo, args: string[]): Promise<{ exitCode: number; stdout: string }> {
  try {
    const ran = await $.process.run(['git', '-C', repo.path, ...args], { timeoutMs: GIT_TIMEOUT_MS })

    return { exitCode: ran.exitCode, stdout: ran.stdout }
  } catch {
    return { exitCode: 1, stdout: '' }
  }
}

export async function mainCheckout($: EngineInterface, repo: DeskRepo): Promise<string | null> {
  const common = await git($, repo, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const path = common.stdout.trim().replace(/\/\.git\/?$/, '')

  return common.exitCode === 0 && path.startsWith('/') ? path : null
}

export async function archFolder($: EngineInterface, repo: DeskRepo): Promise<string | null> {
  const main = await mainCheckout($, repo)
  if (main === null) return null
  const folder = `${await homeDir($)}/.h-architecture/${main.split('/').filter(Boolean).at(-1)}`

  return (await pathExists($, folder)) ? folder : null
}

async function readText($: EngineInterface, path: string): Promise<string> {
  return $.fs.read(path).catch(() => '')
}

async function checkOutput($: EngineInterface, main: string): Promise<string> {
  try {
    const ran = await $.process.run(['bun', expandHome(ARCH_TOOL, await homeDir($)), 'check'], { cwd: main, timeoutMs: CHECK_TIMEOUT_MS })
    // shortcut: skip the model state when check fails; it lists files as plain text, upgrade when check gets a JSON mode
    return ran.exitCode === 0 ? ran.stdout : ''
  } catch {
    return ''
  }
}

async function needsModel($: EngineInterface, folder: string, check: string, number: number): Promise<boolean> {
  try {
    const entry = (await $.fs.list(`${folder}/history/merged`)).find(one => one.name.endsWith(`-pr${number}.json`))
    if (!entry) return false
    const files = (JSON.parse(await readText($, `${folder}/history/merged/${entry.name}`)).files ?? []) as unknown[]

    return files.some(file => typeof file === 'string' && check.includes(file))
  } catch {
    return false
  }
}

async function stateOf($: EngineInterface, repo: DeskRepo, pr: DeskPr, lines: string[], syncedSha: string): Promise<ArchState> {
  const line = lines.find(one => new RegExp(`#${pr.number}(?!\\d)`).test(one))
  if (line !== undefined) return /\bARCH\b/.test(line) ? 'changed' : 'none'
  if (syncedSha === '' || pr.mergeCommit === undefined) return 'unsynced'

  return (await git($, repo, ['merge-base', '--is-ancestor', pr.mergeCommit, syncedSha])).exitCode === 0 ? 'none' : 'unsynced'
}

export async function archStates($: EngineInterface, repo: DeskRepo, prs: DeskPr[]): Promise<Record<number, ArchState> | null> {
  const folder = await archFolder($, repo)
  const main = await mainCheckout($, repo)
  if (folder === null || main === null) return null
  const lines = (await readText($, `${folder}/history/log.md`)).split('\n')
  let syncedSha = ''
  try {
    syncedSha = String(JSON.parse(await readText($, `${folder}/state.json`)).syncedSha ?? '')
  } catch {
    syncedSha = ''
  }
  const states: Record<number, ArchState> = {}
  for (const pr of prs) {
    states[pr.number] = await stateOf($, repo, pr, lines, syncedSha)
  }
  if (Object.values(states).includes('changed')) {
    const check = await checkOutput($, main)
    for (const pr of prs) {
      if (states[pr.number] === 'changed' && check !== '' && (await needsModel($, folder, check, pr.number))) states[pr.number] = 'model'
    }
  }

  return states
}

export async function mapUrl($: EngineInterface): Promise<string | null> {
  try {
    return String(JSON.parse(await $.fs.read(expandHome(ARTIFACT_FILE, await homeDir($)))).url ?? '') || null
  } catch {
    return null
  }
}

export function launchArgv(launch: string[], name: string, prompt: string): string[] {
  return ['claude', '--bg', '-n', deskName(name), ...launch, prompt]
}

export const syncArgv = (launch: string[], repoName: string): string[] => launchArgv(launch, `arch · ${repoName} sync`, '/h-architecture sync, then publish')
export const initArgv = (launch: string[], repoName: string): string[] => launchArgv(launch, `arch · ${repoName} init`, '/h-architecture init, then publish')

export const reviewName = (pr: DeskPr): string => `review · ${pr.repo.split('/')[1] ?? pr.repo}#${pr.number}`

const TAGS = /^(?:[a-z]+ · )+/
const REVIEW_TARGET = /^[\w.-]+#\d+$/

export const reviewTarget = (name: string): string => name.replace(TAGS, '')
export const isReview = (name: string): boolean => REVIEW_TARGET.test(reviewTarget(name))
export const findReviewer = <A extends { name: string }>(agents: A[], pr: DeskPr): A | undefined => agents.find(one => reviewTarget(one.name) === reviewTarget(reviewName(pr)))

export const reviewArgv = (launch: string[], pr: DeskPr, note = '', draft = ''): string[] =>
  launchArgv(launch, reviewName(pr), `/code-review https://github.com/${pr.repo}/pull/${pr.number}${note.trim() === '' ? '' : `\n\nNote from the user for this review: ${note.trim()}`}${draft === '' ? '' : `\n\n${draft}`}`)

export const approveArgs = (pr: DeskPr): string[] => ['pr', 'review', String(pr.number), '-R', pr.repo, '--approve']
export const mergeArgs = (pr: DeskPr): string[] => ['pr', 'merge', String(pr.number), '-R', pr.repo, '--squash']
export const noteArgs = (kind: NoteKind, pr: DeskPr, text: string): string[] =>
  kind === 'request' ? ['pr', 'review', String(pr.number), '-R', pr.repo, '--request-changes', '--body', text] : ['pr', 'comment', String(pr.number), '-R', pr.repo, '--body', text]
