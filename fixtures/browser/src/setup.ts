import { afterEach } from 'vitest'
;(globalThis as any).fromSetup = 'yes'
afterEach(() => { document.body.classList.remove('dirty') })
