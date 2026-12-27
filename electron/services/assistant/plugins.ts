/**
 * Installs LLM Aggregator in chat apps as each app's own plugin, and takes it
 * out again (Tools → Connect Chat Assistant).
 *
 * Every chat app gets the same server file inside a plugin the chat app owns,
 * lists and uninstalls like any other:
 *
 * - Claude Desktop: a Desktop Extension (.mcpb), opened by Claude, which asks
 *   to install it.
 * - ChatGPT desktop (and the Codex CLI): a plugin folder in `~/.codex/plugins`
 *   listed in the personal marketplace `~/.agents/plugins/marketplace.json`.
 *   The person presses + on it in ChatGPT > Plugins.
 * - Gemini CLI: an extension, installed with Gemini's own command.
 *
 * Nothing edits a chat app's settings file.
 */
import { execFile } from 'child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { basename, dirname, join } from 'path'
import { strToU8, zipSync } from 'fflate'
import { APP_NAME, assistantDir, CHOICE_FILENAME, PLUGIN_NAME, removeEmptyDirs, replaceSharedFile } from './files'
import { appState, readAppInfo } from './launchState'

const DESCRIPTION =
  'Search, read and organize your LLM Aggregator archive of saved Q&A pairs, control the app, and ask how it works.'

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

/** How a plugin starts the server when the chat app has no Node of its own. */
export interface ServerRuntime {
  command: string
  env: Record<string, string>
}

export type CliRunner = (program: string, args: string[]) => Promise<void>

export interface PluginContext {
  home: string
  version: string
  /** The built chat server (`dist-electron/assistant-server.js`). */
  serverFile: string
  runtime: ServerRuntime
  cli?: CliRunner
}

/** Clears `dir` and puts the server at `server/index.cjs`. */
function freshPluginDir(dir: string, serverFile: string): void {
  const server = readFileSync(serverFile) // before anything is removed
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'server'), { recursive: true })
  writeFileSync(join(dir, 'server', 'index.cjs'), server)
}

// ─── Claude Desktop ──────────────────────────────────────────────────────────

const extensionFile = (home: string) => join(assistantDir(home), `${PLUGIN_NAME}.mcpb`)

/** Writes the Desktop Extension and returns its path; the caller opens it. */
export function writeClaudeExtension({ home, version, serverFile }: PluginContext): string {
  const manifest = {
    manifest_version: '0.3',
    name: PLUGIN_NAME,
    display_name: APP_NAME,
    version,
    description: DESCRIPTION,
    long_description:
      'Answers questions about LLM Aggregator from its manual, even when the app is closed. ' +
      'With chat control turned on in the app, Claude can also search and read your archive, add and edit Q&As and threads, and operate the window. ' +
      'It talks to the app on this computer only, with a secret the app makes. What Claude reads from the archive becomes part of your conversation.',
    author: { name: 'Vlad Sadovsky' },
    server: {
      type: 'node',
      entry_point: 'server/index.cjs',
      mcp_config: { command: 'node', args: ['${__dirname}/server/index.cjs'], env: {} },
    },
    tools_generated: true,
    compatibility: { platforms: ['darwin', 'win32', 'linux'] },
  }
  const file = extensionFile(home)
  const zip = zipSync({
    'manifest.json': strToU8(json(manifest)),
    'server/index.cjs': new Uint8Array(readFileSync(serverFile)),
  })
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeFileSync(file, zip)
  return file
}

// ─── ChatGPT desktop ─────────────────────────────────────────────────────────

export const chatgptPaths = (home: string) => ({
  plugin: join(home, '.codex', 'plugins', PLUGIN_NAME),
  marketplace: join(home, '.agents', 'plugins', 'marketplace.json'),
})

interface Marketplace {
  plugins?: Array<{ name?: string } | null>
  [key: string]: unknown
}

/** What we write when there is no marketplace file yet, and so may delete again. */
const NEW_MARKETPLACE = { name: 'personal', interface: { displayName: 'Personal plugins' } }

function readMarketplace(file: string): Marketplace | null {
  if (!existsSync(file)) return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Marketplace | null
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.plugins ?? [])) return parsed
  } catch {
    // Reported below.
  }
  throw new Error(`${file} is not plain JSON, so it was left as it is.`)
}

const othersIn = (marketplace: Marketplace) => (marketplace.plugins ?? []).filter((p) => p?.name !== PLUGIN_NAME)

export function connectChatgpt({ home, version, serverFile, runtime }: PluginContext): string {
  if (!existsSync(join(home, '.codex'))) {
    throw new Error(
      'ChatGPT desktop does not seem to be set up here (no ~/.codex folder). Open ChatGPT desktop once, then try again.',
    )
  }
  const paths = chatgptPaths(home)
  const marketplace = readMarketplace(paths.marketplace) ?? { ...NEW_MARKETPLACE } // refuses before writing anything

  freshPluginDir(paths.plugin, serverFile)
  writeFileSync(
    join(paths.plugin, 'plugin.json'),
    json({
      $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
      name: PLUGIN_NAME,
      version,
      description: DESCRIPTION,
    }),
  )
  writeFileSync(
    join(paths.plugin, 'mcp.json'),
    json({
      $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
      mcpServers: {
        [PLUGIN_NAME]: {
          type: 'stdio',
          command: runtime.command,
          args: ['${PLUGIN_ROOT}/server/index.cjs'],
          cwd: '${PLUGIN_ROOT}',
          env: runtime.env,
        },
      },
    }),
  )
  const entry = {
    name: PLUGIN_NAME,
    // Relative to the marketplace root, which for the personal one is home.
    source: { source: 'local', path: `./.codex/plugins/${PLUGIN_NAME}` },
    policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
    category: 'Productivity',
  }
  replaceSharedFile(paths.marketplace, json({ ...marketplace, plugins: [...othersIn(marketplace), entry] }))
  return `Quit ChatGPT and open it again, open Plugins, choose "Personal plugins" and press + on ${APP_NAME}.`
}

/** Takes our entry out; deletes the file if nothing but what we wrote is left. */
function removeFromMarketplace(file: string): boolean {
  const marketplace = readMarketplace(file)
  if (!marketplace) return false
  const others = othersIn(marketplace)
  if (others.length === (marketplace.plugins ?? []).length) return false
  const rest = { ...marketplace, plugins: others }
  if (JSON.stringify(rest) === JSON.stringify({ ...NEW_MARKETPLACE, plugins: [] })) {
    rmSync(file, { force: true })
    removeEmptyDirs(dirname(file), 1)
  } else {
    replaceSharedFile(file, json(rest))
  }
  return true
}

// ─── Gemini CLI ──────────────────────────────────────────────────────────────

class MissingProgram extends Error {}

/**
 * Runs a chat app's own command line. Apps opened from the Dock or Finder get a
 * bare PATH on macOS, so there it goes through the person's login shell, which
 * finds tools installed with npm or Homebrew. On Windows npm tools are `.cmd`
 * files, which need a shell, so arguments are quoted here.
 */
export const runCli: CliRunner = (program, args) => {
  const windows = process.platform === 'win32'
  const [file, fileArgs]: [string, string[]] = windows
    ? [[program, ...args.map((arg) => `"${arg}"`)].join(' '), []]
    : [process.env.SHELL || '/bin/sh', ['-lc', `${program} "$@"`, program, ...args]]
  return new Promise((resolve, reject) => {
    execFile(file, fileArgs, { shell: windows, timeout: 120_000 }, (error, stdout, stderr) => {
      if (!error) return resolve()
      const output = `${stdout}${stderr}`.trim()
      const missing = error.code === 'ENOENT' || error.code === 127 || /not found|not recognized/i.test(output)
      reject(
        missing
          ? new MissingProgram(`${program} is not installed on this computer.`)
          : new Error(output.split('\n').slice(-3).join(' ') || error.message),
      )
    })
  })
}

export async function connectGemini({ home, version, serverFile, cli = runCli }: PluginContext): Promise<string> {
  const staging = join(assistantDir(home), 'gemini')
  const dir = join(staging, PLUGIN_NAME)
  freshPluginDir(dir, serverFile)
  writeFileSync(
    join(dir, 'gemini-extension.json'),
    json({
      name: PLUGIN_NAME,
      version,
      description: DESCRIPTION,
      mcpServers: {
        [PLUGIN_NAME]: {
          command: 'node',
          args: ['${extensionPath}${/}server${/}index.cjs'],
          cwd: '${extensionPath}',
        },
      },
    }),
  )
  try {
    // An installed copy must go first; there may be none.
    await cli('gemini', ['extensions', 'uninstall', PLUGIN_NAME]).catch(() => {})
    await cli('gemini', ['extensions', 'install', dir, '--consent'])
  } catch (error) {
    if (!(error instanceof MissingProgram)) throw error
    // Keep the folder so the person can install it with the command.
    return `Gemini CLI was not found. Once it is installed, run: gemini extensions install "${dir}"`
  }
  rmSync(staging, { recursive: true, force: true })
  return 'Start Gemini CLI again (quit any open session first).'
}

// ─── Disconnect ──────────────────────────────────────────────────────────────

export interface Removal {
  /** What was found and removed. */
  removed: string[]
  /** What the person still has to do. */
  manual: string[]
}

/** Removes what can be removed from here. */
export async function disconnectAll(home: string, cli: CliRunner = runCli): Promise<Removal> {
  const removed: string[] = []
  const manual: string[] = []
  const paths = chatgptPaths(home)
  try {
    if (removeFromMarketplace(paths.marketplace)) removed.push(`the entry in ${paths.marketplace}`)
  } catch {
    manual.push(`remove the ${PLUGIN_NAME} entry from ${paths.marketplace}`)
  }
  if (existsSync(paths.plugin)) {
    rmSync(paths.plugin, { recursive: true, force: true })
    removeEmptyDirs(dirname(paths.plugin))
    removed.push(paths.plugin)
  }
  if (existsSync(join(home, '.gemini', 'extensions', PLUGIN_NAME))) {
    const args = ['extensions', 'uninstall', PLUGIN_NAME]
    try {
      await cli('gemini', args)
      removed.push('the Gemini CLI extension')
    } catch {
      manual.push(`run: gemini ${args.join(' ')}`)
    }
  }
  // Only what the app wrote; the folder goes when nothing else is in it.
  for (const name of ['gemini', `${PLUGIN_NAME}.mcpb`, 'assistant.json', 'commands.json', 'app.json']) {
    const path = join(assistantDir(home), name)
    if (!existsSync(path)) continue
    rmSync(path, { recursive: true, force: true })
    removed.push(path)
  }
  removeEmptyDirs(assistantDir(home))
  return { removed, manual }
}

/** `npm run remove:assistant`: the same without the app, which may be gone already. */
export async function removeWithoutApp(home: string, cli?: CliRunner): Promise<Removal> {
  if (appState(home) === 'running') {
    throw new Error(`${APP_NAME} is open. Quit it first, or use Tools > Connect Chat Assistant > Disconnect Chat Apps.`)
  }
  // Otherwise the app would turn chat control on again at its next start.
  const choice = readAppInfo(home)?.choiceFile
  const { removed, manual } = await disconnectAll(home, cli)
  if (choice && basename(choice) === CHOICE_FILENAME && existsSync(choice)) {
    rmSync(choice)
    removed.push(choice)
  }
  return { removed, manual }
}
