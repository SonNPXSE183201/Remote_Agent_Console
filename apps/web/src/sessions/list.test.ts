import type { SessionStatus, SessionSummary } from '@rac/shared'
import { expect, it } from 'vitest'
import { filterSessions } from './filter'

function row(status:SessionStatus,path='D:\\Projects\\API'):SessionSummary {
  return {id:status,status,title:'Đổi authentication',agent:'codex',nativeId:status,projectPath:path,live:true,updatedAt:'2026-01-03'}
}
const rows=[row('approval'),row('running'),row('waiting','D:/Projects/Other'),row('quota')]
it('combines project, status and case-insensitive search',()=>{
  expect(filterSessions(rows,'needs',' AUTH ','d:/projects/api/')).toEqual([rows[0]])
  expect(filterSessions(rows,'running','codex')).toEqual([rows[1]])
  expect(filterSessions(rows,'all','other')).toEqual([rows[2]])
})
it('includes both approval and waiting across all projects',()=>{
  expect(filterSessions(rows,'needs','')).toEqual([rows[0],rows[2]])
  expect(filterSessions(rows,'all','')).toEqual(rows)
})
it('matches child folders without including similarly named projects',()=>{
  const child=row('waiting','d:/projects/api/src')
  const sibling=row('waiting','D:/Projects/API-old')
  expect(filterSessions([child,sibling],'all','','D:/Projects/API')).toEqual([child])
})
