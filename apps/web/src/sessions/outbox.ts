import { useSyncExternalStore } from 'react'

// Messages typed while an earlier one is still being delivered wait here instead of locking the
// composer. One queue per PTY, kept outside React so switching tabs (Chat/Terminal/Files) keeps it.
// The daemon pastes each message into the agent CLI right away; the CLI itself decides whether to
// run it now (steer) or after the current turn (its own queue).

export type Outgoing = { id:number; text:string; state:'waiting'|'sending'|'failed'; error?:string }
type Send = (ptyId:string, text:string) => Promise<unknown>
type Queue = { items:Outgoing[]; running:boolean }

const queues=new Map<string,Queue>()
const listeners=new Set<()=>void>()
const empty:Outgoing[]=[]
let nextId=1

function queue(ptyId:string){
  let q=queues.get(ptyId)
  if(!q)queues.set(ptyId,q={items:[],running:false})
  return q
}
function emit(ptyId:string, items:Outgoing[]){
  const q=queue(ptyId)
  q.items=items
  if(!items.length&&!q.running)queues.delete(ptyId)
  for(const l of listeners)l()
}

async function drain(ptyId:string, send:Send, describe:(err:unknown)=>string){
  const q=queue(ptyId)
  if(q.running)return
  q.running=true
  try{
    for(;;){
      const item=queue(ptyId).items.find(i=>i.state==='waiting')
      if(!item)break
      emit(ptyId,queue(ptyId).items.map(i=>i.id===item.id?{...i,state:'sending'}:i))
      try{
        await send(ptyId,item.text)
        emit(ptyId,queue(ptyId).items.filter(i=>i.id!==item.id))
      }catch(err){
        // Stop here so later messages never overtake one that failed; the user retries or drops it.
        emit(ptyId,queue(ptyId).items.map(i=>i.id===item.id?{...i,state:'failed',error:describe(err)}:i))
        break
      }
    }
  }finally{
    const q=queues.get(ptyId)
    if(q){q.running=false;if(!q.items.length)queues.delete(ptyId)}
    for(const l of listeners)l()
  }
}

export function createOutbox(send:Send, describe:(err:unknown)=>string){
  return {
    enqueue(ptyId:string, text:string){
      emit(ptyId,[...queue(ptyId).items,{id:nextId++,text,state:'waiting'}])
      void drain(ptyId,send,describe)
    },
    retry(ptyId:string, id:number){
      emit(ptyId,queue(ptyId).items.map(i=>i.id===id?{id:i.id,text:i.text,state:'waiting'}:i))
      void drain(ptyId,send,describe)
    },
    /** Only messages not yet handed to the daemon can be dropped. Returns the text for editing. */
    remove(ptyId:string, id:number){
      const item=queue(ptyId).items.find(i=>i.id===id)
      if(!item||item.state==='sending')return undefined
      emit(ptyId,queue(ptyId).items.filter(i=>i.id!==id))
      // A failed head was blocking the rest: carry on with them.
      void drain(ptyId,send,describe)
      return item.text
    },
    items:(ptyId:string)=>queues.get(ptyId)?.items??empty,
  }
}

export function subscribe(listener:()=>void){
  listeners.add(listener)
  return ()=>{listeners.delete(listener)}
}

export function useOutbox(outbox:ReturnType<typeof createOutbox>, ptyId:string|undefined){
  return useSyncExternalStore(subscribe,()=>ptyId?outbox.items(ptyId):empty)
}
