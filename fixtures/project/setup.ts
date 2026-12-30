import '@testing-library/jest-dom/vitest'
import { afterEach, beforeAll, beforeEach, expect, vi } from 'vitest'

const g = globalThis as any
g.log = []
beforeAll(() => { g.log.push('beforeAll') })
beforeEach(() => { g.log.push('beforeEach') })
afterEach(() => { g.log.push('afterEach') })
expect.extend({ toBeEven: (n: number) => ({ pass: n % 2 === 0, message: () => `${n} is odd` }) })
expect.addSnapshotSerializer({ test: (value) => value instanceof Date, serialize: () => 'A DATE' })
vi.mock('./src/dep', () => ({ dep: 'from setup' }))
