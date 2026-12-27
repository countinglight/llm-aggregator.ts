/** Names and small file helpers shared by the chat-assistant modules. */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from 'fs'
import { homedir } from 'os'
import { dirname, join } from 'path'

/** The plugin's id in every chat app, and the MCP server name. */
export const PLUGIN_NAME = 'llm-aggregator'
export const APP_NAME = 'LLM Aggregator'
/** In the app's user data: whether the person turned chat control on. */
export const CHOICE_FILENAME = 'chat-assistant.json'

/** The person's home folder. Tests point it elsewhere so they never touch the real one. */
export const assistantHome = (): string => process.env.LLM_AGGREGATOR_ASSISTANT_HOME || homedir()

/** Where the app and the chat server find each other. */
export const assistantDir = (home: string): string => join(home, '.llm-aggregator')

/** Writes a file only this user can read. */
export function writePrivateFile(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, text, { mode: 0o600 })
  chmodSync(file, 0o600) // the mode above applies to new files only
}

/** Replaces a config file another app also uses: atomic, keeping its mode and any symlink. */
export function replaceSharedFile(file: string, text: string): void {
  const exists = existsSync(file)
  const real = exists ? realpathSync(file) : file
  const mode = exists ? statSync(real).mode : 0o600
  mkdirSync(dirname(real), { recursive: true })
  const tmp = `${real}.${process.pid}.tmp`
  writeFileSync(tmp, text, { mode })
  chmodSync(tmp, mode)
  renameSync(tmp, real)
}

/** Removes `dir` and up to `levels` parents while they are empty. */
export function removeEmptyDirs(dir: string, levels = 0): void {
  let current = dir
  for (let i = 0; i <= levels; i += 1, current = dirname(current)) {
    try {
      rmdirSync(current)
    } catch {
      return
    }
  }
}
