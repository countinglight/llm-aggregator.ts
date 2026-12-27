/** Application-menu commands must act on the same rows the context menus do. */
import { flushPromises, shallowMount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import QAListPanel from '../../src/components/QAListPanel.vue'
import ThreadsPanel from '../../src/components/ThreadsPanel.vue'
import ItemPickerDialog from '../../src/components/ItemPickerDialog.vue'
import { runPanelCommand } from '../../src/composables/usePanelCommands'
import { useQAStore } from '../../src/stores/qaStore'
import { useThreadStore } from '../../src/stores/threadStore'
import type { QAPairData } from '../../electron/preload'

const { toastAdd, confirmRequire } = vi.hoisted(() => ({ toastAdd: vi.fn(), confirmRequire: vi.fn() }))
vi.mock('primevue/usetoast', () => ({ useToast: () => ({ add: toastAdd }) }))
vi.mock('primevue/useconfirm', () => ({ useConfirm: () => ({ require: confirmRequire }) }))

const qa = (id: string): QAPairData => ({
  id, filepath: '', title: id, source: 'claude', url: '', tags: [],
  timestamp: '2026-01-01T00:00:00Z', version: 1, question: id, answer: id,
} as QAPairData)

const fire = async (name: string) => {
  runPanelCommand(name)
  await flushPromises()
}

let wrapper: VueWrapper
beforeEach(() => {
  toastAdd.mockClear()
  confirmRequire.mockClear()
  useThreadStore().threads = {
    t1: { name: 'Alpha', items: ['a', 'b', 'c'] },
    t2: { name: 'Beta', items: [] },
  }
  useQAStore().pairs = { a: qa('a'), b: qa('b'), c: qa('c') }
})
afterEach(() => wrapper.unmount())

describe('thread menu commands', () => {
  const rows = () => wrapper.findAll('.thread-item:not(.thread-item--virtual)')

  it('exports the viewed thread even though a Q&A is selected too', async () => {
    window.api.exportThread = vi.fn(async () => null)
    wrapper = shallowMount(ThreadsPanel)
    await rows()[0].trigger('click')
    expect(useQAStore().selectedPairId).toBe('a')
    await fire('thread.export')
    expect(window.api.exportThread).toHaveBeenCalledWith('t1')
  })

  it('targets all highlighted threads', async () => {
    window.api.exportThread = vi.fn(async () => null)
    wrapper = shallowMount(ThreadsPanel)
    await rows()[0].trigger('click')
    await rows()[1].trigger('click', { ctrlKey: true })
    await fire('thread.export')
    expect(vi.mocked(window.api.exportThread).mock.calls).toEqual([['t1'], ['t2']])
  })

  it('deletes the thread opened last, not a stale highlight, and names it', async () => {
    wrapper = shallowMount(ThreadsPanel)
    await rows()[0].trigger('click')
    useThreadStore().selectThread('t2')
    await flushPromises()
    await fire('thread.delete')
    expect(confirmRequire.mock.calls[0][0].message).toContain('"Beta"')
  })

  it('says so when no thread is selected', async () => {
    wrapper = shallowMount(ThreadsPanel)
    await fire('thread.delete')
    expect(confirmRequire).not.toHaveBeenCalled()
    expect(toastAdd.mock.calls[0][0].summary).toBe('No thread selected')
  })
})

describe('Q&A menu commands', () => {
  const highlightTwo = async () => {
    useThreadStore().selectThread('t1')
    wrapper = shallowMount(QAListPanel)
    const rows = wrapper.findAll('.qa-item')
    await rows[0].trigger('click')
    await rows[1].trigger('click', { ctrlKey: true })
  }

  it('deletes every highlighted Q&A, stating the count', async () => {
    await highlightTwo()
    await fire('qa.delete')
    expect(confirmRequire.mock.calls[0][0].message).toContain('Delete 2 selected')
  })

  it.each([
    ['move', ['c'], ['a', 'b']],
    ['copy', ['a', 'b', 'c'], ['a', 'b']],
  ])('%s sends the highlighted Q&As to the picked thread', async (mode, t1, t2) => {
    await highlightTwo()
    await fire(`qa.${mode}ToThread`)
    const picker = wrapper.getComponent(ItemPickerDialog)
    expect(picker.props()).toMatchObject({ visible: true, options: [{ id: 't2', name: 'Beta' }] })
    expect(picker.props('header')).toContain('2 Q&As')
    picker.vm.$emit('submit', 't2')
    await flushPromises()
    expect(useThreadStore().threads.t1.items).toEqual(t1)
    expect([...useThreadStore().threads.t2.items].sort()).toEqual(t2)
  })

  it('removes the highlighted Q&As from the open thread only', async () => {
    await highlightTwo()
    await fire('qa.removeFromThread')
    expect(useThreadStore().threads.t1.items).toEqual(['c'])
    expect(Object.keys(useQAStore().pairs)).toHaveLength(3)
  })

  it('favorites the whole selection, then unfavorites it', async () => {
    await highlightTwo()
    useQAStore().favoritePairIds = ['a']
    await fire('qa.toggleFavorite')
    expect(useQAStore().favoritePairIds).toEqual(['a', 'b'])
    await fire('qa.toggleFavorite')
    expect(useQAStore().favoritePairIds).toEqual([])
  })
})
