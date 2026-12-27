/** The window's side of the chat assistant: answers requests that main passes on. */
import type { CommandRegistry } from '../../shared/assistant/registry'
import { toIpcPayload } from '../utils/ipcPayload'
import { debugError } from '../utils/logger'

/** Starts answering. Returns a function that stops. */
export function startAssistantBridge(commands: CommandRegistry): () => void {
  const stop = window.api.onAssistantRequest(async (request) => {
    const result =
      request.kind === 'list'
        ? { ok: true as const, data: commands.list() }
        : await commands.run(request.name, request.args)
    try {
      // Answers can hold reactive objects, which IPC cannot copy.
      await window.api.assistantReply(request.id, toIpcPayload(result))
    } catch (error) {
      debugError('assistant', 'could not answer a chat request', error)
    }
  })
  void window.api.assistantReady().catch((error) => debugError('assistant', 'could not start', error))
  return stop
}
