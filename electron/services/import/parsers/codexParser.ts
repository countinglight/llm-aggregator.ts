/**
 * import/parsers/codexParser.ts
 * Pure: a chat shared from Codex / the ChatGPT desktop app → ParsedConversation.
 *
 * These links (`chatgpt.com/s/cx_<32 hex>`) are unrelated to `chatgpt.com/share/…`:
 * the payload is a list of `turns`, each a list of typed `items`, with no message
 * ids, no times and no model name.
 *
 * What is kept mirrors what the share page shows unfolded: the question, the final
 * answer and the pictures. Progress notes (`phase: "commentary"`) and reasoning
 * summaries are skipped, and changed files are listed by path without their diffs.
 */

import type { ParsedConversation, ParsedMessage } from '../types'

/* eslint-disable @typescript-eslint/no-explicit-any */

const SHARED_THREADS = 'https://chatgpt.com/backend-api/wham/shared_threads'
const ASSET = /codex:shared-asset\/([A-Za-z0-9][\w.-]{0,127})/g
const MISSING_IMAGE = /!?\[([^[\]\n]*)\]\(codex:shared-image-unavailable\)/g
const FILE_CITATION = /:codex-file-citation\{([^{}\n]*)\}/g
const INLINE_VIEW = /::codex-(?:inline|live)-vis\{([^{}\n]*)\}/g
/** The server puts this in a turn of its own when it cut file changes to fit its size limit. */
const OMISSION_MARKER = '[codex-shared-snapshot-omissions-v1]: #'
/** Codex puts attached context (open files, selections) above this heading in the user's text. */
const REQUEST_HEADING = /^## My request(?: for Codex)?:/gm
/** Item types that are left out on purpose, without a warning. */
const SKIPPED = new Set(['reasoning'])

export function codexShareEndpoint(shareId: string): string {
  return `${SHARED_THREADS}/${shareId}`
}

function attribute(attributes: string, ...names: string[]): string {
  for (const name of names) {
    const value = attributes.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1]
    if (value) return value
  }
  return ''
}

export function parseCodexShare(json: any, url: string, shareId: string): ParsedConversation {
  const turns: any[] = Array.isArray(json?.turns) ? json.turns : []
  const messages: ParsedMessage[] = []
  const unknownTypes = new Set<string>()
  let changesListed = false
  let changesOmitted = Number(json?.omittedFileChangeCount) > 0
  let viewsDropped = false

  const cleanText = (raw: unknown): string => {
    if (typeof raw !== 'string') return ''
    return raw
      .replace(INLINE_VIEW, (_m, attrs: string) => {
        viewsDropped = true
        return `*[${attribute(attrs, 'title', 'file') || 'Interactive view'}: shown only on the share page]*`
      })
      .replace(FILE_CITATION, (_m, attrs: string) => {
        const path = attribute(attrs, 'path', 'file')
        return path ? `\`${path}\`` : ''
      })
      .replace(MISSING_IMAGE, (_m, alt: string) => `*[${alt || 'Image'}: not included in the share]*`)
      .replace(ASSET, (_m, asset: string) => `${codexShareEndpoint(shareId)}/assets/${asset}`)
      .trim()
  }

  const image = (label: string, address: unknown): string => cleanText(`![${label}](${String(address)})`)

  const questionText = (item: any): string => {
    const content: any[] = Array.isArray(item.content) ? item.content : []
    const text = content
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join('\n')
    const request = text.split(REQUEST_HEADING).pop() ?? ''
    const images = content.filter((part) => part?.type === 'image').map((part) => image('Attached image', part.url))
    return [cleanText(request), ...images].filter(Boolean).join('\n\n')
  }

  /** One answer from the run of non-user items that follows a question. */
  const answerText = (items: any[]): string => {
    const said = items.filter((item) => item?.type === 'agentMessage')
    const final = said.filter((item) => item.phase !== 'commentary')
    // An interrupted turn has progress notes only; they are then all the answer there is.
    const blocks = (final.length > 0 ? final : said).map((item) => cleanText(item.text))
    const paths = new Set<string>()
    for (const item of items) {
      if (item?.type === 'imageGeneration') blocks.push(image('Generated image', item.result))
      else if (item?.type === 'imageView') blocks.push(image('Viewed image', item.url))
      else if (item?.type === 'fileChange') {
        for (const change of Array.isArray(item.changes) ? item.changes : []) {
          paths.add(typeof change?.path === 'string' && change.path ? change.path : '(unnamed file)')
        }
      } else if (item?.type !== 'agentMessage' && !SKIPPED.has(item?.type)) {
        unknownTypes.add(String(item?.type))
      }
    }
    if (paths.size > 0) {
      changesListed = true
      blocks.push(`**Files changed:**\n\n${[...paths].map((path) => `- \`${path}\``).join('\n')}`)
    }
    return blocks.filter(Boolean).join('\n\n')
  }

  turns.forEach((turn, turnIndex) => {
    const items: any[] = Array.isArray(turn?.items) ? turn.items : []
    if (items.length === 1 && typeof items[0]?.text === 'string' && items[0].text.startsWith(OMISSION_MARKER)) {
      changesOmitted = true
      return
    }

    let run: any[] = []
    let runStart = 0
    // A shared snapshot never changes, so a position in it is a stable message id.
    const push = (role: ParsedMessage['role'], text: string, itemIndex: number): void => {
      if (text) messages.push({ role, text, id: `${turnIndex}-${itemIndex}` })
    }
    const flush = (): void => {
      if (run.length > 0) push('assistant', answerText(run), runStart)
      run = []
    }
    items.forEach((item, itemIndex) => {
      if (item?.type === 'userMessage') {
        flush()
        push('user', questionText(item), itemIndex)
      } else {
        if (run.length === 0) runStart = itemIndex
        run.push(item)
      }
    })
    flush()
  })

  const warnings: string[] = []
  if (changesListed) warnings.push('File changes were imported as a list of file names, without the diffs.')
  if (changesOmitted) warnings.push('ChatGPT left some file changes out of this share because the chat was too large.')
  if (viewsDropped) warnings.push('Interactive views were not imported; they exist only on the share page.')
  if (unknownTypes.size > 0) {
    warnings.push(`Some content was skipped because its type is not recognized: ${[...unknownTypes].join(', ')}.`)
  }

  return {
    provider: 'chatgpt',
    url,
    title: typeof json?.title === 'string' ? json.title.trim() : '',
    model: 'Codex',
    messages,
    warnings,
    sourceId: shareId,
  }
}
