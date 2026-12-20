import { createContext, useContext } from 'react'
import type { AgentKind, Project, PtyInfo } from '@rac/shared'

export type Mode='chat'|'terminal'|'both'
type Actions={
  switcher:(anchor?:HTMLElement|null)=>void
  newSession:(project?:Project,agent?:AgentKind)=>void
  openPty:(p:PtyInfo,mode?:Mode)=>void
}
export const Context=createContext<Actions|null>(null)
export const useDialogs=()=>useContext(Context)!

