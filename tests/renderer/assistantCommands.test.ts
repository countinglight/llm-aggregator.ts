/** What a chat assistant can do through the real stores, and what it is refused. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ACTS_AT_ONCE, createAssistantCommands } from '../../src/assistant/commands'
import { useQAStore } from '../../src/stores/qaStore'
import { useTagStore } from '../../src/stores/tagStore'
import { useThreadStore } from '../../src/stores/threadStore'
import { useUIStore } from '../../src/stores/uiStore'
import type { CommandRegistry } from '../../shared/assistant/registry'
import type { QAPairData } from '../../electron/preload'

const qa = (id: string, over: Partial<QAPairData> = {}) => ({
  id, filepath: '', title: `Title ${id}`, source: 'claude', url: '', tags: [],
  timestamp: '2026-01-01T00:00:00Z', version: 1, question: `Q ${id}`, answer: `A ${id}`, ...over,
} as QAPairData)

const menuRun = vi.fn()
const menu = ['view.darkMode', 'qa.delete', 'lens.run', 'lens.brief', 'qa.suggest'].map((id) => ({
  id, label: id, shortcut: '', run: () => menuRun(id),
}))
let commands: CommandRegistry
let lens = false

beforeEach(() => {
  menuRun.mockClear()
  lens = false
  useThreadStore().threads = {
    t1: { name: 'Alpha', items: ['a', 'b'], tags: ['ml'], updatedAt: '2026-01-01' },
    t2: { name: 'Beta', items: [], updatedAt: '2026-02-01' },
  }
  useQAStore().pairs = { a: qa('a'), b: qa('b'), loose: qa('loose', { answer: 'x'.repeat(50_000) }) }
  commands = createAssistantCommands({ menu, isAvailable: (id) => lens || !id.startsWith('lens.') })
})

const ok = async (name: string, args: object = {}): Promise<any> => {
  const result = await commands.run(name, args)
  if (!result.ok) throw new Error(result.error)
  return result.data
}
const refused = async (name: string, args: object = {}) => {
  const result = await commands.run(name, args)
  return result.ok ? 'was allowed' : result.error
}

describe('reading', () => {
  it('searches without touching the window', async () => {
    vi.spyOn(window.api, 'searchQuery').mockResolvedValue(['a', 'gone', 'loose'])
    const found = await ok('archive.search', { query: 'x' })
    expect(found.total).toBe(3)
    expect(found.results.map((r: any) => [r.id, r.threads.length])).toEqual([['a', 1], ['loose', 0]])
    expect(useUIStore().searchQuery).toBe('')
  })

  it('lists threads newest first, filtered and paged', async () => {
    expect((await ok('thread.list')).threads.map((t: any) => t.id)).toEqual(['t2', 't1'])
    expect((await ok('thread.list', { tag: 'ML' })).threads.map((t: any) => t.id)).toEqual(['t1'])
    expect((await ok('thread.list', { limit: 1, offset: 1 })).threads.map((t: any) => t.id)).toEqual(['t1'])
  })

  it('gives a long answer in parts', async () => {
    let offset: number | null = 0
    let answer = ''
    while (offset !== null) {
      const part: any = await ok('qa.read', { id: 'loose', offset })
      answer += part.answer
      offset = part.nextOffset
    }
    expect(answer).toHaveLength(50_000)
  })

  it('waits for the archive to load', async () => {
    const store = useQAStore()
    store.isLoading = true
    const reading = ok('qa.read', { id: 'late' })
    store.pairs.late = qa('late')
    store.isLoading = false
    expect((await reading).title).toBe('Title late')
  })
})

describe('changing', () => {
  it('saves a Q&A into a thread', async () => {
    const create = vi.spyOn(window.api, 'qaCreate').mockResolvedValue(qa('new'))
    await ok('qa.create', { title: ' T ', question: 'q', answer: 'a', tags: 'One, two,one', thread: 't2' })
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ title: 'T', source: 'manual', tags: ['one', 'two'] }))
    expect(useThreadStore().threads.t2.items).toEqual(['new'])
  })

  it('checks the thread before it saves anything', async () => {
    const create = vi.spyOn(window.api, 'qaCreate')
    expect(await refused('qa.create', { title: 'T', question: 'q', answer: 'a', thread: 'nope' })).toContain('no thread')
    expect(create).not.toHaveBeenCalled()
  })

  it('follows the tag rules', async () => {
    const tags = useTagStore()
    tags.tags = { 'machine learning': { aliases: ['ml'] } } as unknown as typeof tags.tags
    tags.enforcement = 'strict'
    expect((await ok('thread.create', { name: 'N', tags: 'ML' })).qas).toBe(0)
    expect(Object.values(useThreadStore().threads).at(-1)?.tags).toEqual(['machine learning'])
    expect(await refused('thread.update', { id: 't1', tags: 'ml, brand new' })).toContain('Not in it: brand new')
  })

  it('updates only the fields given', async () => {
    const update = vi.spyOn(window.api, 'qaUpdate').mockResolvedValue(qa('a'))
    await ok('qa.update', { id: 'a', answer: 'better' })
    expect(update).toHaveBeenCalledWith('a', { answer: 'better' })
    expect(await refused('qa.update', { id: 'a' })).toContain('at least one field')
  })

  it('keeps every change when several arrive at once', async () => {
    await Promise.all([
      ok('thread.add-qa', { id: 't2', qa: 'a' }),
      ok('thread.add-qa', { id: 't2', qa: 'b' }),
      ok('thread.update', { id: 't2', name: 'Gamma' }),
    ])
    expect(useThreadStore().threads.t2).toMatchObject({ name: 'Gamma', items: ['a', 'b'] })
  })

  it('leaves the Q&A in the archive when it leaves a thread', async () => {
    await ok('thread.remove-qa', { id: 't1', qa: 'a' })
    expect(useThreadStore().threads.t1.items).toEqual(['b'])
    expect(useQAStore().pairs.a).toBeDefined()
  })
})

describe('the window', () => {
  it('opens a Q&A in its thread, or in the whole list', async () => {
    expect(await ok('ui.open-qa', { id: 'b' })).toMatchObject({ openThread: { id: 't1' }, openQA: { id: 'b' } })
    expect(await ok('ui.open-qa', { id: 'loose' })).toMatchObject({ view: 'all Q&As', openQA: { id: 'loose' } })
  })

  it('does not disturb someone who is editing', async () => {
    const [store, ui] = [useQAStore(), useUIStore()]
    store.selectedPairId = 'a'
    ui.isEditing = true
    for (const [name, args] of [
      ['ui.open-qa', { id: 'b' }], ['ui.open-thread', { id: 't2' }], ['ui.search', { query: 'x' }],
      ['qa.update', { id: 'a', title: 'x' }],
    ] as const) expect(await refused(name, args)).toContain('is editing')
    expect(store.selectedPairId).toBe('a')
  })

  it('runs menu commands, and keeps those that act at once behind the marked command', async () => {
    await ok('menu.run', { id: 'qa.delete' })
    expect(menuRun).toHaveBeenCalledWith('qa.delete')
    expect(await refused('menu.run', { id: 'qa.suggest' })).toContain('must be one of')
    await ok('menu.run-and-change', { id: 'qa.suggest' })
    expect(await refused('menu.run', { id: 'lens.brief' })).toContain('not available')
    lens = true
    await ok('menu.run', { id: 'lens.brief' })
  })
})

describe('safety', () => {
  it('has no command that deletes, merges or resets', () => {
    const names = commands.list().map((c) => c.name)
    expect(names.filter((n) => /delete|merge|reset|erase/.test(n))).toEqual([])
    expect(names).toHaveLength(18)
  })

  it('marks what overwrites or costs money, so the chat app asks first', () => {
    const marked = commands.list().filter((c) => c.replaces).map((c) => c.name)
    expect(marked).toEqual(['menu.run-and-change', 'qa.update', 'thread.remove-qa', 'thread.update'])
    expect(commands.list().filter((c) => c.reads && c.replaces)).toEqual([])
  })

  it('names only real menu commands as acting at once', async () => {
    const { readFileSync } = await import('fs')
    const app = readFileSync('src/App.vue', 'utf8')
    expect(ACTS_AT_ONCE.filter((id) => !app.includes(`cmd('${id}'`))).toEqual([])
  })
})
