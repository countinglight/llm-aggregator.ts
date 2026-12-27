/** Turns the README into help pages for the chat assistant. Pure: also used by the Vite configs. */
import type { Guide } from '../../../shared/assistant/docsSearch'

const NOT_FOR_USERS = new Set([
  'Table of Contents',
  'High-Level Architecture',
  'Data Flow: From UI to Disk',
  'Build, Test, and Script Reference',
  'Bumping up version',
  'UI Testing Guide (Playwright)',
  'Debugging in VS Code',
  'Building Native Installers',
  'Project Structure',
  'Technology Stack',
  'Generative AI Usage',
  'Contributing',
  'Credits', // personal contact details, which a chat app would send to its provider
])

const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/** Cuts the README at its `##` headings, ignoring ones inside code blocks, and keeps the user chapters. */
export function readmeChapters(markdown: string): Guide[] {
  const guides: Guide[] = []
  let current: { title: string; lines: string[] } | null = null
  let fence = ''
  const flush = () => {
    if (current && !NOT_FOR_USERS.has(current.title)) {
      guides.push({ id: slug(current.title), title: current.title, text: current.lines.join('\n').trim() })
    }
  }
  for (const line of markdown.split('\n')) {
    const mark = /^\s*(`{3,})/.exec(line)?.[1]
    // A longer fence can hold shorter ones, as the file-format examples do.
    if (mark && !fence) fence = mark
    else if (mark && mark.length >= fence.length && line.trim() === mark) fence = ''
    const heading = fence ? null : /^## (.+)$/.exec(line)
    if (heading) {
      flush()
      current = { title: heading[1].trim(), lines: [] }
    }
    current?.lines.push(line)
  }
  flush()
  return guides
}

/** The README with only its user chapters. */
export const userManual = (markdown: string): string =>
  readmeChapters(markdown)
    .map((chapter) => chapter.text)
    .join('\n\n')

/**
 * Vite plugin: cuts the README before it is inlined, so the other chapters are
 * not even in the file that chat apps receive.
 */
export function userManualPlugin() {
  return {
    name: 'user-manual',
    enforce: 'post' as const,
    transform(code: string, id: string) {
      if (!id.endsWith('/README.md?raw')) return null
      const markdown = JSON.parse(code.replace(/^export default /, '').replace(/;?\s*$/, '')) as string
      return { code: `export default ${JSON.stringify(userManual(markdown))}`, map: null }
    },
  }
}
