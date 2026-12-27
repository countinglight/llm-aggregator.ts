/**
 * The pages of the Help window. Same sources as the chat assistant's help
 * (`shared/assistant/guides.ts`), minus the pages that are not for a person
 * using the app, plus the keyboard shortcuts of this platform.
 */
import { acceleratorRows, type ChordStyle } from '../../shared/accelerators'
import type { Guide } from '../../shared/assistant/docsSearch'
import { guides } from '../../shared/assistant/guides'

export interface HelpGroup {
  label: string
  pages: Guide[]
}

const BASICS = ['quick-start', 'interface']
/** Written for the chat assistant or for developers, or replaced below. */
const LEFT_OUT = ['chat-assistant-guide', 'design-goals', 'getting-started', 'license', 'keyboard-shortcuts']

/**
 * Prepares a page for the window: no title line (the window shows it), no
 * comments, no trailing rule, and links to other parts of the source files
 * become plain text because they lead nowhere here.
 */
export function cleanPage(markdown: string): string {
  return markdown
    .replace(/^\s*#{1,2} .+\n/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(?<!!)\[([^\]]+)\]\((?!https?:|mailto:)[^)]*\)/g, '$1')
    .replace(/\n-{3,}\s*$/, '')
    .trim()
}

function shortcutsPage(style: ChordStyle): Guide {
  const mod = style === 'mac' ? 'Cmd' : 'Ctrl'
  const rows = acceleratorRows(style).map((row) => `| \`${row.keys}\` | ${row.description} | ${row.context} |`)
  return {
    id: 'keyboard-shortcuts',
    title: 'Keyboard shortcuts',
    text: [
      '| Shortcut | Action | Where |',
      '|---|---|---|',
      ...rows,
      '',
      `\`${mod}+Plus\`, \`${mod}+Minus\` and \`${mod}+0\` zoom the whole window. The **Zoom Content** commands in the **View** menu change only the size of the open Q&A.`,
    ].join('\n'),
  }
}

export function helpGroups(style: ChordStyle): HelpGroup[] {
  const pages = guides.map((guide) => ({ ...guide, text: cleanPage(guide.text) }))
  return [
    {
      label: 'Basics',
      pages: [...pages.filter((page) => BASICS.includes(page.id)), shortcutsPage(style)],
    },
    {
      label: 'Manual',
      pages: pages.filter((page) => !BASICS.includes(page.id) && !LEFT_OUT.includes(page.id)),
    },
  ]
}
