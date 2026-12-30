import { useEffect, useState } from 'react'
import styles from './card.module.css'
import './style.css'

export function Counter({ start = 0, onChange }: { start?: number; onChange?: (n: number) => void }) {
  const [count, setCount] = useState(start)
  const [name, setName] = useState('')
  useEffect(() => { onChange?.(count) }, [count])
  return (
    <section className="card" aria-label="counter">
      <h1 className={styles.title}>Count is {count}</h1>
      <button onClick={() => setCount((n) => n + 1)}>Add one</button>
      <button disabled>Never</button>
      <label>Your name <input value={name} onChange={(e) => setName(e.target.value)} placeholder="name" /></label>
      <p data-testid="greeting">{name ? `Hello, ${name}!` : 'Who are you?'}</p>
      <p className="gone">hidden</p>
    </section>
  )
}
