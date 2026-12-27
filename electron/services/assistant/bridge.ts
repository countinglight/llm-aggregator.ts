/**
 * Chat-assistant bridge: a tiny HTTP endpoint on 127.0.0.1 that lets a chat app
 * on this computer call the app's commands (`src/assistant/commands.ts`). Off
 * until the person turns it on.
 *
 * - Listens on the loopback address only, never the network.
 * - Every request needs the secret in `~/.llm-aggregator/assistant.json`
 *   (readable by this user only), which is new each time the bridge starts.
 * - Requests from web pages are refused (they carry an Origin header), and so
 *   are requests naming another Host, which blocks DNS rebinding.
 * - It only forwards calls to the window, which runs them through the command
 *   registry.
 */
import { randomBytes, timingSafeEqual } from 'crypto'
import { readFileSync, unlinkSync } from 'fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'http'
import type { AddressInfo } from 'net'
import { join } from 'path'
import type { CommandResult } from '../../../shared/assistant/registry'
import type { AssistantRequest } from '../../../shared/assistant/types'
import { assistantDir, writePrivateFile } from './files'

const PREFERRED_PORT = 47616
/** Room for one long answer to save (see the `qa.create` limits). */
const MAX_BODY = 2 * 1024 * 1024
const TIMEOUT_MS = 20_000

type Outgoing = { kind: 'list' } | { kind: 'call'; name: string; args: unknown }

export interface BridgeOptions {
  home: string
  /** Hands a request to the window; false when there is none ready. */
  send: (request: AssistantRequest) => boolean
  onCall: (name: string, ok: boolean) => void
  preferredPort?: number
  timeoutMs?: number
}

export const bridgeInfoFile = (home: string): string => join(assistantDir(home), 'assistant.json')
export const savedCommandsFile = (home: string): string => join(assistantDir(home), 'commands.json')

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export class AssistantBridge {
  private server: Server | null = null
  private token = ''
  private boundPort = 0
  private nextId = 1
  private pending = new Map<number, (result: CommandResult) => void>()

  constructor(private options: BridgeOptions) {}

  get port(): number {
    return this.server ? this.boundPort : 0
  }

  /** Starts listening. Throws when no port can be opened or the secret cannot be saved. */
  async start(): Promise<void> {
    if (this.server) return
    this.token = randomBytes(32).toString('hex')
    const server = await this.listen(this.options.preferredPort ?? PREFERRED_PORT).catch(() => this.listen(0))
    this.boundPort = (server.address() as AddressInfo).port
    try {
      writePrivateFile(
        bridgeInfoFile(this.options.home),
        JSON.stringify({ port: this.boundPort, token: this.token }),
      )
    } catch (error) {
      server.close()
      throw error
    }
    this.server = server
    void this.list() // save the command list for chat apps that start while the app is closed
  }

  stop(): void {
    if (!this.server) return
    this.removeInfo()
    this.server.close()
    this.server = null
    for (const id of [...this.pending.keys()]) this.reply(id, { ok: false, error: 'Chat control was turned off.' })
  }

  /** The window's answer to a request. */
  reply(id: number, result: CommandResult): void {
    this.pending.get(id)?.(result)
  }

  private ask(request: Outgoing): Promise<CommandResult> {
    return new Promise((resolve) => {
      const id = this.nextId++
      const finish = (result: CommandResult) => {
        this.pending.delete(id)
        clearTimeout(timer)
        resolve(result)
      }
      const timer = setTimeout(
        () => finish({ ok: false, error: 'LLM Aggregator did not answer in time. A change may still go through, so check before trying again.' }),
        this.options.timeoutMs ?? TIMEOUT_MS,
      )
      this.pending.set(id, finish)
      if (!this.options.send({ id, ...request })) {
        finish({ ok: false, error: 'LLM Aggregator has no window open. Ask the person to open it.' })
      }
    })
  }

  private async list(): Promise<CommandResult> {
    const result = await this.ask({ kind: 'list' })
    if (result.ok) {
      try {
        writePrivateFile(savedCommandsFile(this.options.home), JSON.stringify(result.data))
      } catch {
        // Only used while the app is closed; the live answer is unaffected.
      }
    }
    return result
  }

  private async call(name: string, args: unknown): Promise<CommandResult> {
    const result = await this.ask({ kind: 'call', name, args })
    this.options.onCall(name, result.ok)
    return result
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const send = (code: number, body: CommandResult) => {
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    const refuse = (code: number, error: string) => send(code, { ok: false, error })

    if (req.headers.origin) return refuse(403, 'not from web pages')
    if (req.headers.host !== `127.0.0.1:${this.boundPort}`) return refuse(403, 'wrong host')
    const auth = req.headers.authorization ?? ''
    if (!auth.startsWith('Bearer ') || !sameSecret(auth.slice(7), this.token)) return refuse(401, 'bad secret')
    if (req.method !== 'POST' || (req.url !== '/list' && req.url !== '/call')) return refuse(404, 'not found')

    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size <= MAX_BODY) {
        chunks.push(chunk)
      } else if (!res.headersSent) {
        refuse(413, 'request too large')
        req.destroy()
      }
    })
    req.on('end', () => {
      if (size > MAX_BODY) return
      if (req.url === '/list') {
        void this.list().then((result) => send(200, result))
        return
      }
      let body: { name?: unknown; args?: unknown } | null
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      } catch {
        return refuse(400, 'body is not JSON')
      }
      if (typeof body?.name !== 'string' || body.name.length > 100) return refuse(400, 'name missing')
      void this.call(body.name, body.args ?? {}).then((result) => send(200, result))
    })
  }

  private listen(port: number): Promise<Server> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => this.handle(req, res))
      server.once('error', reject)
      server.listen(port, '127.0.0.1', () => resolve(server))
    })
  }

  private removeInfo(): void {
    const file = bridgeInfoFile(this.options.home)
    try {
      // Another copy of the app may have replaced it; that one is not ours.
      if (JSON.parse(readFileSync(file, 'utf8')).token === this.token) unlinkSync(file)
    } catch {
      // Already gone.
    }
  }
}
