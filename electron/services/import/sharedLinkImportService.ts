/**
 * import/sharedLinkImportService.ts
 * Orchestrator: shared-conversation URL → SharedImportResult.
 *
 * Wires provider detection → transport (JSON API or rendered DOM) → the pure
 * parser for that provider → buildResult. The renderer takes the result and
 * creates the QA pairs + thread (mirroring the existing file-import flow).
 */

import { classifyShareUrl, PROVIDER_LABEL, type ProviderMatch } from './providerDetection'
import { fetchJson, renderGemini, RemoteTransportError } from './conversationFetcher'
import { redactUrl } from './remoteUrlPolicy'
import { parseChatGPT } from './parsers/chatgptParser'
import { codexShareEndpoint, parseCodexShare } from './parsers/codexParser'
import { parseCopilot } from './parsers/copilotParser'
import { parseGemini } from './parsers/geminiParser'
import { parseClaude } from './parsers/claudeParser'
import { buildResult } from './buildResult'
import { debugLog } from '../logger'
import { ipcError, type IpcErrorCode } from '../../../shared/contracts/errorWire'
import type { ParsedConversation, SharedImportResult } from './types'

/** Map a bounded-transport failure to a coded, user-safe error. */
function transportToIpcError(err: RemoteTransportError) {
  const code: IpcErrorCode =
    err.code === 'response-too-large' || err.code === 'redirect-limit' ? 'limit-exceeded' : 'not-found'
  return ipcError(code, err.message)
}

function summarizeRoles(messages: ParsedConversation['messages']): Record<string, number> {
  return messages.reduce<Record<string, number>>((acc, message) => {
    const role = message.role
    acc[role] = (acc[role] ?? 0) + 1
    return acc
  }, {})
}

export async function importSharedLink(rawUrl: string): Promise<SharedImportResult> {
  const classified = classifyShareUrl(rawUrl)
  if (classified.kind === 'insecure-scheme') {
    throw ipcError(
      'invalid-payload',
      'Share links must use https, not http. A plaintext link can be modified in transit before ' +
        'it is rendered — paste the https:// version of the link.',
    )
  }
  if (classified.kind === 'unsupported') {
    throw ipcError(
      'invalid-payload',
      'Unrecognized share link. Supported links look like:\n' +
        '• https://chatgpt.com/share/…\n' +
        '• https://chatgpt.com/s/cx_… (Codex)\n' +
        '• https://gemini.google.com/share/… or https://share.gemini.google/…\n' +
        '• https://copilot.microsoft.com/shares/…\n' +
        '• https://claude.ai/share/…',
    )
  }

  const { provider } = classified.match
  // Redact: never log the share token (INV-OBS).
  debugLog('sharedLinkImport', 'importing', { provider, url: redactUrl(rawUrl) })

  let convo: ParsedConversation
  try {
    convo = await fetchAndParse(classified.match, rawUrl)
  } catch (err) {
    if (err instanceof RemoteTransportError) throw transportToIpcError(err)
    throw err
  }

  return finalizeImport(convo, provider)
}

/** Codex answers 404 both for a deleted share and for one that needs a sign-in, so say both. */
async function fetchCodexShare(shareId: string): Promise<unknown> {
  try {
    return await fetchJson(codexShareEndpoint(shareId))
  } catch (err) {
    if (err instanceof RemoteTransportError && [401, 403, 404].includes(err.httpStatus ?? 0)) {
      throw ipcError(
        'not-found',
        'ChatGPT does not make this Codex chat available without signing in. It was deleted, or it is ' +
          'shared only with certain people. Open the link in a private browser window to check: if the chat ' +
          'does not show there, share it again so that anyone with the link can view it.',
      )
    }
    throw err
  }
}

async function fetchAndParse(match: ProviderMatch, rawUrl: string): Promise<ParsedConversation> {
  const { provider, shareId } = match
  let convo: ParsedConversation
  if (match.variant === 'codex') {
    const json = await fetchCodexShare(shareId)
    debugLog('sharedLinkImport', 'codex payload summary', {
      topLevelKeys: typeof json === 'object' && json !== null ? Object.keys(json as Record<string, unknown>) : [],
    })
    convo = parseCodexShare(json, rawUrl.trim(), shareId)
  } else if (provider === 'chatgpt') {
    const json = await fetchJson(`https://chatgpt.com/backend-api/share/${shareId}`)
    debugLog('sharedLinkImport', 'chatgpt payload summary', {
      topLevelKeys: typeof json === 'object' && json !== null ? Object.keys(json as Record<string, unknown>) : [],
    })
    convo = parseChatGPT(json, rawUrl)
  } else if (provider === 'copilot') {
    const json = await fetchJson(`https://copilot.microsoft.com/c/api/conversations/shares/${shareId}`)
    debugLog('sharedLinkImport', 'copilot payload summary', {
      topLevelKeys: typeof json === 'object' && json !== null ? Object.keys(json as Record<string, unknown>) : [],
      rawMessages: Array.isArray((json as { messages?: unknown[] })?.messages)
        ? (json as { messages?: unknown[] }).messages?.length ?? 0
        : 0,
      title: (json as { conversationTitle?: string })?.conversationTitle ?? '',
    })
    convo = parseCopilot(json, rawUrl)
  } else if (provider === 'claude') {
    const json = await fetchJson(`https://claude.ai/api/chat_snapshots/${shareId}`)
    debugLog('sharedLinkImport', 'claude payload summary', {
      topLevelKeys: typeof json === 'object' && json !== null ? Object.keys(json as Record<string, unknown>) : [],
      rawMessages: Array.isArray((json as { chat_messages?: unknown[] })?.chat_messages)
        ? (json as { chat_messages?: unknown[] }).chat_messages?.length ?? 0
        : 0,
      title: (json as { snapshot_name?: string })?.snapshot_name ?? '',
    })
    convo = parseClaude(json, rawUrl)
  } else {
    const extract = await renderGemini(rawUrl)
    debugLog('sharedLinkImport', 'gemini extraction summary', {
      title: extract.title,
      model: extract.model,
      rawMessages: extract.messages.length,
    })
    convo = parseGemini(extract, rawUrl)
  }
  return convo
}

function finalizeImport(
  convo: ParsedConversation,
  provider: ParsedConversation['provider'],
): SharedImportResult {
  debugLog('sharedLinkImport', 'parsed conversation summary', {
    provider: convo.provider,
    title: convo.title,
    model: convo.model,
    messageCount: convo.messages.length,
    roleCounts: summarizeRoles(convo.messages),
    warnings: convo.warnings,
    firstMessage: convo.messages[0]
      ? {
          role: convo.messages[0].role,
          textPreview: convo.messages[0].text.slice(0, 120),
        }
      : null,
  })

  if (convo.messages.length === 0) {
    throw ipcError(
      'not-found',
      `No conversation content could be extracted from this ${PROVIDER_LABEL[provider]} share link. ` +
        'The link may be private, expired, or the page format may have changed.',
    )
  }

  const result = buildResult(convo)
  debugLog('sharedLinkImport', 'built result summary', {
    threadName: result.threadName,
    itemCount: result.items.length,
    tags: result.tags,
    warnings: result.warnings,
    firstItem: result.items[0]
      ? {
          title: result.items[0].data.title,
          questionLength: result.items[0].data.question.length,
          answerLength: result.items[0].data.answer.length,
          itemWarnings: result.items[0].warnings,
        }
      : null,
  })
  return result
}
