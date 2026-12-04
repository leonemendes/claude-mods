import type { EngineInterface } from 'claude-code'

import { openUrl } from '../prs'

import { addLine, addNote, knowledgePath, readKnowledge, setComment, setFocus, withSection, writeKnowledge } from './knowledge'
import type { Section } from './knowledge'
import { dropLearned, runManagerNow } from './manager'
import { setData, setDesk } from './state'

export const FOCUS_REF = 'focus'
export const SECTION_REF = 'section:'

async function store($: EngineInterface, project: string, text: string) {
  await writeKnowledge($, project, text)
  await setData($, data => ({ ...data, knowledge: { ...data.knowledge, [project]: text } }))
}

export async function saveNote($: EngineInterface, project: string, ref: string, value: string) {
  const text = await readKnowledge($, project)
  await store($, project, ref === FOCUS_REF ? setFocus(text, value) : ref.startsWith(SECTION_REF) ? addLine(text, ref.slice(SECTION_REF.length) as Section, value) : setComment(text, ref, value))
  await setDesk($, { managerNote: null })
  await runManagerNow($, project)
}

export async function acceptLearned($: EngineInterface, project: string, fact: string) {
  await store($, project, addNote(await readKnowledge($, project), fact))
  await dropLearned($, project, fact)
}

export async function openKnowledge($: EngineInterface, project: string) {
  const text = await readKnowledge($, project)
  if (text === '') await store($, project, withSection('', 'Focus', lines => lines))
  await openUrl($, await knowledgePath($, project))
}
