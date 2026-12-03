import type { EngineInterface } from 'claude-code'

import { hover, loadAgents } from '../sessions'

import { act, actArgv, actPrompt } from './agents'
import { homeDir } from './config'
import type { Row } from './model'
import { setDesk, withBusy } from './state'
import type { DeskContext } from './ui'
import type { DeskIssue, DeskRepo } from './types'

function start($: EngineInterface, launch: string[], issue: DeskIssue, repo: DeskRepo) {
  return withBusy($, 'act', () => startNow($, launch, issue, repo))
}

async function startNow($: EngineInterface, launch: string[], issue: DeskIssue, repo: DeskRepo): Promise<void> {
  try {
    await act($, actArgv(launch, issue, repo), repo, await homeDir($))
    $.ui.toast(`Started code · ${issue.key}`)
    await setDesk($, { confirm: null })
    await loadAgents($, true)
  } catch (error) {
    $.ui.toast(`Could not start: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export function actView($: EngineInterface, ctx: DeskContext, row: Row) {
  const { Box, Button, Text } = ctx.ui
  const { issue } = row
  const repos = ctx.project.repos
  const repo = repos[ctx.state.repo] ?? repos[0]
  const email = ctx.data.me.email
  const isOther = email !== null && issue.assignee !== null && issue.assignee !== email

  return (
    <Box flexDirection="column">
      <Text bold>{`Start an agent on ${issue.key}`}</Text>
      {repo === undefined ? (
        <Text color="warning">No repo set for this project.</Text>
      ) : (
        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>Repo</Text>
          {repos.map((one, i) => (
            <Button key={`repo:${i}`} plain hover={hover(`repo:${i}`)} onPress={() => setDesk($, { repo: i })}>
              <Text bold={one === repo} color={one === repo ? 'suggestion' : undefined}>{`${one === repo ? '●' : '○'} ${one.slug}  ${one.path}`}</Text>
            </Button>
          ))}
          {!ctx.isRepoFound && <Text color="error">path not found</Text>}
          <Box marginTop={1} flexDirection="column">
            <Text dimColor>Prompt</Text>
            <Text>{actPrompt(issue, repo)}</Text>
          </Box>
        </Box>
      )}
      {isOther && <Text color="warning">not assigned to you</Text>}
      <Box flexDirection="row" gap={2} marginTop={1}>
        {repo !== undefined && ctx.isRepoFound && <Button key="act-go" plain hotkey="y" hover={hover('act-go', 'success')} label="y start agent" onPress={() => start($, ctx.launch, issue, repo)} />}
        <Button key="act-cancel" plain hover={hover('act-cancel')} label="cancel" onPress={() => setDesk($, { confirm: null })} />
      </Box>
    </Box>
  )
}
