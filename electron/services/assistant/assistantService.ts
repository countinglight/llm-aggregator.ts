/**
 * The chat assistant in the main process: remembers whether the person turned
 * it on, runs the bridge while the window is ready, and installs the plugins.
 */
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { app, shell } from 'electron'
import type { CommandResult } from '../../../shared/assistant/registry'
import type {
  AssistantCall,
  AssistantConnectResult,
  AssistantRequest,
  AssistantStatus,
  ChatApp,
} from '../../../shared/assistant/types'
import { debugError } from '../logger'
import { atomicWriteJsonSync } from '../persistence/atomicFile'
import { AssistantBridge } from './bridge'
import { assistantHome, CHOICE_FILENAME } from './files'
import { writeAppInfo } from './launchState'
import {
  connectChatgpt,
  connectGemini,
  disconnectAll,
  writeClaudeExtension,
  type PluginContext,
  type ServerRuntime,
} from './plugins'

const RECENT_LIMIT = 20

export interface AssistantWindow {
  sendRequest: (request: AssistantRequest) => void
  sendStatus: (status: AssistantStatus) => void
}

let window: AssistantWindow | null = null
let bridge: AssistantBridge | null = null
let bridgeError = ''
let recent: AssistantCall[] = []

// The choice has its own small file, not settings.json: the Settings dialog
// saves a whole draft, which could turn this back on or off unnoticed.
const choiceFile = () => join(app.getPath('userData'), CHOICE_FILENAME)

function isEnabled(): boolean {
  if (!existsSync(choiceFile())) return false
  try {
    return JSON.parse(readFileSync(choiceFile(), 'utf8')).enabled === true
  } catch {
    return false
  }
}

/** The path that starts this app again. Portable and AppImage builds run from a temporary copy. */
const launchCommand = () => process.env.PORTABLE_EXECUTABLE_FILE || process.env.APPIMAGE || process.execPath

/** The app's own binary as Node needs no install, but a temporary copy moves on every start. */
const serverRuntime = (): ServerRuntime =>
  launchCommand() === process.execPath
    ? { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } }
    : { command: 'node', env: {} }

function recordAppInfo(enabled: boolean): void {
  try {
    writeAppInfo(assistantHome(), {
      command: launchCommand(),
      args: app.isPackaged ? [] : [app.getAppPath()],
      pid: process.pid,
      enabled,
      choiceFile: choiceFile(),
    })
  } catch (error) {
    debugError('assistant', 'could not write app.json:', error)
  }
}

export function assistantStatus(): AssistantStatus {
  return {
    enabled: isEnabled(),
    running: Boolean(bridge?.port),
    port: bridge?.port ?? 0,
    error: bridgeError,
    recent,
  }
}

const publish = () => window?.sendStatus(assistantStatus())

async function startBridge(): Promise<void> {
  if (bridge) return
  const next = new AssistantBridge({
    home: assistantHome(),
    send: (request) => {
      if (!window) return false
      window.sendRequest(request)
      return true
    },
    onCall: (name, ok) => {
      recent = [{ name, ok, at: new Date().toISOString() }, ...recent].slice(0, RECENT_LIMIT)
      publish()
    },
  })
  bridge = next
  bridgeError = ''
  try {
    await next.start()
  } catch (error) {
    debugError('assistant', 'bridge failed to start:', error)
    bridgeError = error instanceof Error ? error.message : String(error)
    if (bridge === next) bridge = null
  }
  // Turned off again while the port was opening.
  if (bridge !== next) next.stop()
}

export function stopBridge(): void {
  bridge?.stop()
  bridge = null
}

/** The window's command registry is ready. Starts the bridge if the person left it on. */
export async function assistantWindowReady(target: AssistantWindow): Promise<AssistantStatus> {
  window = target
  if (isEnabled()) {
    recordAppInfo(true)
    await startBridge()
  }
  return assistantStatus()
}

/** The window closed or is reloading: answer "no window" instead of timing out. */
export function assistantWindowGone(): void {
  window = null
}

export async function setAssistantEnabled(enabled: boolean): Promise<AssistantStatus> {
  atomicWriteJsonSync(choiceFile(), { enabled })
  recordAppInfo(enabled)
  if (enabled) await startBridge()
  else stopBridge()
  publish()
  return assistantStatus()
}

export function assistantReply(id: number, result: CommandResult): void {
  bridge?.reply(id, result)
}

function pluginContext(): PluginContext {
  return {
    home: assistantHome(),
    version: app.getVersion(),
    serverFile: join(__dirname, 'assistant-server.js'),
    runtime: serverRuntime(),
  }
}

async function installPlugin(chatApp: ChatApp): Promise<string> {
  const context = pluginContext()
  if (chatApp === 'chatgpt') return connectChatgpt(context)
  if (chatApp === 'gemini') return connectGemini(context)
  const file = writeClaudeExtension(context)
  if (!(await shell.openPath(file))) {
    return 'Claude Desktop should now ask to install "LLM Aggregator". Choose Install.'
  }
  shell.showItemInFolder(file) // nothing on this computer opens .mcpb files
  return `Saved ${file}. In Claude Desktop, open Settings > Extensions and drag the file in.`
}

/** Installs the plugin in one chat app and turns chat control on. */
export async function connectChatApp(chatApp: ChatApp): Promise<AssistantConnectResult> {
  try {
    const message = await installPlugin(chatApp)
    await setAssistantEnabled(true)
    return { ok: true, message }
  } catch (error) {
    debugError('assistant', `connecting ${chatApp} failed:`, error)
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

/** Turns chat control off and removes the plugins that can be removed from here. */
export async function disconnectChatApps(): Promise<AssistantConnectResult> {
  await setAssistantEnabled(false)
  try {
    const { manual } = await disconnectAll(assistantHome())
    const inApps =
      'To finish, remove the plugin in the chat app: Claude > Settings > Extensions, or ChatGPT > Plugins.'
    return { ok: true, message: manual.length ? `${inApps} Also ${manual.join('; ')}.` : inApps }
  } catch (error) {
    debugError('assistant', 'disconnect failed:', error)
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}
