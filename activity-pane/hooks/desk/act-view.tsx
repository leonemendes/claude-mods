import type { EngineInterface } from 'claude-code'

import { hover, loadAgents } from '../sessions'

import { act, actArgv, actPrompt } from './agents'
import { homeDir } from './config'
import type { Row } from './model'
import { slashList } from './slash'
import { setDesk, withBusy } from './state'
import { launchFor } from './ui'
import type { DeskContext } from './ui'
import type { DeskIssue, DeskRepo } from './types'

function start($: EngineInterface, launch: string[], issue: DeskIssue, repo: DeskRepo, prompt: string) {
  return withBusy($, 'act', () => startNow($, launch, issue, repo, prompt))
}

async function startNow($: EngineInterface, launch: string[], issue: DeskIssue, repo: DeskRepo, prompt: string): Promise<void> {
  if (prompt.trim() === '') {
    $.ui.toast('The prompt is empty')
    return
  }
  try {
    await act($, actArgv(launch, issue, repo, prompt), repo, await homeDir($))
    $.ui.toast(`Started code · ${issue.key}`)
    await setDesk($, { confirm: null, draft: null })
    await loadAgents($, true)
  } catch (error) {
    $.ui.toast(`Could not start: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export function actView($: EngineInterface, ctx: DeskContext, row: Row) {
  const { Box, Button, Input, Text } = ctx.ui
  const { issue } = row
  const repos = ctx.project.repos
  const repo = repos[ctx.state.repo] ?? repos[0]
  const draft = ctx.state.draft?.key === issue.key ? ctx.state.draft.text : undefined
  const prompt = draft ?? (repo === undefined ? '' : actPrompt(issue, repo))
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
            <Text dimColor>{draft === undefined ? 'Prompt · edit it before you start' : 'Prompt · edited'}</Text>
            {slashList(ctx, 'act-prompt', prompt, text => setDesk($, { draft: { key: issue.key, text } }))}
            <Input
              key="act-prompt"
              rows={6}
              value={prompt}
              submitLabel="start agent"
              onInput={value => setDesk($, { draft: { key: issue.key, text: value } })}
              onSubmit={value => (ctx.isRepoFound ? start($, launchFor(ctx, 'act'), issue, repo, value) : undefined)}
            />            {draft !== undefined && <Button key="act-reset" plain hover={hover('act-reset')} label="reset to the default prompt" onPress={() => setDesk($, { draft: null })} />}
          </Box>
        </Box>
      )}
      {isOther && <Text color="warning">not assigned to you</Text>}
      <Box flexDirection="row" gap={2} marginTop={1}>
        {repo !== undefined && ctx.isRepoFound && <Button key="act-go" plain hotkey="y" hover={hover('act-go', 'success')} label="start agent" onPress={() => start($, launchFor(ctx, 'act'), issue, repo, prompt)} />}
        <Button key="act-cancel" plain hover={hover('act-cancel')} label="cancel" onPress={() => setDesk($, { confirm: null, draft: null })} />
      </Box>
    </Box>
  )
}
