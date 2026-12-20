import type { SessionSummary } from '@rac/shared'
import { inProject } from '../state/store'

export type Filter='all'|'running'|'needs'
export function filterSessions(items:SessionSummary[],filter:Filter,query:string,projectPath?:string) {
  const q=query.trim().toLowerCase()
  return items.filter(s=>
    (!projectPath||inProject(s.projectPath,projectPath)) &&
    (filter==='all'||(filter==='needs'?['waiting','approval'].includes(s.status):s.status==='running')) &&
    [s.title,s.agent,s.projectPath,s.branch,s.accountId].some(x=>x?.toLowerCase().includes(q)))
}

export function elapsed(at:string,short=false) {
  const min=Math.max(0,Math.floor((Date.now()-Date.parse(at))/60000))
  if(min<1)return 'Vừa xong'
  const [n,unit]=min<60?[min,short?'m':' phút']:min<1440?[Math.floor(min/60),short?'h':' giờ']:[Math.floor(min/1440),short?'d':' ngày']
  return n+unit+(short?'':' trước')
}
