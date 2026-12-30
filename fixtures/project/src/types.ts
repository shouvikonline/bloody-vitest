export interface User { id: number; name: string }
export type Id = User['id']
export enum Role { Admin, Guest }
export const NOBODY: User = { id: 0, name: 'nobody' }
