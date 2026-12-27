/** Chat assistant: command registry, MCP protocol handler, help pages and search. */
import { describe, expect, it } from 'vitest'
import { guides } from '../../electron/services/assistant/guides'
import { readmeChapters } from '../../electron/services/assistant/manual'
import { searchDocs } from '../../shared/assistant/docsSearch'
import { McpHandler, type McpBackend } from '../../shared/assistant/mcp'
import { CommandRegistry } from '../../shared/assistant/registry'

function registry() {
  const commands = new CommandRegistry()
  commands.register({ name: 'app.status', description: 'Status', reads: true, run: () => ({ open: true }) })
  commands.register({
    name: 'thread.add-qa',
    description: 'Add',
    replaces: true,
    params: {
      id: { type: 'string', description: 'Id', maxLength: 5 },
      position: { type: 'integer', description: 'Where', minimum: 0, maximum: 3, optional: true },
    },
    run: (args) => args,
  })
  return commands
}

describe('CommandRegistry', () => {
  it('refuses bad and repeated names', () => {
    const commands = registry()
    expect(() => commands.register({ name: 'Bad Name', description: '', run: () => 1 })).toThrow('bad command name')
    expect(() => commands.register({ name: 'app.status', description: '', run: () => 1 })).toThrow('twice')
  })

  it.each([
    [{}, '"id" is required'],
    [{ id: 'toolong' }, 'too long'],
    [{ id: 1 }, 'must be text'],
    [{ id: 'a', position: 9 }, 'at most 3'],
    [{ id: 'a', position: 1.5 }, 'whole number'],
    [{ id: 'a', extra: 1 }, 'unknown argument "extra"'],
    ['text', 'must be an object'],
  ])('refuses %j', async (args, error) => {
    expect(await registry().run('thread.add-qa', args)).toEqual({ ok: false, error: expect.stringContaining(error) })
  })

  it('reports a failure instead of throwing', async () => {
    const commands = registry()
    commands.register({ name: 'x', description: '', run: () => { throw new Error('broken') } })
    expect(await commands.run('x', {})).toEqual({ ok: false, error: 'broken' })
    expect(await commands.run('nope', {})).toEqual({ ok: false, error: 'unknown command "nope"' })
  })
})

describe('McpHandler', () => {
  const live: McpBackend = {
    listCommands: async () => registry().list(),
    callCommand: (name, args) => registry().run(name, args),
  }
  const closed: McpBackend = {
    listCommands: async () => { throw new Error('closed') },
    callCommand: async () => { throw new Error('The app is closed.') },
  }
  const ask = async (backend: McpBackend, method: string, params?: object): Promise<any> => {
    const handler = new McpHandler({ name: 'x', version: '1', instructions: 'hi' }, backend, guides)
    return handler.handle({ jsonrpc: '2.0', id: 1, method, params })
  }
  const call = async (backend: McpBackend, name: string, args: object = {}) =>
    (await ask(backend, 'tools/call', { name, arguments: args })).result

  it('agrees on a protocol version it knows', async () => {
    expect((await ask(live, 'initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion).toBe('2025-06-18')
    expect((await ask(live, 'initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion).toBe('2025-11-25')
  })

  it('offers each command as a tool that says whether it only reads or may replace', async () => {
    const { tools } = (await ask(live, 'tools/list')).result
    const byName = Object.fromEntries(tools.map((t: any) => [t.name, t.annotations]))
    expect(byName.app_status).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false })
    expect(byName['thread_add-qa']).toEqual({ readOnlyHint: false, destructiveHint: true, openWorldHint: false })
    expect(tools.every((t: any) => /^[A-Za-z0-9_-]{1,64}$/.test(t.name))).toBe(true)
  })

  it('runs tools and marks refusals as errors', async () => {
    expect(JSON.parse((await call(live, 'thread_add-qa', { id: 'a' })).content[0].text)).toEqual({ id: 'a' })
    expect(await call(live, 'thread_add-qa')).toMatchObject({ isError: true })
  })

  it('still answers help while the app is closed', async () => {
    const { tools } = (await ask(closed, 'tools/list')).result
    expect(tools.map((t: any) => t.name)).toEqual(['read_guide', 'search_help', 'app_status'])
    expect((await call(closed, 'read_guide', { id: 'interface' })).content[0].text).toContain('Threads panel')
    expect((await call(closed, 'search_help', { query: 'export a thread' })).content[0].text).toContain('Export')
    expect(await call(closed, 'app_status')).toMatchObject({ isError: true })
  })

  it('answers unknown methods and malformed messages, and stays silent on notifications', async () => {
    const handler = new McpHandler({ name: 'x', version: '1', instructions: '' }, live, guides)
    expect(await ask(live, 'nope')).toMatchObject({ error: { code: -32601 } })
    expect(await handler.handle('junk')).toMatchObject({ error: { code: -32600 } })
    expect(await handler.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull()
  })
})

describe('help pages', () => {
  it('has the user chapters of the README and not the developer ones', () => {
    const ids = guides.map((g) => g.id)
    expect(ids).toEqual([
      'chat-assistant-guide',
      'interface',
      'what-this-project-does',
      'design-goals',
      'core-user-workflows',
      'structured-paste-and-batch-creation',
      'export-and-import',
      'command-palette-and-menus',
      'settings-and-status',
      'keyboard-shortcuts',
      'getting-started',
      'runtime-configuration',
      'data-model-and-file-format',
      'optional-llm-lens',
      'chat-assistant',
      'license',
    ])
    // Every page can end up at the chat app's provider.
    expect(guides.filter((g) => /[\w.]+@[\w-]+\.\w/.test(g.text)).map((g) => g.id)).toEqual([])
    expect(guides.every((g) => g.text.length > 15)).toBe(true)
  })

  it('does not cut a chapter at a heading inside a code block', () => {
    const pages = readmeChapters('## One\n````md\n```js\n```\n## Not a chapter\n````\nend\n## Two\nx')
    expect(pages.map((p) => p.title)).toEqual(['One', 'Two'])
  })

  it('finds the right chapter for a question', () => {
    expect(searchDocs(guides, 'how do I import a shared conversation link', 3).map((h) => h.page)).toContain('export-and-import')
    expect(searchDocs(guides, 'the of and')).toEqual([])
  })
})
