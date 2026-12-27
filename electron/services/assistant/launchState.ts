/**
 * Where the app is, for the chat server (`server.ts`), which runs inside a chat
 * app's plugin and may outlive the app.
 *
 * While the feature is in use, the app writes `~/.llm-aggregator/app.json` at
 * every start: how to start it again, its process id, and whether chat control
 * is on. From that the server can say plainly why nothing answered, and open a
 * closed app.
 */
import { spawn } from 'child_process'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { assistantDir, writePrivateFile } from './files'

export interface AppInfo {
  command: string
  args: string[]
  pid: number
  /** Chat control was on when this was written. */
  enabled: boolean
  /** Where the app keeps the person's on/off choice, for `npm run remove:assistant`. */
  choiceFile?: string
}

export type AppState = 'never' | 'gone' | 'off' | 'running' | 'closed'

export const MESSAGES: Record<AppState | 'slow', string> = {
  never:
    'LLM Aggregator is not connected on this computer. Ask the person to open it and choose Tools > Connect Chat Assistant.',
  gone:
    'LLM Aggregator is no longer installed on this computer. Help questions still work. ' +
    "To remove this connection, the person uninstalls the LLM Aggregator plugin or extension in this chat app's settings.",
  off: 'Chat control is off in LLM Aggregator. Ask the person to open the app, choose Tools > Connect Chat Assistant and turn it on.',
  running: 'LLM Aggregator is running but did not answer. Ask the person to open its window, then try again.',
  closed: 'LLM Aggregator is closed. Any request that needs the archive or the window opens it.',
  slow: 'LLM Aggregator was started but did not answer in time. Ask the person to check that it opened, then try again.',
}

const infoFile = (home: string) => join(assistantDir(home), 'app.json')

export function writeAppInfo(home: string, info: AppInfo): void {
  writePrivateFile(infoFile(home), JSON.stringify(info))
}

export function readAppInfo(home: string): AppInfo | null {
  try {
    const info = JSON.parse(readFileSync(infoFile(home), 'utf8')) as AppInfo
    return typeof info?.command === 'string' ? info : null
  } catch {
    return null
  }
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export function appState(home: string): AppState {
  const info = readAppInfo(home)
  if (!info) return 'never'
  if (!existsSync(info.command)) return 'gone'
  if (!info.enabled) return 'off'
  return isAlive(info.pid) ? 'running' : 'closed'
}

export interface OpenAppOptions {
  /** True once the bridge answers. */
  ready: () => Promise<boolean>
  start?: (command: string, args: string[]) => void
  timeoutMs?: number
  everyMs?: number
}

function startDetached(command: string, args: string[]): void {
  // The chat app may run this server with the app's own binary as Node; the
  // app itself must not inherit that.
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(command, args, { detached: true, stdio: 'ignore', env })
  child.on('error', () => {})
  child.unref()
}

/** Starts a closed app and waits for it. Null when it answered, else the message to give the chat app. */
export async function openApp(home: string, options: OpenAppOptions): Promise<string | null> {
  const { ready, start = startDetached, timeoutMs = 30_000, everyMs = 500 } = options
  const info = readAppInfo(home)
  const state = appState(home)
  if (!info || state !== 'closed') return MESSAGES[state]
  start(info.command, info.args ?? [])
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, everyMs))
    if (await ready()) return null
  }
  return MESSAGES.slow
}
