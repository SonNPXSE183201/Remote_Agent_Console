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
  // Delivered but not yet in the transcript (busy agent): still shown.
  expect(box.items('p1').map(i=>i.state)).toEqual(['delivered','delivered','delivered'])
  box.settle('p1',[{role:'user',text:'một'},{role:'assistant',text:'hai'}])
  expect(box.items('p1').map(i=>i.text)).toEqual(['hai','ba'])
  box.settle('p1',[{role:'user',text:'một'},{role:'user',text:'hai\n'},{role:'user',text:'ba'}])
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
  box.settle('p2',[{role:'user',text:'a'},{role:'user',text:'b'}])
  expect(box.items('p2')).toEqual([])
})

it('waits for a new copy when the same text was already sent before',async()=>{
  const box=createOutbox(async()=>{},String)
  box.settle('p3',[{role:'user',text:'tiếp tục'}])
  box.enqueue('p3','tiếp tục')
  await tick();await tick()
  box.settle('p3',[{role:'user',text:'tiếp tục'}])
  expect(box.items('p3').map(i=>i.state)).toEqual(['delivered'])
  box.settle('p3',[{role:'user',text:'tiếp tục'},{role:'user',text:'tiếp tục'}])
  expect(box.items('p3')).toEqual([])
})
