import { Suspense, useEffect, useState } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { api, ApiError, baseUrl, getToken, setToken, clearToken } from './api/client'
import { AppProvider, useAction, useApi, useApp, useDialogs } from './state/index'
import { AgentAvatar, agentNames, Banner, Button, Icon, IconButton, SearchField, Skeleton, type IconName } from './ui'
import { AccountsPage, BoardPage, FilesPage, TimelinePage } from './routes'
import { Dialogs, ProjectButton } from './Projects'
import { Overview } from './Overview'
import { Sessions } from './sessions/Sessions'
import { MfaPage } from './security/Security'
import './App.css'

const links: [string,string,IconName][]=[
  ['/','Tổng quan','graph'], ['/sessions','Sessions','bubble'], ['/board','Bảng việc','board'],
  ['/timeline','Dòng thời gian','timeline'], ['/files','Files','folder'], ['/accounts','Tài khoản','person']
]

function Connect() {
  const [url,setUrl]=useState(baseUrl)
  const [token,setInput]=useState('')
  const [invalid,setInvalid]=useState('')
  const {run,error,pending}=useAction()
  return <div className="shell">
    <aside className="rail paired-off"><div className="host"><span className="host-icon"><Icon name="desktop"/></span>
      <div>Máy tính<small>Chưa ghép đôi</small></div></div>
      {links.map(([path,title,icon])=><div className="navitem" key={path}><Icon name={icon}/>{title}</div>)}
    </aside>
    <main className="connect">
      <form onSubmit={e=>{
        e.preventDefault()
        const address=URL.canParse(url)?new URL(url):null
        if(!address||!['http:','https:'].includes(address.protocol)||address.username||address.password||address.search||address.hash||address.pathname!=='/') {
          setInvalid('Hãy nhập địa chỉ máy tính kèm cổng, ví dụ http://localhost:8787.')
          return
        }
        setInvalid('')
        void run(async()=>{
          localStorage.setItem('rac.base',address.origin)
          setToken(token.trim())
          try { await api.check() } catch(err) {
            // Pairing code is right but MFA is on: keep it and ask for the Authenticator code.
            if(err instanceof ApiError&&err.status===401&&err.message==='mfa_required'){location.replace('/mfa');return}
            clearToken();throw err
          }
          location.replace('/')
        })
      }}>
        <img alt="" width="80" height="80" src="/app-icon.svg"/>
        <h1>Kết nối máy tính</h1>
        <p>Ghép đôi để điều khiển Claude Code, Codex hoặc Antigravity từ xa.</p>
        <div className="form-stack">
          <label>Địa chỉ daemon<input required type="url" value={url} onChange={e=>setUrl(e.target.value)}/></label>
          <label>Mã ghép đôi<input required autoComplete="off" type="password" value={token} onChange={e=>setInput(e.target.value)}/></label>
          {(invalid||error||location.search.includes('invalid=1')) && <p role="alert">{invalid||error||'Mã ghép đôi không hợp lệ. Hãy nhập lại mã.'}</p>}
        </div>
        <Button type="submit" disabled={pending||!token.trim()}>{pending?'Đang kết nối…':'Ghép thiết bị'}</Button>
      </form>
    </main>
  </div>
}

function Navigation({tabs=false}:{tabs?:boolean}) {
  const {sessions}=useApp()
  const {pathname}=useLocation()
  return <nav className={tabs?'tabs':'rail-nav'} aria-label="Điều hướng chính">
    {links.map(([path,title,icon])=>
      <NavLink key={path} className={'navitem'+(tabs&&path==='/board'&&pathname==='/timeline'?' timeline-parent':'')} to={path}>
        <Icon name={icon} size={tabs?24:18}/>{title}
        {!tabs && path==='/sessions' && <small>{sessions.length}</small>}
        {!tabs && path==='/board' && <small>{sessions.filter(s=>s.live).length}</small>}
      </NavLink>)}
  </nav>
}

function Sidebar({collapse}:{collapse:()=>void}) {
  const {overview,project,projects,accounts,offline,ws,query,setQuery,choose}=useApp()
  const [expanded,setExpanded]=useState(false)
  const navigate=useNavigate()
  return <aside className="rail">
    <div className="rail-scroll">
    <div className="host"><span className="host-icon"><Icon name="desktop"/></span>
      <div className="grow truncate">{overview?.host.name??'Home PC'}
        <small><i className={'dot '+(offline?'red':ws==='open'?'green':'')}/> {offline?'Ngoại tuyến':ws==='open'?'Trực tuyến · '+(/^100\./.test(location.hostname)?'Tailscale':/^(localhost|127\.)/.test(location.hostname)?'cục bộ':'LAN'):'Đang kết nối…'}</small>
      </div>
      <IconButton icon="sidebar" label="Ẩn thanh bên" onClick={collapse}/>
    </div>
    <ProjectButton/>
    <SearchField value={query} onChange={value=>{setQuery(value);navigate('/sessions',{replace:true})}}/>
    <Navigation/>
    <section className="rail-projects">
      <div className="row"><h2 className="caption grow">Dự án</h2>
        {projects.length>5&&<Button size="sm" variant="plain" aria-expanded={expanded}
          aria-controls="rail-list" onClick={()=>setExpanded(!expanded)}>{expanded?'Thu gọn':'Xem thêm'}</Button>}
      </div>
      <div id="rail-list">{(expanded?projects:projects.slice(0,5)).map(p=><button key={p.id} title={p.path} className="navitem" aria-pressed={project?.id===p.id}
        onClick={()=>{choose(p);navigate('/sessions')}}><Icon name="folder"/><span className="truncate">{p.name}</span><small>{p.sessionCount}</small></button>)}
      </div>
    </section>
    </div>
    <section className="rail-agents"><h2 className="caption">Agent</h2>
      {Object.entries(agentNames).map(([key,name])=>{
        const a=accounts.find(a=>a.agent===key && a.loggedIn)
        return <button key={key} onClick={()=>navigate('/accounts')}><AgentAvatar agent={key as keyof typeof agentNames} size={20}/>{name}
          <small className="truncate">{a?(a.label.split(' · ').slice(1).join(' · ')||a.profile)+(a.usagePct==null?'':' · '+a.usagePct+'%'):'Chưa đăng nhập'}</small>
          <i className={'dot '+(!a?'':a.quotaExhausted?'red':'green')}/>
        </button>
      })}
    </section>
  </aside>
}

function Shell() {
  const {project,offline,retry,error}=useApp()
  const {switcher}=useDialogs()
  const [collapsed,setCollapsed]=useState(false)
  const {pathname}=useLocation()
  const detail=pathname.startsWith('/sessions/')
  useEffect(()=>{
    const key=(e:KeyboardEvent)=>{
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
        e.preventDefault()
        if(!document.querySelector('dialog[open]'))switcher(Array.from(document.querySelectorAll<HTMLElement>('.shell .project-btn')).find(el=>el.offsetWidth))
      }
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  },[switcher])
  return <div className={'shell'+(detail?' in-session':'')}>
    {collapsed?<div className="rail-thin"><IconButton label="Hiện thanh bên" icon="sidebar" onClick={()=>setCollapsed(false)}/></div>
      :<Sidebar collapse={()=>setCollapsed(true)}/>}
    <div className="workspace">
      {offline?<Banner tone="warning" icon="wifi-off" action={<><a href="/connect">Ghép lại</a><Button onClick={retry}>Thử lại</Button></>}>
        <strong>Home PC đang ngoại tuyến</strong>Kiểm tra nguồn điện và kết nối mạng của máy tính.
      </Banner>:error && <Banner tone="danger" action={<Button onClick={retry}>Thử lại</Button>}>{error}</Banner>}
      {['/files','/board','/timeline'].includes(pathname) && <div className="compact-tools"><ProjectButton/>
        {pathname==='/board'&&<NavLink to="/timeline"><Icon name="timeline"/> Dòng thời gian</NavLink>}
        {pathname==='/timeline'&&<NavLink to="/board"><Icon name="board"/> Bảng việc</NavLink>}</div>}
      <div className="page-slot" key={pathname.split('/')[1]}>
        <Suspense fallback={<Skeleton/>}>
          <Routes>
            <Route path="/" element={<Overview/>}/>
            <Route path="/sessions/:id?" element={<Sessions/>}/>
            <Route path="/board" element={<BoardPage projectPath={project?.path}/>}/>
            <Route path="/timeline" element={<TimelinePage projectPath={project?.path}/>}/>
            <Route path="/files" element={<FilesPage projectId={project?.id}/>}/>
            <Route path="/accounts" element={<AccountsPage/>}/>
            <Route path="*" element={<Navigate to="/" replace/>}/>
          </Routes>
        </Suspense>
      </div>
    </div>
    <Navigation tabs/>
  </div>
}

export default function App() {
  const mock=import.meta.env.DEV && localStorage.getItem('rac.mock')==='1'
  const paired=Boolean(getToken())||mock
  const {pathname}=useLocation()
  const check=useApi(api.check,'auth',paired && pathname!=='/connect' && pathname!=='/mfa')
  if(pathname==='/connect')return <Connect/>
  if(!paired) return <Navigate to="/connect" replace/>
  if(pathname==='/mfa')return <div className="shell"><MfaPage/></div>
  if(check.loading) return <Skeleton/>
  return <AppProvider><Dialogs><Shell/></Dialogs></AppProvider>
}
