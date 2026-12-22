import { expect, it } from 'vitest'
import { createOutbox } from './outbox'

const tick=()=>new Promise(r=>setTimeout(r,0))

it('accepts new messages while one is in flight and delivers them in order',async()=>{
  const sent:string[]=[]
  const pending:Array<()=>void>=[]
  const box=createOutbox((_id,text)=>new Promise<void>(done=>pending.push(()=>{sent.push(text);done()})),String)
  box.enqueue('p1','một'); box.enqueue('p1','hai'); box.enqueue('p1','ba')
  expect(box.items('p1').map(i=>i.state)).toEqual(['sending','waiting','waiting'])
  while(pending.length){pending.shift()!();await tick()}
  expect(sent).toEqual(['một','hai','ba'])
  expect(box.items('p1')).toEqual([])
})

it('holds later messages behind a failure until retried or dropped',async()=>{
  let fail=true
  const sent:string[]=[]
  const box=createOutbox(async(_id,text)=>{if(fail&&text==='a')throw new Error('offline');sent.push(text)},e=>(e as Error).message)
  box.enqueue('p2','a'); box.enqueue('p2','b')
  await tick();await tick()
  expect(box.items('p2').map(i=>[i.text,i.state,i.error])).toEqual([['a','failed','offline'],['b','waiting',undefined]])
  fail=false
  box.retry('p2',box.items('p2')[0].id)
  for(let i=0;i<4;i++)await tick()
  expect(sent).toEqual(['a','b'])
  expect(box.items('p2')).toEqual([])
})
