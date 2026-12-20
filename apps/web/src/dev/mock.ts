import type { Account, AgentKind, ApprovalRequest, ChatMessage, ClientWsMessage, FolderEntry, Project, PtyInfo, ServerWsMessage, SessionSummary } from '@rac/shared'
import { api, ApiError, live } from '../api/client'

// Loaded before mounting React, only in a Vite dev build with rac.mock = "1".
// Every API method is stubbed, including account login and raw terminal input.
export function installMock() {
  const at=(mins=0)=>new Date(Date.now()-mins*60000).toISOString()
  const agents=(['claude','codex','agy'] as const).map(agent=>({agent,installed:true,version:'1.0.0'}))
  const projects:Project[]=['api-server','web-dashboard','mobile-app','infra-scripts'].map((name,i)=>({
    id:name,name,path:'D:\\Projects\\'+name,branch:['agent/auth-refactor','main','develop','main'][i],
    sessionCount:[4,1,1,1][i],runningCount:i?0:3,allowed:true,lastActivity:at(i*30)
  }))
  function account(agent:AgentKind,profile:string,label:string,usagePct:number,priority=1):Account {
    return {id:agent+':'+profile,agent,profile,label,configDir:'',loggedIn:true,plan:profile,usagePct,priority}
  }
  let accounts:Account[]=[
    account('claude','Work','Claude · Work',62),account('codex','Business','Codex · Business',18),
    {...account('agy','Pro','Agy · Pro',0),loggedIn:false},
    {...account('claude','Personal','Claude · Personal',100,2),quotaExhausted:true},
    account('codex','Personal','Codex · Personal',28,2),account('claude','Team','Claude · Team',35,3)
  ]
  const titles=['Refactor auth middleware','Implement token refresh','Review PR #42 — auth','Fix chart tooltip overflow',
    'Setup Expo push notifications','Research ACP adapter','Migrate DB to Postgres 17']
  const statuses=['running','approval','waiting','done','quota','done','error'] as const
  let sessions:SessionSummary[]=titles.map((title,i)=>{
    const a=accounts[[0,1,0,1,3,2,1][i]]
    const p=projects[[0,0,0,1,2,3,0][i]]
    const mins=[2,5,12,40,1440,1490,1640][i]
    return {id:a.agent+':'+(i+1),nativeId:String(i+1),agent:a.agent,title,accountId:a.id,
      projectPath:p.path,branch:p.branch,status:statuses[i],live:i<3,ptyId:i<3?'pty-'+i:undefined,
      startedAt:at(mins+42),updatedAt:at(mins),parentSessionId:i===1?'claude:1':undefined}
  })
  const history=new Map<string,ChatMessage[]>()
  for(const s of sessions)history.set(s.id,[
    {id:'1',role:'user',text:s.title+(s.id==='claude:1'?' sang dùng refresh token, viết test và báo lại khi xong.':'')},
    {id:'2',role:'assistant',at:at(12),text:'Mình sẽ đọc middleware hiện tại, đề xuất thay đổi rồi chạy test. Có 3 file liên quan.'},
    {id:'3',role:'tool',text:'',tool:{name:'Read',input:'src/middleware/auth.ts',status:'ok',output:'export function authenticate(req, res, next) { … }'}},
    {id:'4',role:'tool',text:'',tool:{name:'Edit',input:'src/auth/refresh.ts',status:'ok',diff:' export async function refresh(req, res) {\n-  const token = req.body.token;\n+  const { refreshToken } = req.body;\n+  if (!refreshToken) return res.status(400).end();\n }'}},
    {id:'5',role:'tool',text:'',tool:{name:'Bash',input:'npm test -- auth',status:'ok',output:'PASS  src/auth/refresh.test.ts\nTests: 6 passed, 6 total'}},
  ])
  let ptys:PtyInfo[]=sessions.filter(s=>s.live).map(s=>({ptyId:s.ptyId!,sessionId:s.id,agent:s.agent,accountId:s.accountId,
    status:s.status,projectPath:s.projectPath!,startedAt:s.startedAt!,pid:0,cols:100,rows:30}))
  let approvals:ApprovalRequest[]=[{id:'request',ptyId:'pty-1',sessionId:'codex:2',agent:'codex',at:at(2),
    summary:'git push origin agent/token-refresh',options:[{key:'3',label:'Từ chối'},{key:'2',label:'Luôn cho phép'},{key:'1',label:'Cho phép 1 lần'}]}]
  const listeners=new Set<(m:ServerWsMessage)=>void>()
  const emit=(m:ServerWsMessage)=>listeners.forEach(fn=>fn(m))
  Object.assign(live,{
    state:'open',connect(){},
    on(fn:(m:ServerWsMessage)=>void){listeners.add(fn);return ()=>listeners.delete(fn)},
    send(m:ClientWsMessage){
      if(m.type==='input')emit({type:'output',ptyId:m.ptyId,data:m.data==='\r'?'\r\n> ':m.data})
      if(m.type==='subscribe')setTimeout(()=>emit({type:'output',ptyId:m.ptyId,data:'Home PC · Terminal mô phỏng\r\n> '}),60)
    }
  })
  function change(id:string,patch:Partial<SessionSummary>){
    sessions=sessions.map(s=>s.ptyId===id?{...s,...patch,updatedAt:at()}:s)
    const session=sessions.find(s=>s.ptyId===id)
    if(session)emit({type:'session',session})
    ptys=ptys.map(p=>p.ptyId===id?{...p,status:patch.status??p.status,accountId:patch.accountId??p.accountId}:p)
  }
  const ok=async()=>({ok:true as const})
  const mock:typeof api={
    check:ok,authStatus:async()=>({mfaEnabled:false,verified:true}),
    mfaLogin:async()=>({session:'dev',expiresAt:at()}),mfaEnable:async()=>({session:'dev',expiresAt:at()}),
    mfaSetup:async()=>({secret:'DEVSECRETDEVSECRET',uri:'otpauth://totp/dev',qrSvg:'<svg xmlns="http://www.w3.org/2000/svg"/>'}),
    mfaDisable:ok,devices:async()=>[],revokeDevice:ok,logout:ok,
    health:async()=>({ok:true,version:'dev'}),
    overview:async()=>({host:{name:'Home PC',version:'dev',online:true},running:ptys.filter(p=>p.status==='running').length,
      needsYou:approvals.length+ptys.filter(p=>p.status==='waiting').length,doneToday:9,agents,lowQuota:accounts.filter(a=>a.quotaExhausted)}),
    agents:async()=>agents,projects:async()=>[...projects],accounts:async()=>accounts,approvals:async()=>approvals,ptys:async()=>ptys,
    addProject:async path=>{
      const name=path.split('\\').filter(Boolean).at(-1)!
      const p=projects.find(p=>p.path===path)??{id:path,path,name,allowed:true,sessionCount:0,runningCount:0}
      if(!projects.includes(p))projects.push(p)
      return p
    },
    removeProject:async id=>{const i=projects.findIndex(p=>p.id===id);if(i>=0)projects.splice(i,1);return ok()},
    browse:async path=>{
      if(!path)return [{name:'D:\\',type:'drive',path:'D:\\'}]
      const names=path==='D:\\'?['Projects','Remote']:path==='D:\\Projects'?[...projects.map(p=>p.name),'experiments']:[]
      return [...new Set(names)].map(name=>({name,type:'dir',path:path.replace(/\\$/,'')+'\\'+name,allowed:projects.some(p=>p.name===name)}))
    },
    tree:async(_id,path='')=>(path?['auth.ts','refresh.ts']:['src','tests','README.md','package.json']).map((name):FolderEntry=>({
      name,path:path?path+'/'+name:name,type:name.includes('.')?'file':'dir',gitStatus:name==='auth.ts'?'M':null
    })),
    file:async(_id,path)=>({path,content:path.endsWith('.md')?'# API Server\n\nHướng dẫn chạy dự án.':'export function refresh() {\n  return true\n}',language:'typescript',truncated:false,gitDiff:'- return false\n+ return true'}),
    sessions:async f=>sessions.filter(s=>!f?.project||s.projectPath===f.project||projects.some(p=>p.id===f.project&&p.path===s.projectPath)),
    session:async id=>{
      const s=sessions.find(s=>s.id===id)
      if(!s)throw new ApiError(404,'missing')
      return {...s,messages:[...history.get(id)??[]],hasMore:false}
    },
    createAccount:async(agent,profile)=>{
      const a={...account(agent,profile,agent+' · '+profile,0,accounts.length+1),loggedIn:false}
      accounts=[...accounts,a];emit({type:'account',account:a});return a
    },
    updateAccount:async(id,patch)=>{
      accounts=accounts.map(a=>a.id===id?{...a,...patch}:a)
      const a=accounts.find(a=>a.id===id)!
      emit({type:'account',account:a});return a
    },
    loginAccount:async id=>{
      const a=accounts.find(a=>a.id===id)!
      return mock.startPty({agent:a.agent,accountId:id,projectPath:projects[0].path})
    },
    startPty:async r=>{
      const nativeId=r.resumeNativeId??String(Date.now())
      const id=r.agent+':'+nativeId
      const p:PtyInfo={ptyId:'pty-'+Date.now(),projectPath:r.projectPath,accountId:r.accountId,agent:r.agent,pid:0,cols:100,rows:30,status:'running',startedAt:at()}
      ptys=[p,...ptys]
      emit({type:'pty',pty:p})
      setTimeout(()=>{
        if(!ptys.some(x=>x.ptyId===p.ptyId))return
        const prior=sessions.find(s=>s.id===id)
        const s:SessionSummary={...prior,id,nativeId,title:prior?.title??r.prompt??'Phiên mới',agent:p.agent,projectPath:p.projectPath,
          live:true,status:'running',accountId:p.accountId,startedAt:p.startedAt,updatedAt:at(),ptyId:p.ptyId}
        sessions=[s,...sessions.filter(x=>x.id!==id)]
        if(!history.has(id))history.set(id,[])
        if(r.prompt)history.get(id)!.push({role:'user',id:String(Date.now()),text:r.prompt})
        ptys=ptys.map(x=>x===p?{...x,sessionId:id}:x)
        emit({type:'session',session:s})
      },1250)
      return p
    },
    ptyMessage:async(id,text)=>{
      const session=ptys.find(p=>p.ptyId===id)?.sessionId
      if(session)history.get(session)?.push({id:String(Date.now()),role:'user',text})
      change(id,{status:'running'});return ok()
    },
    switchAccount:async(id,accountId)=>{change(id,{accountId});return ptys.find(p=>p.ptyId===id)!},
    ptyStop:async id=>{
      change(id,{live:false,status:'done'})
      ptys=ptys.filter(p=>p.ptyId!==id)
      approvals=approvals.filter(a=>a.ptyId!==id)
      emit({type:'pty-exit',ptyId:id,code:0});return ok()
    },
    resolveApproval:async(id,key)=>{
      const a=approvals.find(a=>a.id===id)
      approvals=approvals.filter(a=>a.id!==id)
      emit({type:'approval-resolved',id})
      if(a)change(a.ptyId,{status:key==='3'?'waiting':'running'})
      return ok()
    },
    ptyInput:ok,ptyResize:ok,ptyInterrupt:ok,
  }
  Object.assign(api,mock)
}
