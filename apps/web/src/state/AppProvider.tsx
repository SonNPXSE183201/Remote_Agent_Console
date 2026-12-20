import type { ReactNode } from 'react'
import { Context, useStore } from './store'

export function AppProvider({children}:{children:ReactNode}) {
  const store=useStore()
  return <Context.Provider value={store}>{children}</Context.Provider>
}
