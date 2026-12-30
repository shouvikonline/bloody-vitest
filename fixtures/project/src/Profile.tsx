import React, { FC, useEffect, useState } from 'react'
import { load, User } from './index'
import './box.css'
import styles from './box.module.css'
import icon from './icon.svg'

export const Profile: FC<{ id: number }> = ({ id }) => {
  const [user, setUser] = useState<User | null>(null)
  useEffect(() => { load(id).then(setUser) }, [id])
  return <div className={styles.box}>{user ? <h1>{user.name}</h1> : <p>loading</p>}<img src={icon} /></div>
}
