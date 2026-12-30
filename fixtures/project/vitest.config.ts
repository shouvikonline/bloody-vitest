import { fileURLToPath } from 'node:url'
import { defineConfig, mergeConfig } from 'vitest/config'

export default mergeConfig(
  defineConfig({ resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } } }),
  defineConfig({
    test: {
      setupFiles: ['./setup.ts'],
      provide: { key: 'value' } as any,
      env: { MINE: 'yes' },
      testTimeout: 2000
    }
  })
)
