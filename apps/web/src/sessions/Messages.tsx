import { useLayoutEffect, useRef, useState } from 'react'
import type { ChatMessage, SessionDetail, ToolCall } from '@rac/shared'
import { api } from '../api/client'
import { useAction } from '../state/api'
import { useApp } from '../state/store'
import { AgentAvatar, agentNames, Button, EmptyState, Icon } from '../ui'
import { Approval } from './Approval'
import { Markdown } from './Markdown'

function Diff({diff,file}:{diff:string;file?:string}) {
  const lines=diff.split('\n')
  const plus=lines.filter(x=>/^\+(?!\+\+)/.test(x)).length
  const minus=lines.filter(x=>/^-(?!--)/.test(x)).length
  return <div className="diff"><div className="row"><Icon name="doc" size={16}/>
    <span className="truncate grow">{file||'Thay đổi'}</span><b className="green">+{plus}</b><b className="red">−{minus}</b></div>
    <pre>{lines.map((l,i)=><span key={i} className={l.startsWith('+')?'added':l.startsWith('-')?'removed':''}>{l+'\n'}</span>)}</pre>
  </div>
}

function Tool({tool:t,text}:{tool:ToolCall;text:string}) {
  return <>{(!t.diff||t.output||text)&&<details className="tool">
    <summary className="row"><Icon name="chevron-right" size={14}/><Icon name="terminal" size={16}/>
      <b className="truncate">{t.name}</b><code className="grow truncate">{t.input}</code>
      <Icon name={t.status==='error'?'xmark':t.status==='ok'?'checkmark':'clock'} size={16}
        className={t.status==='error'?'red':t.status==='ok'?'green':''}/></summary>
    <pre>{[t.input,t.output||(text!==t.name?text:'')].filter(Boolean).join('\n')||'Đang thực hiện…'}</pre>
  </details>}
  {t.diff&&<Diff diff={t.diff} file={t.input}/>}</>
}

export function Messages({detail}:{detail:SessionDetail}) {
  const {approvals}=useApp()
  const [earlier,setEarlier]=useState<ChatMessage[]>([])
  const [olderAvailable,setHasMore]=useState<boolean>()
  const hasMore=olderAvailable??detail.hasMore
  const {error,pending,run}=useAction()
  const list=useRef<HTMLDivElement>(null)
  const follow=useRef(true)
  const [unread,setUnread]=useState(false)
  const last=useRef(detail.messages)
  function bottom(){
    follow.current=true
    setUnread(false)
    const el=list.current
    if(el)el.scrollTop=el.scrollHeight
  }
  useLayoutEffect(()=>{
    const el=list.current
    if(!el)return
    const observer=new ResizeObserver(()=>{
      if(follow.current)el.scrollTop=el.scrollHeight
    })
    observer.observe(el)
    return ()=>observer.disconnect()
  },[])
  const prevHeight=useRef(0)
  const requests=approvals.filter(a=>a.sessionId===detail.id||a.ptyId===detail.ptyId)
  const messages=[...earlier,...detail.messages]
  useLayoutEffect(()=>{
    const el=list.current
    if(!el)return
    if(prevHeight.current){el.scrollTop+=el.scrollHeight-prevHeight.current;prevHeight.current=0}
    else if(follow.current)el.scrollTop=el.scrollHeight
    else if(last.current!==detail.messages)setUnread(true)
    last.current=detail.messages
  },[detail.messages,earlier,requests.length])
  return <div className="chat-pane"><div className="conversation" ref={list} onScroll={e=>{
    const el=e.currentTarget
    follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<48
    if(follow.current)setUnread(false)
  }}>
    {hasMore&&messages.length>0&&<Button variant="plain" disabled={pending} onClick={()=>run(async()=>{
      const page=await api.session(detail.id,messages[0].id)
      prevHeight.current=list.current?.scrollHeight??0
      setEarlier([...page.messages,...earlier]);setHasMore(page.hasMore)
    })}>Xem tin nhắn trước</Button>}
    {error&&<p role="alert">{error}</p>}
    {messages.map(m=>{
      if(m.tool||m.role==='tool')return <Tool key={m.id} tool={m.tool??{name:'Công cụ'}} text={m.text}/>
      if(m.role==='user')return <div className="user-bubble" key={m.id}>{m.text}</div>
      if(m.role==='system')return <small key={m.id}>{m.text}</small>
      return <article key={m.id} className="assistant">
        <AgentAvatar agent={detail.agent}/><div className="grow">
          <header>{agentNames[detail.agent]} {m.at&&<time dateTime={m.at}>{new Date(m.at).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit'})}</time>}</header>
          <Markdown text={m.text}/>
        </div>
      </article>
    })}
    {!messages.length&&!requests.length&&<EmptyState icon="bubble" title="Chưa có tin nhắn" description="Gửi yêu cầu đầu tiên hoặc mở Terminal để theo dõi phiên."/>}
    {requests.map(request=><Approval request={request} key={request.id}/>)}
  </div>
    {unread&&<button type="button" className="new-messages" onClick={bottom}>Tin mới ↓</button>}
  </div>
}
