/**
 * Routes a command from the central registry (`appCommands` in `src/App.vue`)
 * to the panel that owns the state it acts on. A command declared there without
 * its own `run` is dispatched here by id; exactly one mounted panel handles it.
 * `tests/unit/menuCompleteness.test.ts` checks that every such id has a handler.
 */
import { onMounted, onUnmounted } from 'vue'

const EVENT = 'llm:command'

export function runPanelCommand(id: string): void {
  window.dispatchEvent(new CustomEvent<string>(EVENT, { detail: id }))
}

export function usePanelCommands(handlers: Record<string, () => void>): void {
  const onCommand = (event: Event) => handlers[(event as CustomEvent<string>).detail]?.()
  onMounted(() => window.addEventListener(EVENT, onCommand))
  onUnmounted(() => window.removeEventListener(EVENT, onCommand))
}
