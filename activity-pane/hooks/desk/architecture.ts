import type { EngineInterface } from 'claude-code'

import { pathExists } from './agents'
import { expandHome, homeDir } from './config'
import type { ArchState, DeskPr, DeskRepo } from './types'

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

async function needsModel($: EngineInterface, folder: string, main: string, number: number): Promise<boolean> {
  try {
    const entry = (await $.fs.list(`${folder}/history/merged`)).find(one => one.name.endsWith(`-pr${number}.json`))
    if (!entry) return false
    const files = (JSON.parse(await readText($, `${folder}/history/merged/${entry.name}`)).files ?? []) as unknown[]
    const ran = await $.process.run(['bun', expandHome(ARCH_TOOL, await homeDir($)), 'check'], { cwd: main, timeoutMs: CHECK_TIMEOUT_MS })
    // shortcut: skip the model state when check fails; it lists files as plain text, upgrade when check gets a JSON mode
    return ran.exitCode === 0 && files.some(file => typeof file === 'string' && ran.stdout.includes(file))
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
    const state = await stateOf($, repo, pr, lines, syncedSha)
    states[pr.number] = state === 'changed' && (await needsModel($, folder, main, pr.number)) ? 'model' : state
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

function launchArgv(launch: string[], name: string, prompt: string): string[] {
  return ['claude', '--bg', '-n', name, ...launch, prompt]
}

export const syncArgv = (launch: string[], repoName: string): string[] => launchArgv(launch, `arch · ${repoName} sync`, '/h-architecture sync, then publish')

export const reviewArgv = (launch: string[], pr: DeskPr): string[] => launchArgv(launch, `review · #${pr.number}`, `/code-review https://github.com/${pr.repo}/pull/${pr.number}`)

export const approveArgv = (pr: DeskPr): string[] => ['gh', 'pr', 'review', String(pr.number), '-R', pr.repo, '--approve']
