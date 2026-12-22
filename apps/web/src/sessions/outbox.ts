import { useSyncExternalStore } from 'react'

// Messages typed while an earlier one is still being delivered wait here instead of locking the
// composer. One queue per PTY, kept outside React so switching tabs (Chat/Terminal/Files) keeps it.
// The daemon pastes each message into the agent CLI right away; the CLI itself decides whether to
// run it now (steer) or after the current turn (its own queue).

// 'delivered': pasted into the CLI, but a busy agent keeps it in its own queue and writes it to the
// transcript only when it picks it up. Keep showing it until then, so it never seems to vanish.
export type Outgoing = { id:number; text:string; state:'waiting'|'sending'|'delivered'|'failed'; error?:string; seen?:number }
type Said = { role:string; text:string }

const norm=(text:string)=>text.replace(/\s+/g,' ').trim()
/** How many user messages in the transcript carry this text. */
export function mentions(messages:readonly Said[], text:string){
  const want=norm(text)
  return messages.filter(m=>m.role==='user'&&norm(m.text).includes(want)).length
}
type Send = (ptyId:string, text:string) => Promise<unknown>
type Queue = { items:Outgoing[]; running:boolean }

const queues=new Map<string,Queue>()
const transcripts=new Map<string,readonly Said[]>()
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
        // Count copies already in the transcript first: the message is "picked up" once one more appears.
        const seen=mentions(transcripts.get(ptyId)??[],item.text)
        await send(ptyId,item.text)
        emit(ptyId,queue(ptyId).items.map(i=>i.id===item.id?{...i,state:'delivered',seen}:i))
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
    /** Feed the latest transcript; delivered messages the agent has picked up leave the list. */
    settle(ptyId:string, messages:readonly Said[]){
      transcripts.set(ptyId,messages)
      const q=queues.get(ptyId)
      if(!q)return
      const items=q.items.filter(i=>i.state!=='delivered'||mentions(messages,i.text)<=(i.seen??0))
      if(items.length!==q.items.length)emit(ptyId,items)
    },
    /** Drop a message not yet handed to the daemon (returns its text for editing), or hide a delivered one. */
    remove(ptyId:string, id:number){
      const item=queue(ptyId).items.find(i=>i.id===id)
      if(!item||item.state==='sending')return undefined
      emit(ptyId,queue(ptyId).items.filter(i=>i.id!==id))
      if(item.state==='delivered')return undefined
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
