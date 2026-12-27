#!/usr/bin/env node
/**
 * Run the @smoke specs against the packaged app in dist/ instead of the
 * development build, to catch files that packaging left out.
 *
 *   node scripts/smoke-test-package.mjs <mac|win|linux> [arch]
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [platform, arch = process.arch] = process.argv.slice(2)
const root = join(dirname(fileURLToPath(import.meta.url)), '..')

// electron-builder leaves the architecture out of the folder name for x64.
const suffix = arch === 'x64' ? '' : `-${arch}`
const executables = {
  mac: [`mac${suffix}`, 'LLM Aggregator.app', 'Contents', 'MacOS', 'LLM Aggregator'],
  win: [`win${suffix}-unpacked`, 'LLM Aggregator.exe'],
  linux: [`linux${suffix}-unpacked`, 'llm-aggregator'],
}
if (!Object.hasOwn(executables, platform ?? '')) {
  console.error('Usage: node scripts/smoke-test-package.mjs <mac|win|linux> [arch]')
  process.exit(1)
}

const executable = join(root, 'dist', ...executables[platform])
if (!existsSync(executable)) {
  console.error(`No packaged app at ${executable}. Run npm run electron:build:${platform} first.`)
  process.exit(1)
}

console.log(`Smoke testing ${executable}`)
const playwright = createRequire(import.meta.url).resolve('@playwright/test/cli')
const { status } = spawnSync(
  process.execPath,
  [playwright, 'test', '--project=electron', '--grep', '@smoke', '--reporter=list'],
  {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, LLM_AGGREGATOR_E2E_EXECUTABLE: executable },
  },
)
process.exit(status ?? 1)
