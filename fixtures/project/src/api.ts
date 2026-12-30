import { Id, User } from './types'
export const load = async (id: Id): Promise<User> => ({ id, name: `user ${id}` })
export const other = () => 'other'
