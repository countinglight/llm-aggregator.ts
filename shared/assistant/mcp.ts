/**
 * Model Context Protocol handler: turns JSON-RPC messages from a chat app into
 * command calls. Transport-free; `electron/assistant/server.ts` does the stdio.
 * Every command becomes a tool ("thread.list" -> "thread_list"). `read_guide`
 * and `search_help` are extra and work while the app is closed.
 * Ported from athena-lab (`src/core/commands/mcp.ts`).
 */
import type { CommandInfo, CommandResult } from './registry'
import { searchDocs, type Guide } from './docsSearch'

export interface McpBackend {
  /** The app's commands for an assistant. Throws when the app is not reachable. */
  listCommands(): Promise<CommandInfo[]>
  callCommand(name: string, args: unknown): Promise<CommandResult>
}

export interface McpServerInfo {
  name: string
  version: string
  /** Shown to the chatbot once per conversation. */
  instructions: string
}

type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
interface Request {
  jsonrpc: '2.0'
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

/**
 * What a chat app may run without asking. An unlabelled tool counts as
 * destructive, and ChatGPT then asks before every call. Nothing here reaches
 * beyond this computer's app (openWorldHint).
 */
const hints = (reads: boolean, replaces = false) => ({
  readOnlyHint: reads,
  destructiveHint: replaces,
  openWorldHint: false,
})

/** MCP tool names may hold letters, digits, "_" and "-" only. */
export const toolName = (command: string): string => command.replace(/\./g, '_')

export class McpHandler {
  private names = new Map<string, string>()

  constructor(
    private info: McpServerInfo,
    private backend: McpBackend,
    private guides: Guide[],
  ) {}

  /** Handles one message; returns the reply, or null for a notification. */
  async handle(msg: unknown): Promise<Json | null> {
    if (!msg || typeof msg !== 'object' || (msg as Partial<Request>).jsonrpc !== '2.0' || typeof (msg as Partial<Request>).method !== 'string') {
      return error(null, -32600, 'Invalid request')
    }
    const req = msg as Request
    const isNotification = req.id === undefined
    try {
      const result = await this.dispatch(req)
      return isNotification ? null : { jsonrpc: '2.0', id: req.id ?? null, result }
    } catch (e) {
      if (isNotification) return null
      if (e instanceof RpcError) return error(req.id ?? null, e.code, e.message)
      return error(req.id ?? null, -32603, e instanceof Error ? e.message : String(e))
    }
  }

  private async dispatch(req: Request): Promise<Json> {
    switch (req.method) {
      case 'initialize': {
        const asked = String(req.params?.protocolVersion)
        const protocolVersion = PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0]
        return {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: this.info.name, version: this.info.version },
          instructions: this.info.instructions,
        }
      }
      case 'ping':
        return {}
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return null
      case 'tools/list':
        return { tools: await this.tools() }
      case 'tools/call':
        return this.call(String(req.params?.name ?? ''), req.params?.arguments)
      default:
        throw new RpcError(-32601, `Method not found: ${req.method}`)
    }
  }

  private guideTool(): Json {
    return {
      name: 'read_guide',
      annotations: hints(true),
      description:
        'Read a help page in full: the window and its controls, workflows, import and export, shortcuts, settings and file formats. ' +
        'Use it to answer how the app looks, works or behaves. Pages: ' +
        this.guides.map((g) => `"${g.id}" (${g.title})`).join('; '),
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string', enum: this.guides.map((g) => g.id), description: 'Which page' } },
        required: ['id'],
        additionalProperties: false,
      },
    }
  }

  private searchTool(): Json {
    return {
      name: 'search_help',
      annotations: hints(true),
      description:
        'Find the help passages that answer a question (best first), with the page id to read in full with read_guide.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', maxLength: 200, description: 'A question or a few words' },
          limit: { type: 'integer', minimum: 1, maximum: 12 },
        },
        required: ['query'],
        additionalProperties: false,
      },
    }
  }

  private search(query: string, limit: number): string {
    const hits = searchDocs(this.guides, query, limit)
    if (!hits.length) return 'Nothing matches. Try other words, or read_guide "interface".'
    return hits
      .map(
        (h) =>
          `## ${h.title}${h.section && h.section !== h.title ? ' › ' + h.section : ''} (read_guide "${h.page}")\n\n${h.text.length > 1500 ? h.text.slice(0, 1500) + ' …' : h.text}`,
      )
      .join('\n\n---\n\n')
  }

  private async tools(): Promise<Json[]> {
    const tools: Json[] = [this.guideTool(), this.searchTool()]
    let commands: CommandInfo[] = []
    try {
      commands = await this.backend.listCommands()
    } catch {
      // The app is closed or the bridge is off: offer the guides and one tool
      // that says so, rather than failing the whole list.
      tools.push({
        name: 'app_status',
        annotations: hints(true),
        description: 'Check whether the app is open and lets a chat assistant control it.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      })
      return tools
    }
    this.names.clear()
    for (const c of commands) {
      const n = toolName(c.name)
      this.names.set(n, c.name)
      tools.push({
        name: n,
        description: c.description,
        inputSchema: c.inputSchema as Json,
        annotations: hints(c.reads, c.replaces),
      })
    }
    return tools
  }

  private async call(name: string, args: unknown): Promise<Json> {
    if (name === 'read_guide') {
      const id = args && typeof args === 'object' ? (args as { id?: unknown }).id : undefined
      const g = this.guides.find((x) => x.id === id)
      if (!g) return toolError(`No guide "${String(id)}". Guides: ${this.guides.map((x) => x.id).join(', ')}`)
      return { content: [{ type: 'text', text: g.text }] }
    }
    if (name === 'search_help') {
      const a = (args && typeof args === 'object' ? args : {}) as { query?: unknown; limit?: unknown }
      if (typeof a.query !== 'string' || !a.query.trim()) return toolError('"query" is required')
      const limit = typeof a.limit === 'number' && a.limit >= 1 ? Math.min(12, Math.floor(a.limit)) : 5
      return { content: [{ type: 'text', text: this.search(a.query.slice(0, 200), limit) }] }
    }
    if (!this.names.size) await this.tools()
    const command = this.names.get(name) ?? (name === 'app_status' ? 'app.status' : name.replace(/_/g, '.'))
    let result: CommandResult
    try {
      result = await this.backend.callCommand(command, args ?? {})
    } catch (e) {
      return toolError(e instanceof Error ? e.message : String(e))
    }
    if (!result.ok) return toolError(result.error)
    const text = typeof result.data === 'string' ? result.data : JSON.stringify(result.data, null, 2)
    return { content: [{ type: 'text', text }] }
  }
}

class RpcError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message)
  }
}

function error(id: string | number | null, code: number, message: string): Json {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

function toolError(text: string): Json {
  return { content: [{ type: 'text', text }], isError: true }
}
