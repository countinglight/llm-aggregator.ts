import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import PrimeVue from 'primevue/config'
import HelpDialog from '../../src/components/HelpDialog.vue'
import AboutDialog from '../../src/components/AboutDialog.vue'
import { cleanPage, helpGroups } from '../../src/help/pages'

const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)

let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

function open(page: string) {
  wrapper = mount(HelpDialog, {
    props: { page, 'onUpdate:page': (next: string | null) => wrapper?.setProps({ page: next }) },
    global: { plugins: [PrimeVue] },
    attachTo: document.body,
  })
  return wrapper
}

describe('help pages', () => {
  const pages = helpGroups('mac').flatMap((group) => group.pages)

  it('starts with the basics and leaves out pages not meant for a user of the app', () => {
    const ids = pages.map((page) => page.id)
    expect(ids.slice(0, 3)).toEqual(['quick-start', 'interface', 'keyboard-shortcuts'])
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toContain('export-and-import')
    expect(ids).not.toContain('chat-assistant-guide')
    expect(ids).not.toContain('credits')
  })

  it('shows this platform\'s keys', () => {
    expect(pages.find((page) => page.id === 'keyboard-shortcuts')?.text).toContain('`Cmd+N`')
  })

  it('drops links that lead nowhere in the app and keeps web links', () => {
    expect(cleanPage('## Title\n\nSee [Lens](#lens), [notes](doc/a.md), [web](https://a.b).\n<!-- x -->\n\n---'))
      .toBe('See Lens, notes, [web](https://a.b).')
  })
})

describe('HelpDialog', () => {
  it('shows a page, switches pages, and closes', async () => {
    const dialog = open('quick-start')
    await dialog.vm.$nextTick()
    expect(byId('help-content')?.textContent).toContain('Add your first Q&A')

    byId('help-page-keyboard-shortcuts')?.click()
    await dialog.vm.$nextTick()
    expect(byId('help-content')?.querySelector('table')).not.toBeNull()

    byId('help-close')?.click()
    expect(dialog.emitted('update:page')?.at(-1)).toEqual([null])
  })

  it('searches, and a result opens its page', async () => {
    const dialog = open('quick-start')
    await dialog.vm.$nextTick()
    const input = byId('help-search') as HTMLInputElement
    input.value = 'deduplication'
    input.dispatchEvent(new Event('input'))
    await dialog.vm.$nextTick()
    byId('help-content')?.querySelector<HTMLElement>('.help-hit')?.click()
    expect(dialog.emitted('update:page')?.at(-1)).toEqual(['export-and-import'])
  })
})

describe('AboutDialog', () => {
  it('shows the version', async () => {
    window.api.appAbout = async () => ({
      version: '9.8.7', built: '', electron: '1', chromium: '2', node: '3', v8: '4', os: 'macOS 15',
    })
    wrapper = mount(AboutDialog, { global: { plugins: [PrimeVue] }, attachTo: document.body })
    await new Promise((resolve) => setTimeout(resolve))
    expect(byId('about-dialog')?.textContent).toContain('9.8.7')
  })
})
