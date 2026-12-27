/**
 * The help pages, shown in the Help window (`src/help/pages.ts`) and read by a chat
 * assistant. Inlined into the chat server so its help works while the app is closed. The README is the manual:
 * each chapter is a page, minus the ones for developers (`manual.ts`).
 */
import readme from '../../README.md?raw'
import assistantGuide from '../../doc/help/chat-assistant.md?raw'
import interfaceGuide from '../../doc/help/interface.md?raw'
import quickStart from '../../doc/help/quick-start.md?raw'
import type { Guide } from './docsSearch'
import { readmeChapters } from './manual'

export const guides: Guide[] = [
  { id: 'chat-assistant-guide', title: 'Helping someone use LLM Aggregator', text: assistantGuide },
  { id: 'quick-start', title: 'Quick start', text: quickStart },
  { id: 'interface', title: 'The window and its controls', text: interfaceGuide },
  ...readmeChapters(readme),
]
