import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'

// The same project runs in Chromium under vitest and in Blood Browser under Bloody Vitest.
export default defineConfig({
  test: {
    include: ['t/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/setup.ts'],
    browser: { enabled: true, headless: true, provider: playwright(), instances: [{ browser: 'chromium' }], screenshotFailures: false }
  }
})
