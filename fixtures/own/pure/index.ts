export * from './parts/one'
export * from './parts/two'
export { three as renamed, default as Third } from './parts/three'
import { four } from './parts/four'
export { four }
export const local = 'local'
