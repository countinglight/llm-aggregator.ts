/**
 * Some chat apps drop `ELECTRON_RUN_AS_NODE` when they start a plugin's server,
 * so the whole app starts instead. Then run only the server: no window, no
 * second copy of the app.
 */
import { spawn } from 'child_process'
import { app } from 'electron'

/** The chat server's path when this process was started to run it. */
export const requestedChatServer = (argv: string[]): string | undefined =>
  argv.slice(1).find((arg) => /[\\/]llm-aggregator[\\/](?:.*[\\/])?server[\\/]index\.cjs$/.test(arg))

export function runChatServer(file: string): void {
  app.dock?.hide()
  const server = spawn(process.execPath, [file], {
    stdio: 'inherit',
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  })
  server.on('exit', (code) => app.exit(code ?? 0))
  server.on('error', () => app.exit(1))
}
