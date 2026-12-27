/**
 * Installs LLM Aggregator in chat apps as each app's own plugin, and takes it
 * out again (Tools → Connect Chat Assistant).
 *
 * Every chat app gets the same server file inside a plugin the chat app owns,
 * lists and uninstalls like any other:
 *
 * - Claude Desktop: a Desktop Extension (.mcpb), opened by Claude, which asks
 *   to install it. If Claude cannot be started, the person drags it in.
 * - ChatGPT desktop (and the Codex CLI): a plugin folder in `~/.codex/plugins`
 *   listed in the personal marketplace `~/.agents/plugins/marketplace.json`.
 *   ChatGPT's own command line installs it; without one, the person presses +
 *   on it in ChatGPT > Plugins.
 * - Gemini CLI: an extension, installed with Gemini's own command.
 *
 * Nothing edits a chat app's settings file.
 */
import { execFile, spawn } from 'child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { basename, dirname, join } from 'path'
import { strToU8, zipSync } from 'fflate'
import { APP_NAME, assistantDir, CHOICE_FILENAME, PLUGIN_NAME, removeEmptyDirs, replaceSharedFile } from './files'
import { appState, readAppInfo } from './launchState'
import { debugError } from '../logger'

const DESCRIPTION =
  'Search, read and organize your LLM Aggregator archive of saved Q&A pairs, control the app, and ask how it works.'

const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

/** How a plugin starts the server when the chat app has no Node of its own. */
export interface ServerRuntime {
  command: string
  env: Record<string, string>
}

export type CliRunner = (program: string, args: string[], env?: Record<string, string>) => Promise<void>

export interface PluginContext {
  home: string
  version: string
  /** The built chat server (`dist-electron/assistant-server.js`). */
  serverFile: string
  runtime: ServerRuntime
  cli?: CliRunner
  /** The copies of ChatGPT's command line to try, best first. */
  findCodex?: () => Promise<string[]>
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

/** Where Claude Desktop keeps its extensions. The menu has moved before. */
export const CLAUDE_EXTENSIONS_PAGE =
  'Settings > Desktop app > Manage next to Extensions (in some versions, Settings > Extensions)'

export interface FileOpener {
  /** Resolves to an error message, or '' when it worked. */
  openPath: (file: string) => Promise<string>
  showItemInFolder: (file: string) => void
}

/** Starts `command` with `file`. Resolves to an error message, or '' when it started. */
const startWith = (command: string, file: string): Promise<string> =>
  new Promise((resolve) => {
    // It may be Claude itself that starts here, so it must outlive this app.
    const claude = spawn(command, [file], { detached: true, stdio: 'ignore' })
    claude.once('error', (error) => resolve(error.message))
    claude.once('spawn', () => {
      claude.unref()
      resolve('')
    })
  })

/**
 * Gives Claude Desktop on Windows the extension, through the command its Store
 * package adds, or the program itself where the older installer put it.
 */
export async function openWithClaudeOnWindows(file: string, localAppData = process.env.LOCALAPPDATA ?? ''): Promise<string> {
  const packaged = join(localAppData, 'Microsoft', 'WindowsApps', 'claude-desktop.exe')
  const error = await startWith(packaged, file)
  return error && startWith(join(localAppData, 'AnthropicClaude', 'claude.exe'), file)
}

/**
 * Hands the extension to Claude Desktop, which asks once to install it. On
 * Windows the file is never just opened: Claude's Store package does not
 * register `.mcpb`, so Windows would ask which app to use, or start whatever
 * else claimed the type, and still report success.
 */
export async function offerClaudeExtension(
  file: string,
  opener: FileOpener,
  platform: NodeJS.Platform = process.platform,
  openOnWindows = openWithClaudeOnWindows,
): Promise<string> {
  const error = await (platform === 'win32' ? openOnWindows(file) : opener.openPath(file))
  if (!error) {
    return (
      'Choose Install in Claude Desktop, then start a new chat there. ' +
      'If Claude does not ask, your organization may have turned extensions off.'
    )
  }
  debugError('assistant', 'starting Claude Desktop failed:', error)
  opener.showItemInFolder(file)
  return [
    'Claude Desktop could not be started. If it is not installed, install it and press this button again.',
    `If it is installed, open ${CLAUDE_EXTENSIONS_PAGE} in Claude and drag ${basename(file)} from the folder that just opened onto the box for extension files. Claude takes it only there.`,
  ].join('\n')
}

// ─── ChatGPT desktop ─────────────────────────────────────────────────────────

export const chatgptPaths = (home: string) => ({
  plugin: join(home, '.codex', 'plugins', PLUGIN_NAME),
  marketplace: join(home, '.agents', 'plugins', 'marketplace.json'),
})

const CHATGPT_CATEGORY = 'Productivity'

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

const existing = (files: string[]) => files.filter((file) => existsSync(file))

/** Where Windows put the ChatGPT Store package, or '' without one. */
const chatgptPackageDir = (): Promise<string> =>
  new Promise((resolve) => {
    const command = '(Get-AppxPackage OpenAI.Codex | Select-Object -Last 1).InstallLocation'
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', command],
      { timeout: 20_000, windowsHide: true },
      (error, stdout) => resolve(error ? '' : stdout.trim()),
    )
  })

/**
 * ChatGPT's own command line, best first. It installs plugins without a search
 * through ChatGPT's Plugins page. The desktop app carries it but does not put it
 * on PATH. On Windows it is in the Store package, where some computers refuse to
 * start it, and ChatGPT also keeps copies, often older, in the person's app data.
 */
export async function codexPrograms(
  platform = process.platform,
  env = process.env,
  packageDir = chatgptPackageDir,
): Promise<string[]> {
  if (platform !== 'win32') {
    const apps = ['/Applications/ChatGPT.app', '/Applications/Codex.app']
    return [...existing(apps.map((app) => `${app}/Contents/Resources/codex`)), 'codex']
  }
  const installed = await packageDir()
  const openai = join(env.LOCALAPPDATA ?? '', 'OpenAI', 'Codex', 'bin')
  const copies = existing(
    existsSync(openai) ? readdirSync(openai).map((version) => join(openai, version, 'codex.exe')) : [],
  ).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  return [...existing(installed ? [join(installed, 'app', 'resources', 'codex.exe')] : []), ...copies, 'codex']
}

/** Runs the first copy of ChatGPT's command line that does the job. */
async function runCodex(
  home: string,
  { cli = runCli, findCodex = codexPrograms }: Pick<PluginContext, 'cli' | 'findCodex'>,
  args: string[],
): Promise<void> {
  let failure: unknown
  for (const program of await findCodex()) {
    try {
      return await cli(program, args, { HOME: home, CODEX_HOME: join(home, '.codex') })
    } catch (error) {
      failure ??= error // the best copy's reason says the most
    }
  }
  throw failure
}

const chatgptPluginId = (marketplace: Marketplace) => `${PLUGIN_NAME}@${marketplace.name}`

export async function connectChatgpt({
  home,
  version,
  serverFile,
  runtime,
  cli,
  findCodex,
}: PluginContext): Promise<string> {
  if (!existsSync(join(home, '.codex'))) {
    throw new Error(
      'ChatGPT desktop does not seem to be set up here (no ~/.codex folder). Open ChatGPT desktop once, then try again.',
    )
  }
  const paths = chatgptPaths(home)
  const marketplace = readMarketplace(paths.marketplace) ?? { ...NEW_MARKETPLACE } // refuses before writing anything

  freshPluginDir(paths.plugin, serverFile)
  // The older of the two layouts ChatGPT reads. In the newer one (`plugin.json` and
  // `mcp.json` at the top) it drops a server whose command is a full path, without
  // an error, and this app's own binary can only be named that way.
  mkdirSync(join(paths.plugin, '.codex-plugin'))
  writeFileSync(
    join(paths.plugin, '.codex-plugin', 'plugin.json'),
    json({
      name: PLUGIN_NAME,
      version,
      description: DESCRIPTION,
      mcpServers: './.mcp.json',
      interface: { displayName: APP_NAME, shortDescription: DESCRIPTION, category: CHATGPT_CATEGORY },
    }),
  )
  writeFileSync(
    join(paths.plugin, '.mcp.json'),
    json({
      mcpServers: {
        // `cwd` is relative to the installed plugin; no variables work here.
        [PLUGIN_NAME]: { command: runtime.command, args: ['./server/index.cjs'], cwd: '.', env: runtime.env },
      },
    }),
  )
  const entry = {
    name: PLUGIN_NAME,
    // Relative to the marketplace root, which for the personal one is home.
    source: { source: 'local', path: `./.codex/plugins/${PLUGIN_NAME}` },
    policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
    category: CHATGPT_CATEGORY,
  }
  replaceSharedFile(paths.marketplace, json({ ...marketplace, plugins: [...othersIn(marketplace), entry] }))
  try {
    await runCodex(home, { cli, findCodex }, ['plugin', 'add', chatgptPluginId(marketplace)])
    return `${APP_NAME} is installed in ChatGPT. Quit ChatGPT (Cmd+Q on a Mac), open it again and start a new chat.`
  } catch (error) {
    // No command line, or one too old for plugins: the person installs it in ChatGPT.
    debugError('assistant', 'installing the ChatGPT plugin failed:', error)
    return `ChatGPT could not install it by itself. Quit ChatGPT and open it again, open Plugins in the sidebar, choose "Personal" and press + on ${APP_NAME}.`
  }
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
export const runCli: CliRunner = (program, args, env) => {
  const windows = process.platform === 'win32'
  const [file, fileArgs]: [string, string[]] = windows
    ? [[/[\\/]/.test(program) ? `"${program}"` : program, ...args.map((arg) => `"${arg}"`)].join(' '), []]
    : [process.env.SHELL || '/bin/sh', ['-lc', '"$0" "$@"', program, ...args]]
  return new Promise((resolve, reject) => {
    execFile(file, fileArgs, { shell: windows, timeout: 120_000, env: { ...process.env, ...env } }, (error, stdout, stderr) => {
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
export async function disconnectAll(
  home: string,
  cli: CliRunner = runCli,
  findCodex?: PluginContext['findCodex'],
): Promise<Removal> {
  const removed: string[] = []
  const manual: string[] = []
  const paths = chatgptPaths(home)
  try {
    const marketplace = readMarketplace(paths.marketplace)
    if (marketplace && existsSync(join(home, '.codex', 'plugins', 'cache', String(marketplace.name), PLUGIN_NAME))) {
      await runCodex(home, { cli, findCodex }, ['plugin', 'remove', chatgptPluginId(marketplace)]).then(
        () => removed.push('the installed ChatGPT plugin'),
        () => manual.push(`remove ${APP_NAME} in ChatGPT > Plugins`),
      )
    }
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
