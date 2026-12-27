/**
 * The help pages a chat assistant can read, inlined into the chat server at
 * build time so help works while the app is closed. The README is the manual:
 * each chapter is a page, minus the ones for developers (`manual.ts`).
 */
import readme from '../../../README.md?raw'
import assistantGuide from '../../../doc/help/chat-assistant.md?raw'
import interfaceGuide from '../../../doc/help/interface.md?raw'
import type { Guide } from '../../../shared/assistant/docsSearch'
import { readmeChapters } from './manual'

export const guides: Guide[] = [
  { id: 'chat-assistant-guide', title: 'Helping someone use LLM Aggregator', text: assistantGuide },
  { id: 'interface', title: 'The window and its controls', text: interfaceGuide },
  ...readmeChapters(readme),
]
