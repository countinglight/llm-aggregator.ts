/** Chat-assistant payload schemas. */
import { z } from 'zod'
import { boundedString } from './common'

export const ChatAppSchema = z.enum(['claude', 'chatgpt', 'gemini'])

export const AssistantRequestId = z.number().int().positive()

/** A command's answer on its way to the chat app. `data` is any JSON value. */
export const AssistantReplySchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: z.unknown() }),
  z.object({ ok: z.literal(false), error: boundedString(10_000) }),
])
