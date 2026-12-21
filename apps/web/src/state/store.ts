import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { api, live } from '../api/client'
import type { Account, Project, PtyInfo, ServerWsMessage, SessionSummary } from '@rac/shared'
import { reportError } from './api'


export const normalizePath=(path='')=>path.replaceAll('/','\\').replace(/\\+$/,'').toLowerCase()
export function inProject(path:string|undefined,root:string) {
  const folder=normalizePath(path)
  const base=normalizePath(root)
  return folder===base||folder.startsWith(base+'\\')
}
export const folderName=(path='')=>path.split(/[\\/]/).filter(Boolean).at(-1) || 'Chưa có thư mục'
export const sessionUrl=(id:string)=>'/sessions/'+encodeURIComponent(id)
export const accountReady=(a:Account)=>a.loggedIn && !a.quotaExhausted

async function snapshot() {
  const [overview,projects,accounts,sessions,ptys,approvals]=await Promise.all([
    api.overview(),api.projects(),api.accounts(),api.sessions({limit:1000}),api.ptys(),api.approvals()
  ])
  return {overview,projects,accounts,sessions,ptys,approvals}
}
type Data=Awaited<ReturnType<typeof snapshot>>
const empty={projects:[],accounts:[],sessions:[],ptys:[],approvals:[]}
type Store=Omit<Data,'overview'> & {overview?:Data['overview']}
function upsert<T extends {id:string}>(list:T[],item:T) {
  return [item,...list.filter(x=>x.id!==item.id)]
}
function attach(s:SessionSummary,p:PtyInfo):SessionSummary {
  return {...s,live:true,ptyId:p.ptyId,status:p.status,accountId:p.accountId??s.accountId}
}
export function merge(data:Store,event:ServerWsMessage):Store {
  switch(event.type) {
    case 'session': {
      const s=event.session
      return {...data,sessions:upsert(data.sessions,s).sort((a,b)=>Date.parse(b.updatedAt)-Date.parse(a.updatedAt)),
        ptys:data.ptys.map(p=>p.ptyId===s.ptyId?{...p,sessionId:s.id,status:s.status}:p)}
    }
    case 'account':return {...data,accounts:upsert(data.accounts,event.account).sort((a,b)=>a.priority-b.priority)}
    case 'approval':return {...data,approvals:upsert(data.approvals,event.approval)}
    case 'approval-resolved':return {...data,approvals:data.approvals.filter(a=>a.id!==event.id)}
    case 'pty': {
      const p=event.pty
      return {...data,ptys:[p,...data.ptys.filter(x=>x.ptyId!==p.ptyId)],
        sessions:data.sessions.map(s=>s.id===p.sessionId || s.ptyId===p.ptyId?attach(s,p):s)}
    }
    case 'pty-exit':return {...data,ptys:data.ptys.filter(p=>p.ptyId!==event.ptyId),
      approvals:data.approvals.filter(a=>a.ptyId!==event.ptyId),
      sessions:data.sessions.map(s=>s.ptyId===event.ptyId?{...s,live:false,ptyId:undefined,
        status:s.status==='quota'?'quota':event.code?'error':'done'}:s)}
    default:return data
  }
}

export function useStore() {
  const [data,setData]=useState<Store>(empty)
  const [projectId,setId]=useState(()=>localStorage.getItem('rac.project')??'')
  const [ws,setWs]=useState(live.state)
  const [offline,setOffline]=useState(false)
  const [error,setError]=useState('')
  const [revision,bump]=useState(0)
  const [query,setQuery]=useState('')
  const refresh=useCallback(()=>bump(x=>x+1),[])
  const update=useCallback((event:ServerWsMessage)=>setData(old=>merge(old,event)),[])
  const choose=useCallback((p?:Project)=>{
    localStorage.setItem('rac.project',p?.id??'')
    setId(p?.id??'')
    setQuery('')
    if(p) setData(old=>old.projects.some(x=>x.id===p.id)?old:{...old,projects:[p,...old.projects]})
  },[])
  useEffect(()=>{
    let timeout:number|undefined
    const fail=()=>setOffline(true)
    function state(s:typeof ws) {
      setWs(s)
      if(s==='open') {
        clearTimeout(timeout)
        timeout=undefined
        refresh()
      } else if(timeout===undefined) timeout=window.setTimeout(fail,5000)
    }
    window.addEventListener('rac:offline',fail)
    const off=live.onState(state)
    const wake=()=>{if(!document.hidden)live.probe()}
    document.addEventListener('visibilitychange',wake)
    window.addEventListener('pageshow',wake)
    window.addEventListener('online',wake)
    const heartbeat=window.setInterval(wake,25000)
    live.connect()
    state(live.state)
    return ()=>{
      clearTimeout(timeout);clearInterval(heartbeat);off()
      document.removeEventListener('visibilitychange',wake)
      window.removeEventListener('pageshow',wake)
      window.removeEventListener('online',wake)
      window.removeEventListener('rac:offline',fail)
    }
  },[refresh])

  useEffect(()=>{
    let current=true
    let queue:ServerWsMessage[]|undefined=[]
    let timer:number|undefined
    // Replay events received while the REST snapshot was in flight.
    const off=live.on(m=>{
      if(m.type==='chat'||m.type==='output'||m.type==='pong'||m.type==='error') return
      queue?.push(m)
      update(m)
      if(timer===undefined) timer=window.setTimeout(()=>{
        timer=undefined
        Promise.all([api.overview(),api.projects()]).then(([overview,projects])=>{
          if(current) setData(old=>({...old,overview,projects}))
        },reportError)
      },1000)
    })
    snapshot().then(result=>{
      if(!current) return
      setData(queue!.reduce<Store>(merge,result))
      queue=undefined
      setError('')
      if(live.state==='open')setOffline(false)
    },err=>{if(current){queue=undefined;setError(reportError(err))}})
    return ()=>{current=false;off();clearTimeout(timer)}
  },[revision,update])
  const project=data.projects.find(x=>x.id===projectId)
  return {...data,project,choose,ws,offline,error,loading:!data.overview&&!error,query,setQuery,update,
    refresh,revision,retry:()=>{live.connect();refresh()}}
}

export const Context=createContext<ReturnType<typeof useStore>|null>(null)
export function useApp() {
  const value=useContext(Context)
  if(!value) throw new Error('AppProvider required')
  return value
}
