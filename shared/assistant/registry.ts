/**
 * Commands a chat assistant may call: named, typed, checked functions. The
 * renderer registers them (`src/assistant/commands.ts`); the MCP server hands
 * the list to the chat app. Parameters use a small subset of JSON Schema.
 * Ported from athena-lab (`src/core/commands/registry.ts`).
 */

export type ParamType = 'string' | 'number' | 'integer' | 'boolean'

export interface ParamSpec {
  type: ParamType
  description: string
  /** Allowed values (strings only). */
  enum?: readonly string[]
  minimum?: number
  maximum?: number
  /** Longest string accepted. Default 20 000 characters. */
  maxLength?: number
  optional?: boolean
}

export interface CommandDef {
  /** Dotted name, for example "thread.read". Letters, digits, dots and dashes. */
  name: string
  /** One line a person (or a chatbot) reads to choose the command. */
  description: string
  params?: Record<string, ParamSpec>
  /** Only looks: changes nothing in the app or on disk. */
  reads?: boolean
  /** Can overwrite or delete something the person made, so a chat app should ask first. */
  replaces?: boolean
  run(args: Record<string, unknown>): unknown | Promise<unknown>
}

export type CommandResult = { ok: true; data: unknown } | { ok: false; error: string }

export class CommandError extends Error {}

const NAME = /^[a-z][a-z0-9-]*(\.[a-z0-9-]+)*$/
const DEFAULT_MAX_LENGTH = 20_000

/** Checks arguments against a command's parameters; returns clean arguments or throws. */
export function checkArgs(def: CommandDef, raw: unknown): Record<string, unknown> {
  const args = raw === undefined || raw === null ? {} : raw
  if (typeof args !== 'object' || Array.isArray(args)) throw new CommandError('arguments must be an object')
  const params = def.params ?? {}
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(args as object)) {
    if (!(key in params))
      throw new CommandError(`unknown argument "${key}" (expected: ${Object.keys(params).join(', ') || 'none'})`)
  }
  for (const [key, spec] of Object.entries(params)) {
    const v = (args as Record<string, unknown>)[key]
    if (v === undefined || v === null) {
      if (!spec.optional) throw new CommandError(`"${key}" is required`)
      continue
    }
    switch (spec.type) {
      case 'string': {
        if (typeof v !== 'string') throw new CommandError(`"${key}" must be text`)
        if (v.length > (spec.maxLength ?? DEFAULT_MAX_LENGTH)) throw new CommandError(`"${key}" is too long`)
        if (spec.enum && !spec.enum.includes(v))
          throw new CommandError(`"${key}" must be one of: ${spec.enum.join(', ')}`)
        break
      }
      case 'number':
      case 'integer': {
        if (typeof v !== 'number' || !Number.isFinite(v)) throw new CommandError(`"${key}" must be a number`)
        if (spec.type === 'integer' && !Number.isInteger(v)) throw new CommandError(`"${key}" must be a whole number`)
        if (spec.minimum !== undefined && v < spec.minimum)
          throw new CommandError(`"${key}" must be at least ${spec.minimum}`)
        if (spec.maximum !== undefined && v > spec.maximum)
          throw new CommandError(`"${key}" must be at most ${spec.maximum}`)
        break
      }
      case 'boolean':
        if (typeof v !== 'boolean') throw new CommandError(`"${key}" must be true or false`)
        break
    }
    out[key] = v
  }
  return out
}

/** JSON Schema for a command's arguments (what MCP calls inputSchema). */
export function inputSchema(def: CommandDef): Record<string, unknown> {
  const properties: Record<string, unknown> = {}
  const required: string[] = []
  for (const [key, s] of Object.entries(def.params ?? {})) {
    const p: Record<string, unknown> = { type: s.type, description: s.description }
    if (s.enum) p.enum = [...s.enum]
    if (s.minimum !== undefined) p.minimum = s.minimum
    if (s.maximum !== undefined) p.maximum = s.maximum
    if (s.type === 'string') p.maxLength = s.maxLength ?? DEFAULT_MAX_LENGTH
    properties[key] = p
    if (!s.optional) required.push(key)
  }
  return { type: 'object', properties, required, additionalProperties: false }
}

export interface CommandInfo {
  name: string
  description: string
  reads: boolean
  replaces: boolean
  inputSchema: Record<string, unknown>
}

export class CommandRegistry {
  private defs = new Map<string, CommandDef>()

  register(def: CommandDef): void {
    if (!NAME.test(def.name)) throw new Error(`bad command name "${def.name}"`)
    if (this.defs.has(def.name)) throw new Error(`command "${def.name}" is registered twice`)
    this.defs.set(def.name, def)
  }

  /** Every command, sorted by name. */
  list(): CommandInfo[] {
    return [...this.defs.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((d) => ({
        name: d.name,
        description: d.description,
        reads: !!d.reads,
        replaces: !!d.replaces,
        inputSchema: inputSchema(d),
      }))
  }

  /** Runs a command. Never throws: a refusal or failure comes back as { ok: false }. */
  async run(name: string, args: unknown): Promise<CommandResult> {
    const def = this.defs.get(name)
    if (!def) return { ok: false, error: `unknown command "${name}"` }
    try {
      const data = await def.run(checkArgs(def, args))
      return { ok: true, data: data === undefined ? null : data }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }
}
