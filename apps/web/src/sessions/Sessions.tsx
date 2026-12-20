import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { ProjectButton } from '../Projects'
import { useDialogs } from '../state/dialogs'
import { useApp } from '../state/store'
import { agentNames, Button, EmptyState, IconButton, SearchField, SegmentedControl, Skeleton } from '../ui'
import { SessionRow } from './list'
import { filterSessions, type Filter } from './filter'
import { Detail } from './Detail'
import './sessions.css'

const filters=[{value:'all',label:'Tất cả'},{value:'running',label:'Đang chạy'},{value:'needs',label:'Cần bạn'}] as const
function day(at:string){
  const date=new Date(at)
  const today=new Date()
  if(date.toDateString()===today.toDateString())return 'Hôm nay'
  today.setDate(today.getDate()-1)
  return date.toDateString()===today.toDateString()?'Hôm qua':'Trước đó'
}

export function Sessions() {
  const {id}=useParams()
  const {project,query,setQuery,sessions,loading}=useApp()
  const {newSession,switcher}=useDialogs()
  const [filter,setFilter]=useState<Filter>('all')
  const [extra,setExtra]=useState(false)
  const [agent,setAgent]=useState('')
  const items=filterSessions(sessions,filter,query,project?.path).filter(s=>!agent||agent===s.agent)
  const groups=items.reduce<Record<string,typeof items>>((all,s)=>{(all[day(s.updatedAt)]??=[]).push(s);return all},{})
  return <main className={'sessions '+(id?'has-id':'')}>
    <section className="session-list">
      <div className="list-head">
        <header className="row">
          <h1 className="grow truncate"><button className="truncate" onClick={e=>switcher(e.currentTarget)}>Sessions<span> · {project?.name??'Tất cả dự án'} ▾</span></button></h1>
          <IconButton label="Lọc theo agent" icon="filter" aria-expanded={extra} onClick={()=>setExtra(!extra)}/>
          <IconButton label="Phiên mới" icon="plus" onClick={()=>newSession()}/>
        </header>
        <ProjectButton/>
        <SearchField value={query} onChange={setQuery} placeholder="Tìm session, dự án, tệp"/>
        {extra&&<select aria-label="Agent" className="account-select" value={agent} onChange={e=>setAgent(e.target.value)}>
          <option value="">Tất cả agent</option>
          {Object.entries(agentNames).map(([id,name])=><option value={id} key={id}>{name}</option>)}
        </select>}
        <SegmentedControl<Filter> label="Trạng thái" options={filters} value={filter} onChange={setFilter}/>
      </div>
      <div className="list-content">
        {loading?<Skeleton rows={7}/>:items.length?Object.entries(groups).map(([label,group])=>
          <section key={label}><h2 className="caption">{label}</h2>
            {group?.map(s=><SessionRow key={s.id} session={s} active={id===s.id}/>)}
          </section>):<EmptyState title={sessions.length?'Không có phiên phù hợp':'Chưa có phiên nào'}
            description={sessions.length?'Thử đổi dự án hoặc bộ lọc.':'Gửi yêu cầu để tạo phiên đầu tiên.'}
            action={<Button variant="tinted" onClick={()=>newSession()}>Phiên mới</Button>}/>}
      </div>
    </section>
    <section className="session-detail">
      {id?<Detail key={id} id={id}/>:loading?<Skeleton/>:<EmptyState icon="sparkles"
        title={items.length?'Chọn một phiên':'Bạn muốn làm gì trong dự án này?'}
        description={items.length?'Mở một phiên để xem lịch sử hoặc tiếp tục công việc.':'Mô tả công việc để agent bắt đầu.'}
        action={<Button icon="plus" onClick={()=>newSession()}>Phiên mới</Button>}/>}
    </section>
  </main>
}
