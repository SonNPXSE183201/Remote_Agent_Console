import { useEffect, useState } from 'react'
import type { ChatUpdate, SessionDetail } from '@rac/shared'
import { api, live } from '../api/client'
import { useApi } from '../state/api'

export function applyChat(data:SessionDetail, event:ChatUpdate):SessionDetail {
  if(event.sessionId!==data.id || event.cursor<(data.cursor??0))return data
  let messages=data.messages
  if(event.messages.length){
    const rows=new Map(messages.map(m=>[m.id,m]))
    for(const m of event.messages)rows.set(m.id,m)
    messages=Array.from(rows.values())
  }
  return {...data,messages,cursor:event.cursor,model:event.model??data.model,activity:event.activity??data.activity}
}

export function watchRequest(data:SessionDetail){
  const pending=data.messages.find(m=>m.tool?.status==='pending')
  const offset=pending && /^o(\d+)\./.exec(pending.id)
  return {type:'watch-chat' as const,sessionId:data.id,cursor:data.cursor??0,
    pendingFrom:offset?Number(offset[1]):undefined}
}

export function useDetail(id:string,pending:boolean) {
  const {data,error,refresh}=useApi(()=>api.session(id),id,!pending)
  const [stream,setStream]=useState<{base:SessionDetail,current:SessionDetail}>()
  useEffect(()=>{
    if(pending)return
    if(!data)return live.onState(s=>{if(s==='open')refresh()})
    let current:SessionDetail=data
    // A PC session has no daemon-owned process to signal that it has exited.
    let idle:number|undefined
    const expire=()=>{
      clearTimeout(idle)
      idle=window.setTimeout(()=>{
        current={...current,activity:undefined}
        setStream({base:data,current})
      },300_000)
    }
    if(current.activity)expire()
    const watch=()=>{
      if(current.cursor!=null)live.send(watchRequest(current))
    }
    const off=live.on(event=>{
      // Agy and the dev fixture expose snapshots only.
      if(current.cursor==null && event.type==='session' && event.session.id===id)refresh()
      if(event.type==='session'&&event.session.id===id){
        current={...current,live:event.session.live,activity:event.session.live?undefined:current.activity}
        setStream({base:data,current})
      }
      if(event.type!=='chat'||event.sessionId!==id)return
      if(event.reset){refresh();return}
      current=applyChat(current,current.live?{...event,activity:undefined}:event)
      if(event.activity&&current.activity)expire()
      setStream({base:data,current})
    })
    const state=live.onState(s=>{
      if(s==='open'){
        if(current.cursor==null)refresh()
        else watch()
      }
    })
    const wake=()=>{if(!document.hidden)watch()}
    document.addEventListener('visibilitychange',wake)
    window.addEventListener('pageshow',wake)
    watch()
    return ()=>{
      clearTimeout(idle);off();state()
      document.removeEventListener('visibilitychange',wake)
      window.removeEventListener('pageshow',wake)
      if(current.cursor!=null)live.send({type:'unwatch-chat',sessionId:id})
    }
  },[data,id,pending,refresh])
  return {data:stream&&stream.base===data?stream.current:data,error,refresh}
}
