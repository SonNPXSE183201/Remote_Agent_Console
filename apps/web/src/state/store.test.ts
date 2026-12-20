import type { ApprovalRequest, PtyInfo, SessionSummary } from '@rac/shared'
import { expect, it } from 'vitest'
import { merge } from './store'

const pty:PtyInfo = {
  ptyId:'pending',projectPath:'D:/Projects/API',agent:'claude',status:'running',
  startedAt:'2026-01-01',pid:0,cols:80,rows:24
}
const session:SessionSummary = {
  agent:pty.agent,id:'claude:1',nativeId:'1',title:'Kiểm tra dự án',status:'running',
  live:true,ptyId:pty.ptyId,updatedAt:pty.startedAt
}
const approval:ApprovalRequest = {
  agent:pty.agent,ptyId:pty.ptyId,id:'request',at:pty.startedAt,options:[],summary:'git status'
}
const initial={sessions:[],accounts:[],projects:[],ptys:[pty],approvals:[approval]}

it('links pending PTYs and replaces repeated session and approval events',()=>{
  const linked=merge(initial,{type:'session',session})
  expect(linked.ptys[0].sessionId).toBe(session.id)
  const updated=merge(linked,{type:'session',session:{...session,status:'approval'}})
  expect(updated.sessions.map(s=>s.status)).toEqual(['approval'])
  const withRequest=merge(updated,{type:'approval',approval:{...approval,sessionId:session.id}})
  expect(withRequest.approvals.map(a=>a.sessionId)).toEqual([session.id])
  expect(merge(withRequest,{type:'approval-resolved',id:approval.id}).approvals).toEqual([])
})

it('clears approvals and live state on exit while keeping history',()=>{
  const stopped=merge({...initial,sessions:[session]},{type:'pty-exit',ptyId:pty.ptyId,code:0})
  expect(stopped.ptys).toEqual([])
  expect(stopped.approvals).toEqual([])
  expect(stopped.sessions[0]).toMatchObject({id:session.id,live:false,status:'done'})
})
