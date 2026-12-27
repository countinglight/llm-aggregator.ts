import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

/**
 * Root Vitest config; it also keeps Vitest from falling back to
 * `vite.config.mts`, which carries the Electron build plugins.
 *
 * Two Vitest projects under one aggregate `npm test` (plan section 14.1):
 *  - "unit"     — Electron main-process / pure-logic code in Node.js (no DOM).
 *  - "renderer" — Vue composables/components in jsdom, with @vue/test-utils,
 *                 a fresh Pinia + typed fake `window.api` reset before each test.
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          environment: 'node',
          include: ['tests/unit/**/*.test.ts'],
        },
      },
      {
        plugins: [vue()],
        test: {
          name: 'renderer',
          environment: 'jsdom',
          include: ['tests/renderer/**/*.test.ts'],
          setupFiles: ['tests/renderer/setup.ts'],
        },
      },
    ],
  },
})
