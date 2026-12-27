/** What this copy of the app is and runs on, for Help → About. */
import { app } from 'electron'
import type { AboutInfo } from '../preload'

/** Set by the Vite configs; absent in unit tests. */
declare const __BUILD_DATE__: string | undefined

const OS_NAMES: Partial<Record<NodeJS.Platform, string>> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }

export function aboutApp(): AboutInfo {
  return {
    version: app.getVersion(),
    built: typeof __BUILD_DATE__ === 'string' ? __BUILD_DATE__ : '',
    electron: process.versions.electron,
    chromium: process.versions.chrome,
    node: process.versions.node,
    v8: process.versions.v8,
    os: `${OS_NAMES[process.platform] ?? process.platform} ${process.getSystemVersion()} (${process.arch})`,
  }
}
