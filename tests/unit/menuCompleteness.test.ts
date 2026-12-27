/**
 * The application menu is the user's last resort, so it must be complete and
 * every item must do something. Links: menu item → appCommands → panel handler.
 */
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '../..')
const appVue = readFileSync(join(root, 'src/App.vue'), 'utf-8')
const mainTs = readFileSync(join(root, 'electron/main.ts'), 'utf-8')
const componentsDir = join(root, 'src/components')
const components = readdirSync(componentsDir).map((f) => readFileSync(join(componentsDir, f), 'utf-8'))

const registry = appVue.slice(appVue.indexOf('const appCommands'), appVue.indexOf('function handleMenuAction'))
const commandIds = [...registry.matchAll(/^ {2}cmd\('([\w.]+)'/gm)].map((m) => m[1])
const panelIds = [...registry.matchAll(/^ {2}cmd\('([\w.]+)', '[^']*'\),$/gm)].map((m) => m[1])
const menuIds = [...mainTs.matchAll(/\bmi\('[^']*', '([\w.]+)'\)/g)].map((m) => m[1])
const handlerIds = components.flatMap((source) =>
  [...source.matchAll(/usePanelCommands\(\{([\s\S]*?)\n\}\)/g)]
    .flatMap((block) => [...block[1].matchAll(/^ {2}'([\w.]+)':/gm)].map((m) => m[1])),
)

describe('application menu', () => {
  it('parses the three sources', () => {
    expect(commandIds.length).toBeGreaterThan(80)
    expect(new Set(commandIds).size).toBe(commandIds.length)
  })

  it('offers every command', () => {
    expect(commandIds.filter((id) => !menuIds.includes(id))).toEqual([])
  })

  it('has no item without a command', () => {
    expect(menuIds.filter((id) => !commandIds.includes(id))).toEqual([])
  })

  it('has exactly one panel handler for each panel-routed command', () => {
    expect([...handlerIds].sort()).toEqual([...panelIds].sort())
  })

  it('uses no native message box, which blocks Quit on macOS while it is open', () => {
    const files = readdirSync(join(root, 'electron'), { recursive: true, encoding: 'utf-8' }).filter((f) => f.endsWith('.ts'))
    expect(files.length).toBeGreaterThan(20)
    const offenders = files.filter((f) => readFileSync(join(root, 'electron', f), 'utf-8').includes('showMessageBox'))
    expect(offenders).toEqual([])
  })
})
