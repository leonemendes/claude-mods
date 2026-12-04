import type { EngineInterface } from 'claude-code'

import { expandHome, homeDir } from './config'

export const KNOWLEDGE_DIR = '~/.claude/issue-desk-knowledge'
export const SECTIONS = ['Focus', 'Decisions', 'Not doing', 'Comments', 'Notes', 'Glossary'] as const
export const MAX_KNOWLEDGE = 8_000
const SECRET = /(api[_-]?key|secret|token|passw(or)?d|bearer|private[_-]?key|credential)\s*["']?\s*[:=]|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|xox[abprs]-|eyJ[A-Za-z0-9_-]{20,}\./i
const COMMENT = /^- (\S+) · (.*)$/

export type Section = (typeof SECTIONS)[number]

export const SECTION_HINT: Record<Section, string> = {
  Focus: 'what matters now',
  Decisions: 'settled choices',
  'Not doing': 'ruled out, never suggest',
  Comments: 'your notes on items',
  Notes: 'facts worth keeping',
  Glossary: 'terms and names',
}

export function cleanLines(text: string, max: number, cut: string, keep = 0): string {
  const clean = text
    .split('\n')
    .map(line => (SECRET.test(line) ? `${line.slice(0, keep)}[line removed]` : line))
    .join('\n')

  return clean.length > max ? `${clean.slice(0, max)}\n${cut}` : clean
}

export async function knowledgePath($: EngineInterface, project: string): Promise<string> {
  return `${expandHome(KNOWLEDGE_DIR, await homeDir($))}/${project.replace(/[^A-Za-z0-9._-]+/g, '-')}.md`
}

export async function readKnowledge($: EngineInterface, project: string): Promise<string> {
  try {
    return await $.fs.read(await knowledgePath($, project))
  } catch {
    return ''
  }
}

export async function writeKnowledge($: EngineInterface, project: string, text: string): Promise<void> {
  await $.fs.write(await knowledgePath($, project), text)
}

function parse(text: string): Map<string, string[]> {
  const sections = new Map<string, string[]>(SECTIONS.map(one => [one, []]))
  let current: string | null = null
  for (const line of text.split('\n')) {
    const head = line.match(/^## (.+)$/)
    if (head) {
      current = head[1]!.trim()
      if (!sections.has(current)) sections.set(current, [])
    } else if (current !== null && line.trim() !== '') {
      sections.get(current)!.push(line)
    }
  }

  return sections
}

const render = (sections: Map<string, string[]>): string => `${[...sections].map(([title, lines]) => `## ${title}\n${lines.join('\n')}`).join('\n\n')}\n`

export const sectionOf = (text: string, title: Section): string[] => parse(text).get(title) ?? []

export function withSection(text: string, title: Section, change: (lines: string[]) => string[]): string {
  const sections = parse(text)
  sections.set(title, change(sections.get(title) ?? []))

  return render(sections)
}

export const knowledgeCount = (text: string): number => SECTIONS.reduce((sum, title) => sum + sectionOf(text, title).length, 0)

export const focusOf = (text: string): string => sectionOf(text, 'Focus').join(' ')

export function commentsOf(text: string): Map<string, string> {
  return new Map(sectionOf(text, 'Comments').flatMap(line => (COMMENT.test(line) ? [[line.match(COMMENT)![1]!, line.match(COMMENT)![2]!] as const] : [])))
}

export const setFocus = (text: string, focus: string): string => withSection(text, 'Focus', () => (focus.trim() === '' ? [] : [focus.trim()]))

export const setComment = (text: string, ref: string, comment: string): string =>
  withSection(text, 'Comments', lines => [...lines.filter(line => line.match(COMMENT)?.[1] !== ref), ...(comment.trim() === '' ? [] : [`- ${ref} · ${comment.trim().replace(/\s+/g, ' ')}`])])

export const addLine = (text: string, title: Section, line: string): string => (line.trim() === '' ? text : withSection(text, title, lines => [...lines, `- ${line.trim().replace(/\s+/g, ' ')}`]))

export const addNote = (text: string, note: string): string => addLine(text, 'Notes', note)

export function knowledgeForModel(text: string, refs: Set<string>): string {
  const live = withSection(text, 'Comments', lines => lines.filter(line => refs.has(line.match(COMMENT)?.[1] ?? '')))

  return text.trim() === '' ? '' : cleanLines(live, MAX_KNOWLEDGE, '[knowledge cut at 8 KB]')
}
