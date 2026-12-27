#!/usr/bin/env node
/**
 * Copy one platform's packages from dist/ to release-upload/ and write their
 * SHA-256 checksums next to them. Fails when an expected package is missing.
 *
 *   node scripts/create-release-checksums.mjs <mac|win|linux> <arch>
 */
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Must match the artifactName entries in electron-builder.yml.
const suffixes = {
  mac: (arch) => [`mac-${arch}.dmg`, `mac-${arch}.zip`],
  win: (arch) => [`win-${arch}-setup.exe`, `win-${arch}-portable.exe`, `win-${arch}.msi`],
  linux: (arch) => [`linux-${arch}.AppImage`, `linux-${arch}.deb`],
}

const [platform, arch] = process.argv.slice(2)
if (!Object.hasOwn(suffixes, platform ?? '') || !arch) {
  console.error('Usage: node scripts/create-release-checksums.mjs <mac|win|linux> <arch>')
  process.exit(1)
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const prefix = `LLM.Aggregator-${version}`
const names = suffixes[platform](arch).map((suffix) => `${prefix}-${suffix}`)

const missing = names.filter((name) => !existsSync(join(root, 'dist', name)))
if (missing.length > 0) {
  console.error(`Missing from dist/: ${missing.join(', ')}`)
  process.exit(1)
}

const output = join(root, 'release-upload')
mkdirSync(output, { recursive: true })
const lines = names.map((name) => {
  const source = join(root, 'dist', name)
  copyFileSync(source, join(output, name))
  return `${createHash('sha256').update(readFileSync(source)).digest('hex')}  ${name}\n`
})
writeFileSync(join(output, `${prefix}-${platform}-${arch}.sha256`), lines.join(''))
console.log(lines.join(''))
