import type { EngineInterface } from 'claude-code'

import { launchArgv } from './architecture'
import { expandHome, homeDir } from './config'
import { SECTIONS, SECTION_HINT, knowledgePath } from './knowledge'
import { MANAGER_FILE } from './manager'
import { run } from './pr-actions'
import { withBusy } from './state'
import type { DeskProject, LinkedAgent, ManagerSummary } from './types'

export const managerChatName = (project: string): string => `manager · ${project}`

export const findManagerChat = (agents: LinkedAgent[], project: string): LinkedAgent | undefined =>
  agents.find(one => one.name === managerChatName(project) || one.name.endsWith(` · ${managerChatName(project)}`))

export function managerChatPrompt(project: DeskProject, summary: ManagerSummary | null, knowledgeFile: string, managerFile: string): string {
  const repos = project.repos.map(repo => `${repo.slug} at ${repo.path}`).join(', ') || 'none'
  const sections = SECTIONS.map(title => `## ${title} (${SECTION_HINT[title]})`).join(', ')

  return [
    `You are the manager of the software project ${project.name}. Repos: ${repos}. Linear projects: ${project.linear.join(', ') || 'none'}.`,
    'Talk with the user about the project: what to do next, what is stuck, what to decide. Plan and answer; do not edit code, open PRs or post to GitHub, Linear or Slack unless the user asks.',
    `Your last summary: ${summary ? JSON.stringify(summary) : 'none yet'}.`,
    `The state behind it (issues, PRs, reviews, agent chats) is the "${project.name}" entry, field "pack", of ${managerFile}. Read it when a question needs detail; use gh and the Linear connector for anything newer.`,
    `The user's knowledge on this project is ${knowledgeFile}, a markdown file with the sections ${sections}; comments are "- <ref> · <text>" lines. Before you suggest work, read Focus, Decisions and Not doing and follow them; never suggest work under Not doing. Read the other sections only when a question needs them.`,
    'When the user agrees on a decision, a rule or a fact worth keeping, add one "- " line under the right section of that file. Never write secrets there.',
    'Start with one short line saying you are ready, then wait for the user.',
  ].join('\n\n')
}

export async function startManagerChat($: EngineInterface, launch: string[], project: DeskProject, summary: ManagerSummary | null) {
  return withBusy($, 'manager-chat', async () => {
    const home = await homeDir($)
    const prompt = managerChatPrompt(project, summary, await knowledgePath($, project.name), expandHome(MANAGER_FILE, home))
    await run($, launchArgv(launch, managerChatName(project.name), prompt), home, `Started manager · ${project.name}`)
  })
}
