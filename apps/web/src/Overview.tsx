import { Link, useNavigate } from 'react-router-dom'
import { inProject, sessionUrl, useApp } from './state/store'
import { AgentBadge, agentNames, Button, EmptyState, Icon, IconButton, Skeleton, StatusPill } from './ui'
import { ProjectButton } from './Projects'
import { useDialogs } from './state/dialogs'
import { Approval } from './sessions/Approval'
import { elapsed } from './sessions/filter'
import { SessionRow } from './sessions/list'
import './overview.css'

export function Overview() {
  const {overview,projects,sessions,approvals,choose,offline,loading,accounts,ws}=useApp()
  const {newSession,switcher}=useDialogs()
  const navigate=useNavigate()
  if(loading)return <Skeleton/>
  if(!overview)return <EmptyState icon="desktop" title="Chưa tải được tổng quan" action={<Link to="/connect">Kết nối máy tính</Link>}/>
  const {host,agents,running,needsYou,doneToday,lowQuota}=overview
  const waiting=sessions.filter(s=>s.status==='waiting')
  const counts=Object.entries(agentNames).map(([agent,name])=>{
    const count=sessions.filter(s=>s.agent===agent&&s.status==='running').length
    return count?count+' '+name:''
  }).filter(Boolean)
  const stats=[
    ['Đang chạy',running,counts.join(' · '),'accent'],
    ['Cần bạn xử lý',needsYou,approvals.length+' cần duyệt · '+waiting.length+' chờ bạn','warning'],
    ['Xong hôm nay',doneToday,'Phiên đã hoàn thành','success'],
    ['Hạn mức thấp',lowQuota.length,lowQuota.map(a=>a.label+(a.usagePct!=null?' '+a.usagePct+'%':'')).join(', '),'danger'],
  ]
  return <main className="overview">
    <header className="row">
      <div className="grow"><h1>Tổng quan</h1>
        <p>{host.name} · {agents.filter(a=>a.installed).length} agent · {projects.length} dự án</p>
      </div>
      <Button variant="gray" icon="bell" onClick={()=>document.getElementById('attention')?.focus()}>Thông báo</Button>
      <Button icon="plus" onClick={()=>newSession()}>Phiên mới</Button>
      <IconButton label="Phiên mới" icon="plus" size="lg" variant="gray" onClick={()=>newSession()}/>
    </header>
    <div className="overview-compact"><ProjectButton/>
      <small><i className={'dot '+(offline?'red':'green')}/> {host.name} · {offline?'Ngoại tuyến':ws==='open'?'Trực tuyến · '+(/^100\./.test(location.hostname)?'Tailscale':/^(localhost|127\.)/.test(location.hostname)?'cục bộ':'LAN'):'Đang kết nối…'}</small>
    </div>
    <div className="stats">{stats.map(([title,value,note,tone])=><div key={title} className={'tone-'+tone}>
      <h3>{title}</h3><b>{value}</b><small className="truncate">{note}</small>
    </div>)}</div>
    <div className="overview-columns">
      <section className="project-area"><h2>Dự án</h2>
        <div className="project-cards">
          {projects.map(p=>{
            const group=sessions.filter(s=>inProject(s.projectPath,p.path))
            const latest=group[0]
            const badges=group.filter((s,i)=>group.findIndex(x=>x.agent===s.agent)===i).slice(0,2)
            return <article key={p.id} className="project-card">
              <div className="row"><button className="row grow" onClick={()=>{choose(p);navigate('/sessions')}}>
                <Icon name="folder" size={22}/><span className="truncate">{p.name}<small className="truncate">{p.path}</small></span>
              </button><IconButton icon="plus" variant="tinted" label={'Tạo phiên trong '+p.name} onClick={()=>newSession(p)}/></div>
              <div className="badges">{badges.map(s=><div className="row" key={s.id}><AgentBadge agent={s.agent}/><StatusPill status={s.status}/></div>)}</div>
              {latest?<Link className="row" to={sessionUrl(latest.id)} onClick={()=>choose(p)}>
                <span className="truncate grow">{latest.title}</span><small>{elapsed(latest.updatedAt)}</small>
              </Link>:<button onClick={()=>newSession(p)}>Tạo phiên đầu tiên</button>}
            </article>
          })}
        </div>
        {!projects.length&&<EmptyState icon="folder" title="Chưa có dự án" action={<Button onClick={()=>switcher()}>Mở thư mục</Button>}/>}
      </section>
      <section className="attention" id="attention" tabIndex={-1}><h2>Cần bạn xử lý</h2>
        {approvals.map(a=><Approval key={a.id} request={a}/>)}
        {lowQuota.map(a=>{
          const session=sessions.find(s=>s.accountId===a.id&&s.status==='quota')
          return <article key={a.id} className="quota-card">
            <h3 className="row"><Icon name="clock"/>{a.label} {a.quotaExhausted?'hết hạn mức':'sắp hết hạn mức'}</h3>
            <p>{session?'Phiên “'+session.title+'” đã dừng. Hãy đổi tài khoản để tiếp tục.':
              a.usagePct==null?'Kiểm tra hạn mức để tiếp tục.':'Đã dùng '+a.usagePct+'% hạn mức.'}</p>
            <Button icon="arrow-swap" onClick={()=>navigate(session?sessionUrl(session.id)+'?switch=1':'/accounts')}>
              {session?'Đổi tài khoản':'Xem tài khoản'}</Button>
          </article>
        })}
        {waiting.slice(0,3).map(s=><SessionRow key={s.id} session={s}/>)}
        {!accounts.some(a=>a.loggedIn)?<EmptyState icon="person" title="Chưa đăng nhập agent nào" action={<Link to="/accounts">Mở tài khoản</Link>}/>:
          !approvals.length&&!lowQuota.length&&!waiting.length&&<EmptyState icon="checkmark" title="Bạn đã xử lý hết"/>}
      </section>
      <section className="recent"><h2>Gần đây</h2><div>{sessions.slice(0,3).map(s=><SessionRow key={s.id} session={s}/>)}</div></section>
    </div>
  </main>
}
