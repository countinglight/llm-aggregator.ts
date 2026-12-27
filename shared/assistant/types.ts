/** Shapes shared by main, preload and renderer for the chat assistant. Type-only plus constants. */
import type { CommandResult } from './registry'

export const CHAT_APPS = {
  claude: 'Claude Desktop',
  chatgpt: 'ChatGPT desktop',
  gemini: 'Gemini CLI',
} as const
export type ChatApp = keyof typeof CHAT_APPS

export interface AssistantStatus {
  /** The person's choice, kept between starts. */
  enabled: boolean
  /** The bridge is listening now. */
  running: boolean
  port: number
  error: string
  /** Latest calls first. Names only: arguments and answers are never kept. */
  recent: AssistantCall[]
}

export interface AssistantCall {
  name: string
  ok: boolean
  /** ISO time. */
  at: string
}

export interface AssistantConnectResult {
  ok: boolean
  /** What the person does next, or why it failed. */
  message: string
}

/** Main → renderer: one request from the chat app, answered with `assistantReply`. */
export type AssistantRequest =
  | { id: number; kind: 'list' }
  | { id: number; kind: 'call'; name: string; args: unknown }

export type AssistantReply = CommandResult
