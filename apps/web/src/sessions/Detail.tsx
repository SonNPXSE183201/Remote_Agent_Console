import { Suspense, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import type { AgentKind, SessionDetail } from '@rac/shared'
import { api } from '../api/client'
import { useDialogs } from '../state/dialogs'
import { FilesPage, TerminalView } from '../routes'
import { reportError, useAction } from '../state/api'
import { accountReady, folderName, normalizePath, sessionUrl, useApp } from '../state/store'
import { AgentAvatar, AgentBadge, agentNames, Banner, Button, Dialog, EmptyState, Icon, IconButton, SegmentedControl, Skeleton, StatusPill } from '../ui'
import { shouldSend, useComposer } from './composer'
import { ModelPicker } from './ModelPicker'
import { useDetail } from './useDetail'
import { Messages } from './Messages'
import { Approval } from './Approval'
import { createOutbox, useOutbox } from './outbox'

const outbox=createOutbox((ptyId,text)=>api.ptyMessage(ptyId,text),reportError)

const tabs=[{value:'chat',label:'Chat'},{value:'terminal',label:'Terminal'},{value:'files',label:'Files'}] as const
type Tab=typeof tabs[number]['value']

export function Detail({id}:{id:string}) {
  const [params]=useSearchParams()
  const pending=params.has('pty')
  const {ptys,sessions,loading}=useApp()
  const navigate=useNavigate()
  const {data,error,refresh}=useDetail(id,pending)
  const pty=ptys.find(p=>p.ptyId===id)
  const known=pty?.sessionId??sessions.find(s=>s.ptyId===id)?.id
  const tab=params.get('tab')??'chat'
  useEffect(()=>{
    if(pending&&known)navigate(sessionUrl(known)+'?tab='+encodeURIComponent(tab),{replace:true})
  },[pending,known,tab,navigate])
  if(pending){
    if(!pty)return loading?<Skeleton/>:<EmptyState title="Phiên đã kết thúc" action={<Link to="/sessions">Về Sessions</Link>}/>
    return <Workspace detail={{...pty,id,live:true,title:'Phiên mới',nativeId:'',updatedAt:pty.startedAt,messages:[],hasMore:false}} unindexed/>
  }
  if(!data)return error?<EmptyState title="Không mở được phiên" description={error} action={<><Button onClick={refresh}>Thử lại</Button><Link to="/sessions">Về Sessions</Link></>}/>:
    <><h3 className="detail-loading">Đang mở phiên…</h3><Skeleton/></>
  const summary=sessions.find(s=>s.id===id)
  const current=ptys.find(p=>p.sessionId===id||p.ptyId===(summary??data).ptyId)
  const detail={...data,...summary,model:data.model??summary?.model}
  if(!detail.live&&data.activity)detail.status=data.activity
  if(current)Object.assign(detail,{live:true,ptyId:current.ptyId,status:current.status,accountId:current.accountId??detail.accountId})
  return <Workspace detail={detail}/>
}

function Workspace({detail:s,unindexed=false}:{detail:SessionDetail;unindexed?:boolean}) {
  const {projects,accounts,offline,update,approvals}=useApp()
  const {openPty,newSession}=useDialogs()
  const [params,setParams]=useSearchParams()
  const navigate=useNavigate()
  const [menu,setMenu]=useState(false)
  const [switching,setSwitching]=useState(params.has('switch'))
  const [modelNotice,setModelNotice]=useState('')
  const [profile,setProfile]=useState<string>()
  const {pending,run,error}=useAction()
  const project=projects.find(p=>normalizePath(p.path)===normalizePath(s.projectPath))
  const ptyId=s.live?s.ptyId:undefined
  const accountId=ptyId?s.accountId:profile??s.accountId
  const account=accounts.find(a=>a.id===accountId)
  const alternatives=accounts.filter(a=>a.agent===s.agent&&accountReady(a)&&a.id!==accountId)
  const quota=!!account?.quotaExhausted||(!profile&&s.status==='quota')
  const blocked=offline||pending
  const requested=params.get('tab')
  const tab=unindexed?'terminal':requested==='terminal'||requested==='both'||requested==='files'?requested:'chat'
  const terminal=tab==='terminal'||tab==='both'
  const chat=tab==='chat'||tab==='both'
  const composer=useComposer(tab!=='files')
  const queued=useOutbox(outbox,ptyId)
  useEffect(()=>{if(ptyId)outbox.settle(ptyId,s.messages)},[ptyId,s.messages])
  const [rushing,setRushing]=useState(false)
  const held=queued.some(m=>m.state==='delivered')
  // A busy CLI holds typed messages until its turn ends. "Gửi ngay" interrupts that turn (one Esc —
  // never two, which the daemon turns into Ctrl+C) and then presses Enter, so whatever the CLI put
  // back in its input box is submitted; an Enter on an empty box does nothing.
  async function rush(){
    if(!ptyId||rushing)return
    setRushing(true)
    try{
      await api.ptyInterrupt(ptyId)
      await new Promise(r=>setTimeout(r,1500))
      await api.ptyInput(ptyId,'\r')
    }catch(err){setModelNotice(reportError(err))}
    finally{setRushing(false)}
  }
  const folder=folderName(s.projectPath)
  const name=agentNames[s.agent]
  const pickAccount=()=>{setMenu(false);setSwitching(true)}
  const selectTab=(value:Tab)=>setParams({tab:value},{replace:true})
  function send(){
    if(composer.composing.current||blocked||quota||(!ptyId&&!s.projectPath))return
    const draft=composer.input.current?.value??''
    if(ptyId){
      // Never wait for the previous message: queue it and free the composer at once.
      if(!draft.trim())return
      outbox.enqueue(ptyId,draft.trim())
      composer.clear(draft)
      return
    }
    void run(async()=>{
      if(s.projectPath){
        const pty=await api.startPty({agent:s.agent,projectPath:s.projectPath,accountId,
          resumeNativeId:s.nativeId,prompt:draft.trim()||undefined})
        // Stay on the native session while the PTY boots, keeping the loaded pages.
        update({type:'pty',pty:{...pty,sessionId:s.id}})
      }
      composer.clear(draft)
    })
  }
  function changeModel(model:string){
    if(!ptyId||blocked)return
    void run(async()=>{
      await api.ptyMessage(ptyId,'/model '+(model||'default'))
      setModelNotice('Đã gửi lệnh đổi mô hình. Kiểm tra trong Terminal.')
    })
  }
  useEffect(()=>{
    if(!modelNotice)return
    const timeout=setTimeout(()=>setModelNotice(''),4000)
    return ()=>clearTimeout(timeout)
  },[modelNotice])
  function stop(){
    if(!ptyId)return
    setMenu(false)
    void run(async()=>{
      await api.ptyStop(ptyId)
      update({type:'pty-exit',ptyId,code:0})
      if(unindexed)navigate('/sessions',{replace:true})
      else selectTab('chat')
    })
  }
  function change(id:string){
    void run(async()=>{
      if(ptyId)openPty(await api.switchAccount(ptyId,id),terminal?'terminal':'chat')
      else setProfile(id)
      setSwitching(false)
    })
  }
  const actions=<>
    <Button icon="arrow-swap" variant="gray" disabled={blocked} onClick={pickAccount}>Đổi tài khoản</Button>
    {ptyId&&<Button icon="stop" variant="danger" disabled={blocked} onClick={stop}>Dừng</Button>}
  </>
  return <>
    <div className="detail-toolbar">
      <header className="row">
        <IconButton icon="chevron-left" className="back" label="Sessions" onClick={()=>navigate('/sessions')}/>
        <div className="grow">
          <div className="row"><h2 className="truncate" title={s.title}>{s.title||'Phiên chưa đặt tên'}</h2><StatusPill status={s.status}/></div>
          <div className="row subtitle"><AgentBadge agent={s.agent}/>
            <small className="truncate">{[folder,s.branch,account?.label].filter(Boolean).join(' · ')}</small>
            <small className="truncate">{[name,account?.profile,folder].filter(Boolean).join(' · ')}</small>
          </div>
          <div className="session-model">
            {ptyId&&s.agent!=='agy'?<ModelPicker agent={s.agent} value={s.model} disabled={blocked||s.status==='approval'} onChange={changeModel}/>:
              <small className="truncate" title={s.model}>{s.model??'Mặc định'}</small>}
          </div>
        </div>
        <IconButton className="compact-menu" icon="ellipsis" label="Tuỳ chọn phiên" onClick={()=>setMenu(true)}/>
      </header>
      {!unindexed&&<SegmentedControl<Tab> label="Hiển thị" options={tabs} value={terminal?'terminal':tab==='files'?'files':'chat'} onChange={selectTab}/>}
      <div className="row wide-actions">{actions}<IconButton icon="ellipsis" label="Tuỳ chọn phiên" onClick={()=>setMenu(true)}/></div>
    </div>
    {modelNotice&&<div role="status" className="model-notice">{modelNotice}</div>}
    {error&&!switching&&<Banner tone="danger">{error}</Banner>}
    {quota&&<Banner tone="warning" icon="bolt" action={<Button onClick={pickAccount}>Đổi tài khoản</Button>}>
      <strong>{account?.label??name} đã hết hạn mức.</strong>Chọn tài khoản khác để tiếp tục phiên.
    </Banner>}
    <Suspense fallback={<Skeleton/>}>
      {tab==='files' ? <div className="detail-files grow">{project?<FilesPage projectId={project.id}/>:<EmptyState icon="folder" title="Không tìm thấy thư mục dự án"/>}</div>:
        <>
          {chat&&<Messages detail={s}/>}
          {terminal&&<div className="terminal-panel">
            {ptyId?<TerminalView ptyId={ptyId}/>:<EmptyState icon="terminal" title="Phiên đã kết thúc" description="Chọn Tiếp tục để mở lại phiên này."/>}
          </div>}
          {!chat&&approvals.filter(a=>a.ptyId===ptyId).map(a=><Approval key={a.id} request={a}/>)}
          <div className="composer-area">
            {ptyId&&held&&<div className="outbox-bar">
              <span>{name} đang bận nên chưa nhận tin.</span>
              <button type="button" className="outbox-action" disabled={rushing||offline} onClick={()=>void rush()}
                title={'Dừng việc '+name+' đang làm để xử lý tin của bạn ngay'}>{rushing?'Đang gửi…':'Gửi ngay'}</button>
            </div>}
            {ptyId&&queued.length>0&&<ul className="outbox" aria-label="Tin nhắn đang chờ gửi">
              {queued.map(m=><li key={m.id} className={'outbox-item '+m.state}>
                <Icon name={m.state==='failed'?'xmark':m.state==='delivered'?'checkmark':'clock'} size={14}/>
                <span className="truncate" title={m.text}>{m.text}</span>
                <small>{m.state==='sending'?'Đang gửi…':m.state==='delivered'?'Đã giao · chờ '+name+' nhận':m.state==='failed'?(m.error??'Gửi lỗi'):'Đang chờ'}</small>
                {m.state==='failed'&&<button type="button" className="outbox-action" onClick={()=>outbox.retry(ptyId,m.id)}>Thử lại</button>}
                {m.state!=='sending'&&<button type="button" className="outbox-action" aria-label={m.state==='delivered'?'Ẩn tin nhắn này':'Bỏ tin nhắn này'} onClick={()=>{
                  const text=outbox.remove(ptyId,m.id)
                  if(text)composer.restore(text)
                }}>{m.state==='delivered'?'Ẩn':'Bỏ'}</button>}
              </li>)}
            </ul>}
            <form className="composer" onSubmit={e=>{e.preventDefault();send()}}>
              <textarea aria-label="Giao việc" rows={1} ref={composer.input}
                placeholder={offline?'Kết nối lại với Home PC để gửi yêu cầu.':'Giao việc cho '+name+'…'}
                onCompositionStart={()=>{composer.composing.current=true}}
                onCompositionEnd={e=>{composer.composing.current=false;composer.capture(e.currentTarget)}}
                onInput={e=>{
                  if(!composer.composing.current&&!(e.nativeEvent as InputEvent).isComposing)composer.capture(e.currentTarget)
                }}
                onKeyDown={e=>{
                  const mobile=matchMedia('(pointer:coarse), (max-width:743px)').matches
                  if(shouldSend(e.nativeEvent,composer.composing.current,mobile)){e.preventDefault();send()}
                }}/>
              <div className="row">
                <button className="chip" type="button" onClick={pickAccount}>
                  <AgentAvatar agent={s.agent} size={20}/><span className="truncate">{account?.label??name}</span><Icon name="chevron-down" size={14}/>
                </button>
                <button className="chip" type="button" title={s.projectPath} onClick={()=>newSession(project,s.agent)}>
                  <Icon name="folder" size={15}/><span className="truncate">{folder}</span><Icon name="chevron-down" size={14}/>
                </button>
                <IconButton icon="plus" label="Phiên mới" onClick={()=>newSession(project,s.agent)}/>
                {ptyId?<IconButton type="submit" icon="arrow-up" variant="filled" label={queued.length?'Thêm vào hàng đợi':'Gửi'} disabled={!composer.filled||offline||quota}/>:
                  <Button type="submit" size="sm" disabled={blocked||quota||!s.projectPath}>Tiếp tục</Button>}
              </div>
            </form>
          </div>
        </>}
    </Suspense>
    <Dialog title="Tuỳ chọn phiên" open={menu} onClose={()=>setMenu(false)}>
      <div className="stack"><small>{s.projectPath}</small>{actions}
        {!unindexed&&<Button variant="tinted" onClick={()=>{setMenu(false);setParams({tab:'both'})}}>Chat và Terminal</Button>}
        <Button variant="plain" onClick={()=>{setMenu(false);newSession(project,s.agent)}}>Phiên mới</Button>
      </div>
    </Dialog>
    <Dialog title="Chọn tài khoản để tiếp tục" open={switching} onClose={()=>setSwitching(false)}>
      <div className="stack">
        <small>{ptyId?'Agent sẽ khởi động lại và giữ lịch sử trò chuyện.':'Tài khoản sẽ được dùng khi bạn chọn Tiếp tục.'}</small>
        {alternatives.map(a=><button key={a.id} className="account-option row" disabled={blocked} onClick={()=>change(a.id)}>
          <AgentAvatar agent={a.agent}/>{a.label}<small>{a.usagePct==null?'Khả dụng':100-a.usagePct+'% còn lại'}</small>
        </button>)}
        {!alternatives.length&&<Link to="/accounts">Thêm tài khoản {name}</Link>}
        {error&&<p role="alert">{error}</p>}
        <small>Đổi agent sẽ mở phiên mới trong cùng thư mục.</small>
        {(Object.keys(agentNames) as AgentKind[]).filter(a=>a!==s.agent).map(a=>
          <Button key={a} variant="tinted" onClick={()=>{setSwitching(false);newSession(project,a)}}>Phiên mới với {agentNames[a]}</Button>)}
      </div>
    </Dialog>
  </>
}
