/**
 * npm run remove:assistant: takes LLM Aggregator out of the chat apps, the same
 * as Tools > Connect Chat Assistant > Disconnect Chat Apps. For when the app is
 * already gone.
 */
import { createServer } from 'vite'

// Vite only loads the TypeScript here; `configFile: false` keeps it from starting the app.
const vite = await createServer({
  configFile: false,
  appType: 'custom',
  logLevel: 'error',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
})
try {
  const { removeWithoutApp } = await vite.ssrLoadModule('/electron/services/assistant/plugins.ts')
  const { assistantHome } = await vite.ssrLoadModule('/electron/services/assistant/files.ts')
  const { removed, manual } = await removeWithoutApp(assistantHome())
  for (const item of removed) console.log(`Removed ${item}`)
  for (const item of manual) console.log(`Still to do by hand: ${item}`)
  if (removed.length + manual.length === 0) console.log('No LLM Aggregator plugin files were found here.')
  console.log(
    'Plugins already installed are removed in each chat app: Claude > Settings > Extensions, ChatGPT > Plugins.',
  )
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
} finally {
  await vite.close()
}
