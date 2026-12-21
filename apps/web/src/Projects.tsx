import { useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import type { Account, AgentKind, Project, PtyInfo } from '@rac/shared'
import { api } from './api/client'
import { ModelPicker } from './sessions/ModelPicker'
import { useAction, useApi } from './state/api'
import { accountReady, folderName, sessionUrl, useApp } from './state/store'
import { AgentAvatar, agentNames, Banner, Button, Dialog, EmptyState, Icon, Popover, SearchField, SegmentedControl, Select, Skeleton } from './ui'

import { Context, useDialogs, type Mode } from './state/dialogs'

export function ProjectButton({value,onPick}:{value?:Project; onPick?:()=>void}) {
  const {project}=useApp()
  const {switcher}=useDialogs()
  const p=onPick?value:project
  return <button type="button" className="project-btn" aria-haspopup="dialog" title={p?.path??'Tất cả dự án'}
    onClick={e=>onPick?onPick():switcher(e.currentTarget)}>
    <span className="folder-icon"><Icon name="folder"/></span>
    <span className="truncate grow">{p?.name??(onPick?'Chọn thư mục':'Tất cả dự án')}
      {p&&<small className="truncate">{p.path}</small>}</span><Icon name="chevron-down" size={14}/>
  </button>
}

function FolderBrowser({select,close}:{select:(p:Project)=>void;close:()=>void}) {
  const [paths,setPaths]=useState<string[]>([])
  const path=paths.at(-1)
  const {data,error,loading,refresh}=useApi(()=>api.browse(path),path)
  const action=useAction()
  const folders=data?.filter(f=>f.type!=='file')
  return <Dialog open title="Chọn thư mục dự án" onClose={close}>
    <div className="stack">
      <small>Duyệt ổ đĩa trên Home PC</small>
      <div className="crumbs">{['Home PC',...paths].map((p,i)=><button key={p} title={p}
        onClick={()=>setPaths(paths.slice(0,i))}>{i>0&&<Icon name="chevron-right" size={14}/>}{folderName(p)}</button>)}</div>
      <div className="folders">
        {loading?<Skeleton rows={3}/>:error?<Button variant="plain" onClick={refresh}>{error} Thử lại</Button>:
          folders?.length?folders.map(f=><button className="row" key={f.path} onClick={()=>setPaths([...paths,f.path])}>
            <Icon name="folder"/><span className="grow truncate">{f.name}</span>{f.allowed&&<small className="green">Đã cho phép</small>}
            <Icon name="chevron-right" size={14}/></button>):<EmptyState title="Không có thư mục con"/>}
      </div>
      <Banner icon="lock">Thư mục bạn chọn sẽ được thêm vào danh sách cho phép trên Home PC.</Banner>
      {action.error&&<p role="alert">{action.error}</p>}
      <footer className="actions"><Button variant="gray" onClick={close}>Huỷ</Button>
        <Button disabled={!path||loading||!!error||action.pending} onClick={()=>path&&action.run(async()=>select(await api.addProject(path)))}>
          {path?'Chọn “'+folderName(path)+'”':'Chọn thư mục'}</Button>
      </footer>
    </div>
  </Dialog>
}

function Switcher({anchor,select,close,required}:{anchor?:HTMLElement|null;select:(p?:Project)=>void;close:()=>void;required:boolean}) {
  const {project,projects,refresh}=useApp()
  const [q,setQ]=useState('')
  const [browse,setBrowse]=useState(false)
  const items=projects.filter(p=>(p.name+' '+p.path).toLowerCase().includes(q.toLowerCase().trim())&&(!required||p.allowed))
  if(browse)return <FolderBrowser select={p=>{select(p);refresh()}} close={()=>setBrowse(false)}/>
  return <Popover open title="Chọn dự án" className="project-picker" anchor={anchor} onClose={close}>
    <div onKeyDown={e=>{
      const buttons=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('.picker-rows button'))
      const i=buttons.indexOf(e.target as HTMLButtonElement)
      if(e.nativeEvent.isComposing)return
      if(e.key==='Enter'&&i===-1){e.preventDefault();buttons[0]?.click();return}
      if(!['ArrowDown','ArrowUp'].includes(e.key)) return
      e.preventDefault()
      const next=e.key==='ArrowDown'?i+1:i<=0?buttons.length-1:i-1
      buttons[next%buttons.length]?.focus()
    }}>
    <SearchField autoFocus={window.innerWidth>=744} value={q} onChange={setQ} placeholder="Tìm dự án…"/>
    <div className="picker-rows">
      {!required&&!q&&<button className="row" aria-pressed={!project} onClick={()=>select()}><Icon name="folder"/>
        <span>Tất cả dự án<small>Xem mọi phiên</small></span></button>}
      <h3 className="caption">{q?'Kết quả':'Gần đây'}</h3>
      {items.map(p=><button key={p.id} className="row" aria-pressed={p.id===project?.id} onClick={()=>select(p)}>
        <Icon name="folder"/><span className="grow truncate">{p.name}<small className="truncate">{p.path}</small>
          <small><Icon name="branch" size={12}/> {p.branch && p.branch+' · '}{p.runningCount?p.runningCount+' phiên đang chạy':p.sessionCount+' phiên'}</small>
        </span>{p.id===project?.id&&<Icon name="checkmark"/>}
      </button>)}
      {!items.length&&<EmptyState title="Không tìm thấy dự án"/>}
    </div>
    </div>
    <Button variant="tinted" icon="folder" onClick={()=>setBrowse(true)}>Mở thư mục khác…</Button>
    <small className="picker-hint">Ctrl+K · ↑ ↓ chọn · ↵ mở</small>
  </Popover>
}

function NewSession({initial,agent,close}:{initial?:Project; agent?:AgentKind;close:()=>void}) {
  const {accounts,choose,projects,overview,offline}=useApp()
  const {openPty}=useDialogs()
  const [folder,setFolder]=useState(initial?.allowed?initial:projects.find(p=>p.allowed))
  const [picker,setPicker]=useState(false)
  const [mode,setMode]=useState<Mode>('chat')
  const [task,setTask]=useState('')
  const ready=(a:Account)=>accountReady(a)&&overview?.agents.find(x=>x.agent===a.agent)?.installed!==false
  const [id,setId]=useState(()=>(accounts.find(a=>a.agent===agent&&ready(a))??accounts.find(ready))?.id)
  const selected=accounts.find(a=>a.id===id&&ready(a))
  const [model,setModel]=useState('')
  const {run,pending,error}=useAction()
  function submit() {
    if(!selected||!folder||offline)return
    void run(async()=>{
      const pty=await api.startPty({agent:selected.agent,projectPath:folder.path,accountId:selected.id,model:model||undefined,prompt:task.trim()||undefined})
      choose(folder)
      openPty(pty,mode)
      close()
    })
  }
  return <><Dialog title="Phiên mới" open={!picker} onClose={close} className="new-dialog">
    <form className="stack" onSubmit={e=>{e.preventDefault();submit()}}>
      <div><h3>Thư mục dự án</h3><ProjectButton value={folder} onPick={()=>setPicker(true)}/></div>
      <div><h3>Agent &amp; tài khoản</h3>
        <div className="agent-choices">
          {(Object.keys(agentNames) as AgentKind[]).map(kind=>{
            const a=selected?.agent===kind?selected:accounts.find(x=>x.agent===kind&&ready(x))
            return <button type="button" key={kind} disabled={!a} aria-pressed={!!a&&selected===a}
              onClick={()=>{if(kind!==selected?.agent)setModel('');setId(a?.id)}}><AgentAvatar agent={kind}/>
              <span className="truncate">{agentNames[kind]}<small className="truncate">{a?(a.label.split(' · ').slice(1).join(' · ')||a.profile)+(a.usagePct==null?'':' · '+a.usagePct+'%'):'Chưa sẵn sàng'}</small></span>
            </button>
          })}
        </div>
        {selected && accounts.filter(a=>a.agent===selected.agent&&ready(a)).length>1 &&
          <Select className="account-select" label="Tài khoản" value={selected.id} onChange={setId}
            options={accounts.filter(a=>a.agent===selected.agent&&ready(a)).map(a=>({value:a.id,label:a.label}))}/>}
        {!selected&&<Link onClick={close} to="/accounts">Đăng nhập tài khoản để bắt đầu</Link>}
      </div>
      {selected&&<div><h3>Mô hình</h3>
        <ModelPicker agent={selected.agent} value={model} onChange={setModel}/>
      </div>}
      <div><h3>Chế độ mở</h3>
        <SegmentedControl<Mode> label="Chế độ mở" value={mode} onChange={setMode}
          options={[{value:'chat',label:'Chat'},{value:'terminal',label:'Terminal'},{value:'both',label:'Cả hai'}]}/>
      </div>
      <label>Việc cần làm<textarea value={task} rows={4} onChange={e=>setTask(e.target.value)}
        placeholder="Ví dụ: Đọc README và đề xuất cấu trúc monorepo cho daemon + web app…"/></label>
      {folder?.branch&&<small>Nhánh git · {folder.branch}</small>}
      {error&&<p role="alert">{error}</p>}
      <footer className="actions"><Button variant="gray" onClick={close}>Huỷ</Button>
        <Button type="submit" disabled={!selected||!folder||pending||offline}>{pending?'Đang mở…':folder?'Bắt đầu trong '+folder.name:'Bắt đầu'}</Button>
      </footer>
    </form>
  </Dialog>
  {picker&&<Switcher required close={()=>setPicker(false)} select={p=>{setFolder(p);setPicker(false)}}/>}</>
}

export function Dialogs({children}:{children:ReactNode}) {
  const {project,choose,update}=useApp()
  const [picker,setPicker]=useState<{anchor?:HTMLElement|null}>()
  const [draft,setDraft]=useState<{project?:Project;agent?:AgentKind}>()
  const navigate=useNavigate()
  const {pathname}=useLocation()
  function openPty(p:PtyInfo,mode:Mode='chat') {
    update({type:'pty',pty:p})
    navigate(sessionUrl(p.sessionId??p.ptyId)+(p.sessionId?'?tab='+mode:'?pty=1&tab='+mode))
  }
  return <Context.Provider value={{switcher:anchor=>setPicker({anchor}),newSession:(p=project,agent)=>setDraft({project:p,agent}),openPty}}>
    {children}
    {picker&&<Switcher required={false} anchor={picker.anchor} close={()=>setPicker(undefined)}
      select={p=>{choose(p);setPicker(undefined);if(pathname.startsWith('/sessions/'))navigate('/sessions')}}/>}
    {draft&&<NewSession initial={draft.project} agent={draft.agent} close={()=>setDraft(undefined)}/>}
  </Context.Provider>
}
