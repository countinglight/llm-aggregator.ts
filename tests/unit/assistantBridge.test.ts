/**
 * Chat assistant, main side: the loopback bridge, launch states, plugin files,
 * and the real chat server run over stdio against the real bridge.
 */
import { spawn } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'fs'
import { request } from 'http'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { build } from 'vite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { unzipSync } from 'fflate'
import { AssistantBridge, bridgeInfoFile, savedCommandsFile } from '../../electron/services/assistant/bridge'
import { appState, MESSAGES, openApp, writeAppInfo } from '../../electron/services/assistant/launchState'
import {
  chatgptPaths,
  codexPrograms,
  connectChatgpt,
  connectGemini,
  disconnectAll,
  offerClaudeExtension,
  openWithClaudeOnWindows,
  removeWithoutApp,
  runCli,
  writeClaudeExtension,
  type PluginContext,
} from '../../electron/services/assistant/plugins'
import { userManualPlugin } from '../../shared/assistant/manual'
import { requestedChatServer } from '../../electron/services/assistant/serverFallback'
import type { AssistantRequest } from '../../shared/assistant/types'

vi.mock('electron', () => ({ app: {} }))

const DEAD_PID = 2 ** 30
let home: string
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'llm-assistant-')) })
afterEach(() => rmSync(home, { recursive: true, force: true }))

const readJson = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
const write = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

const COMMANDS = [
  { name: 'app.status', description: 'Status', reads: true, replaces: false, inputSchema: { type: 'object' } },
  { name: 'archive.search', description: 'Search', reads: true, replaces: false, inputSchema: { type: 'object' } },
]

/** A bridge whose "window" answers like the app would. */
function makeBridge(options: { windowOpen?: boolean; answers?: boolean; timeoutMs?: number } = {}) {
  const { windowOpen = true, answers = true, timeoutMs } = options
  const calls: string[] = []
  const bridge: AssistantBridge = new AssistantBridge({
    home,
    preferredPort: 0,
    timeoutMs,
    onCall: (name, ok) => calls.push(`${name}:${ok}`),
    send: (req: AssistantRequest) => {
      if (!windowOpen) return false
      if (answers) {
        setTimeout(() => bridge.reply(req.id, { ok: true, data: req.kind === 'list' ? COMMANDS : { ran: req.name } }))
      }
      return true
    },
  })
  return { bridge, calls }
}

function send(options: { path?: string; method?: string; headers?: Record<string, string>; body?: string } = {}) {
  const { port, token } = readJson(bridgeInfoFile(home))
  return new Promise<{ status: number; body: any }>((resolve, reject) => {
    const req = request({
      host: '127.0.0.1',
      port,
      agent: false,
      method: options.method ?? 'POST',
      path: options.path ?? '/call',
      headers: { authorization: `Bearer ${token}`, ...options.headers },
    }, (res) => {
      let text = ''
      res.on('data', (chunk) => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode!, body: JSON.parse(text) }))
    })
    req.on('error', reject)
    req.end(options.body ?? JSON.stringify({ name: 'app.status' }))
  })
}

describe('bridge', () => {
  let current: ReturnType<typeof makeBridge> | null = null
  const start = async (options?: Parameters<typeof makeBridge>[0]) => {
    current = makeBridge(options)
    await current.bridge.start()
    return current
  }
  afterEach(() => { current?.bridge.stop(); current = null })

  it('passes a call to the window and records only its name', async () => {
    const { calls } = await start()
    expect(await send()).toEqual({ status: 200, body: { ok: true, data: { ran: 'app.status' } } })
    expect(calls).toEqual(['app.status:true'])
  })

  it('refuses web pages, other hosts, bad secrets, other routes and bad bodies', async () => {
    const { calls } = await start()
    const status = async (options: Parameters<typeof send>[0]) => (await send(options)).status
    expect(await status({ headers: { origin: 'https://evil.example' } })).toBe(403)
    expect(await status({ headers: { host: 'evil.example' } })).toBe(403)
    expect(await status({ headers: { authorization: 'Bearer wrong' } })).toBe(401)
    expect(await status({ headers: { authorization: '' } })).toBe(401)
    expect(await status({ path: '/other' })).toBe(404)
    expect(await status({ method: 'GET' })).toBe(404)
    expect(await status({ body: '{' })).toBe(400)
    expect(await status({ body: 'null' })).toBe(400)
    expect(calls).toEqual([])
  })

  it('refuses an oversized body', async () => {
    const { calls } = await start()
    const outcome = await send({ body: 'x'.repeat(3 * 1024 * 1024) }).then((r) => r.status, () => 'cut off')
    expect([413, 'cut off']).toContain(outcome)
    expect(calls).toEqual([])
  })

  it.skipIf(process.platform === 'win32')('keeps the secret readable by this user only', async () => {
    await start()
    expect(statSync(bridgeInfoFile(home)).mode & 0o777).toBe(0o600)
  })

  it('uses a new secret each start and removes it at stop', async () => {
    const { bridge } = await start()
    const first = readJson(bridgeInfoFile(home)).token
    bridge.stop()
    expect(existsSync(bridgeInfoFile(home))).toBe(false)
    await bridge.start()
    expect(readJson(bridgeInfoFile(home)).token).not.toBe(first)
  })

  it('answers when there is no window, and when the window does not reply', async () => {
    await start({ windowOpen: false })
    expect((await send()).body.error).toContain('no window open')
    current!.bridge.stop()
    await start({ answers: false, timeoutMs: 30 })
    expect((await send()).body.error).toContain('did not answer in time')
  })
})

describe('launch state', () => {
  const info = { command: process.execPath, args: ['--x'], pid: DEAD_PID, enabled: true }

  it('tells the cases apart', () => {
    expect(appState(home)).toBe('never')
    writeAppInfo(home, info)
    expect(appState(home)).toBe('closed')
    writeAppInfo(home, { ...info, pid: process.pid })
    expect(appState(home)).toBe('running')
    writeAppInfo(home, { ...info, enabled: false })
    expect(appState(home)).toBe('off')
    writeAppInfo(home, { ...info, command: join(home, 'deleted') })
    expect(appState(home)).toBe('gone')
  })

  it('opens a closed app and waits for it', async () => {
    writeAppInfo(home, info)
    const start = vi.fn()
    let polls = 0
    expect(await openApp(home, { start, everyMs: 1, ready: async () => ++polls === 3 })).toBeNull()
    expect(start).toHaveBeenCalledWith(process.execPath, ['--x'])
    expect(await openApp(home, { start, everyMs: 1, timeoutMs: 5, ready: async () => false })).toBe(MESSAGES.slow)
  })

  it('never starts an app whose chat control is off', async () => {
    writeAppInfo(home, { ...info, enabled: false })
    const start = vi.fn()
    expect(await openApp(home, { start, ready: async () => true })).toBe(MESSAGES.off)
    expect(start).not.toHaveBeenCalled()
  })
})

describe('being started as the chat server', () => {
  it('recognizes only its own server file', () => {
    const windows = 'C:\\Users\\me\\.codex\\plugins\\llm-aggregator\\server\\index.cjs'
    expect(requestedChatServer(['app.exe', windows])).toBe(windows)
    expect(requestedChatServer(['app', '/h/plugins/cache/llm-aggregator/2.3.0/server/index.cjs'])).toBeDefined()
    expect(requestedChatServer(['app', './server/index.cjs'], '/h/plugins/cache/personal/llm-aggregator/2.3.0')).toBeDefined()
    expect(requestedChatServer(['app', '/h/other/server/index.cjs'])).toBeUndefined()
    expect(requestedChatServer(['app', '--flag', '/h/llm-aggregator/dist-electron'])).toBeUndefined()
  })
})

describe('plugins', () => {
  let context: PluginContext
  beforeEach(() => {
    const serverFile = join(home, 'built-server.js')
    writeFileSync(serverFile, '// server')
    context = {
      home,
      version: '1.2.3',
      serverFile,
      runtime: { command: '/Apps/LLM Aggregator', env: { ELECTRON_RUN_AS_NODE: '1' } },
      cli: async () => {},
      findCodex: async () => ['codex'], // never the real one, nor the slow search for it
    }
  })
  const left = () => readdirSync(home).filter((name) => name !== 'built-server.js')

  it('packs a Claude extension that holds the server', () => {
    const files = unzipSync(new Uint8Array(readFileSync(writeClaudeExtension(context))))
    expect(Object.keys(files)).toEqual(['manifest.json', 'server/index.cjs'])
    expect(JSON.parse(Buffer.from(files['manifest.json']).toString())).toMatchObject({
      name: 'llm-aggregator', version: '1.2.3', server: { entry_point: 'server/index.cjs' },
    })
  })

  it('ChatGPT: writes nothing when ChatGPT is not set up', async () => {
    await expect(connectChatgpt(context)).rejects.toThrow('does not seem to be set up')
    expect(left()).toEqual([])
  })

  it('ChatGPT: adds one entry beside the others, and disconnect removes only that', async () => {
    const paths = chatgptPaths(home)
    const theirs = { name: 'mine', plugins: [{ name: 'other', source: './x' }] }
    mkdirSync(join(home, '.codex'))
    write(paths.marketplace, JSON.stringify(theirs))
    await connectChatgpt(context)
    await connectChatgpt(context) // again, as an update would
    expect(readJson(paths.marketplace).plugins.map((p: any) => p.name)).toEqual(['other', 'llm-aggregator'])
    // Exactly this layout: ChatGPT drops the server from the newer one without an error.
    expect(readdirSync(paths.plugin).sort()).toEqual(['.codex-plugin', '.mcp.json', 'server'])
    expect(readJson(join(paths.plugin, '.codex-plugin/plugin.json'))).toMatchObject({
      name: 'llm-aggregator', version: '1.2.3', mcpServers: './.mcp.json',
    })
    expect(readJson(join(paths.plugin, '.mcp.json')).mcpServers['llm-aggregator']).toEqual({
      command: '/Apps/LLM Aggregator',
      args: ['./server/index.cjs'],
      cwd: '.',
      env: { ELECTRON_RUN_AS_NODE: '1' },
    })
    expect(existsSync(join(paths.plugin, 'server/index.cjs'))).toBe(true)
    expect((await disconnectAll(home)).manual).toEqual([])
    expect(readJson(paths.marketplace)).toEqual(theirs)
    expect(existsSync(paths.plugin)).toBe(false)
  })

  it('Claude: on Windows starts Claude itself, never the .mcpb file, which would ask for an app', async () => {
    const calls: string[] = []
    const opener = (error = '') => ({
      openPath: async () => { calls.push('open'); return error },
      showItemInFolder: () => { calls.push('show') },
    })
    const claude = (error = '') => async (file: string) => { calls.push(`claude ${file}`); return error }

    expect(await offerClaudeExtension('/h/x.mcpb', opener(), 'win32', claude())).toContain('Choose Install')
    expect(calls.splice(0)).toEqual(['claude /h/x.mcpb'])
    const steps = await offerClaudeExtension('/h/x.mcpb', opener(), 'win32', claude('ENOENT'))
    expect(calls.splice(0)).toEqual(['claude /h/x.mcpb', 'show'])
    expect(steps).toContain('Manage next to Extensions')

    expect(await offerClaudeExtension('/h/x.mcpb', opener(), 'darwin')).toContain('Choose Install')
    expect(calls.splice(0)).toEqual(['open'])
    expect(await offerClaudeExtension('/h/x.mcpb', opener('no app'), 'darwin')).toBe(steps)
    expect(calls).toEqual(['open', 'show'])
    // Without Claude's command the start fails quietly instead of throwing.
    expect(await openWithClaudeOnWindows('/h/x.mcpb', home)).toContain('ENOENT')
  })

  it("ChatGPT: on Windows finds the package's own command line first, then the newest copy", async () => {
    const env = { LOCALAPPDATA: home }
    expect(await codexPrograms('win32', env, async () => '')).toEqual(['codex'])
    const put = (time: number, ...parts: string[]) => {
      const file = join(home, ...parts, 'codex.exe')
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, '')
      utimesSync(file, time, time)
      return file
    }
    const newer = put(2000, 'OpenAI', 'Codex', 'bin', 'aaa')
    const older = put(1000, 'OpenAI', 'Codex', 'bin', 'bbb')
    const packaged = put(500, 'Program Files', 'app', 'resources')
    mkdirSync(join(home, 'OpenAI', 'Codex', 'bin', 'bin.staging-1'))
    expect(await codexPrograms('win32', env, async () => join(home, 'Program Files'))).toEqual([packaged, newer, older, 'codex'])
  })

  it("ChatGPT: installs and removes with ChatGPT's own command, in the right home", async () => {
    const calls: string[] = []
    const cli = async (program: string, args: string[], env?: Record<string, string>) => {
      calls.push([program, ...args, env?.CODEX_HOME === join(home, '.codex')].join(' '))
    }
    mkdirSync(join(home, '.codex'))
    expect(await connectChatgpt({ ...context, cli })).toContain('is installed in ChatGPT')
    mkdirSync(join(home, '.codex/plugins/cache/personal/llm-aggregator'), { recursive: true })
    await disconnectAll(home, cli, context.findCodex)
    expect(calls).toEqual([
      'codex plugin add llm-aggregator@personal true',
      'codex plugin remove llm-aggregator@personal true',
    ])
    const failing = async () => { throw new Error('codex is not installed') }
    expect(await connectChatgpt({ ...context, cli: failing })).toContain('press +')
  })

  it('ChatGPT: a marketplace it made goes again; one it cannot read is left alone', async () => {
    const paths = chatgptPaths(home)
    mkdirSync(join(home, '.codex'))
    await connectChatgpt(context)
    await disconnectAll(home)
    expect(left()).toEqual(['.codex'])

    write(paths.marketplace, '// mine\n{}')
    await expect(connectChatgpt(context)).rejects.toThrow('not plain JSON')
    expect(readFileSync(paths.marketplace, 'utf8')).toBe('// mine\n{}')
    expect(existsSync(paths.plugin)).toBe(false)
  })

  it("Gemini: installs with Gemini's own command and keeps no copy", async () => {
    const calls: string[][] = []
    let manifest: any
    const cli = async (program: string, args: string[]) => {
      calls.push([program, ...args])
      if (args[1] === 'install') manifest = readJson(join(args[2], 'gemini-extension.json'))
    }
    expect(await connectGemini({ ...context, cli })).toMatch(/Start Gemini CLI again/)
    expect(calls.map((c) => c.slice(0, 3).join(' '))).toEqual([
      'gemini extensions uninstall',
      'gemini extensions install',
    ])
    expect(manifest).toMatchObject({ name: 'llm-aggregator', version: '1.2.3' })
    expect(existsSync(join(home, '.llm-aggregator', 'gemini'))).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('Gemini: when it is missing, keeps the folder and gives the command', async () => {
    const cli = () => runCli('llm-no-such-program', ['x'])
    const dir = join(home, '.llm-aggregator', 'gemini', 'llm-aggregator')
    expect(await connectGemini({ ...context, cli })).toContain(`gemini extensions install "${dir}"`)
    expect(existsSync(join(dir, 'server/index.cjs'))).toBe(true)
    await disconnectAll(home)
    expect(left()).toEqual([])
  })

  it('npm run remove:assistant removes everything, and chat control stays off', async () => {
    const choiceFile = join(home, 'userData', 'chat-assistant.json')
    const info = { command: process.execPath, args: [], enabled: true, choiceFile }
    mkdirSync(join(home, '.codex'))
    write(choiceFile, '{"enabled":true}')
    await connectChatgpt(context)
    writeClaudeExtension(context)

    writeAppInfo(home, { ...info, pid: process.pid })
    await expect(removeWithoutApp(home)).rejects.toThrow('is open')
    expect(existsSync(chatgptPaths(home).plugin)).toBe(true)

    writeAppInfo(home, { ...info, pid: DEAD_PID })
    expect((await removeWithoutApp(home)).removed).toHaveLength(5)
    expect(existsSync(choiceFile)).toBe(false)
    expect(left().sort()).toEqual(['.codex', 'userData'])
    expect(await removeWithoutApp(home)).toEqual({ removed: [], manual: [] })
  })

  it('disconnect leaves files it did not write', async () => {
    write(join(home, '.llm-aggregator', 'notes.txt'), 'mine')
    writeClaudeExtension(context)
    await disconnectAll(home)
    expect(readdirSync(join(home, '.llm-aggregator'))).toEqual(['notes.txt'])
  })
})

describe('chat server over stdio', () => {
  let outDir: string
  let serverFile: string
  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'llm-server-'))
    const entry = join(__dirname, '../../electron/services/assistant/server.ts')
    await build({
      configFile: false,
      logLevel: 'silent',
      publicDir: false,
      plugins: [userManualPlugin()],
      build: {
        outDir,
        ssr: entry,
        rollupOptions: { output: { format: 'cjs', entryFileNames: 'index.cjs' } },
      },
    })
    serverFile = join(outDir, 'index.cjs')
    // Chat apps get this whole file, so it must hold no one's contact details.
    expect(readFileSync(serverFile, 'utf8')).not.toMatch(/[\w.]+@[\w-]+\.(com|org|net)/)
  }, 60_000)
  afterAll(() => rmSync(outDir, { recursive: true, force: true }))

  function serve(messages: object[]): Promise<any[]> {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [serverFile], {
        env: { ...process.env, LLM_AGGREGATOR_ASSISTANT_HOME: home },
        stdio: ['pipe', 'pipe', 'inherit'],
      })
      let out = ''
      child.stdout.on('data', (chunk) => { out += chunk })
      child.on('error', reject)
      child.on('close', () => resolve(out.trim().split('\n').map((line) => JSON.parse(line)).sort((a, b) => a.id - b.id)))
      child.stdin.end(messages.map((m) => JSON.stringify(m) + '\n').join(''))
    })
  }
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
  const call = (id: number, name: string) => ({
    jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: {} },
  })
  const tools = (reply: any) => reply.result.tools.map((t: any) => t.name)

  it('lists and calls the commands of the running app', async () => {
    const { bridge, calls } = makeBridge()
    await bridge.start()
    const [listed, called] = await serve([list, call(2, 'archive_search')])
    bridge.stop()
    expect(tools(listed)).toEqual(['read_guide', 'search_help', 'app_status', 'archive_search'])
    expect(JSON.parse(called.result.content[0].text)).toEqual({ ran: 'archive.search' })
    expect(calls).toEqual(['archive.search:true'])
  })

  it('with the app closed: lists saved tools and says so, without starting it', async () => {
    const marker = join(home, 'started')
    const script = `require('fs').writeFileSync(${JSON.stringify(marker)}, '')`
    writeAppInfo(home, { command: process.execPath, args: ['-e', script], pid: DEAD_PID, enabled: true })
    write(savedCommandsFile(home), JSON.stringify(COMMANDS))
    const [listed, status] = await serve([list, call(2, 'app_status')])
    expect(tools(listed)).toContain('archive_search')
    expect(status.result).toMatchObject({ isError: true, content: [{ text: MESSAGES.closed }] })
    expect(existsSync(marker)).toBe(false)
  })

  it('says plainly when chat control is off or the app was deleted', async () => {
    writeAppInfo(home, { command: process.execPath, args: [], pid: DEAD_PID, enabled: false })
    expect((await serve([call(1, 'archive_search')]))[0].result.content[0].text).toBe(MESSAGES.off)
    writeAppInfo(home, { command: join(home, 'deleted'), args: [], pid: DEAD_PID, enabled: true })
    expect((await serve([call(1, 'archive_search')]))[0].result.content[0].text).toBe(MESSAGES.gone)
  })
})
