import { expect, it } from 'vitest'
import { shouldSend } from './composer'
import type { SessionDetail } from '@rac/shared'
import { applyChat, watchRequest } from './useDetail'

const enter={key:'Enter',shiftKey:false,keyCode:13,isComposing:false,repeat:false}

it('leaves Enter to Telex/VNI and the browser while composing, on mobile and with Shift',()=>{
  expect(shouldSend(enter,false,false)).toBe(true)
  expect(shouldSend(enter,true,false)).toBe(false)
  expect(shouldSend(enter,false,true)).toBe(false)
  for(const override of [{key:'a'},{keyCode:229},{isComposing:true},{shiftKey:true},{repeat:true}]){
    expect(shouldSend({...enter,...override},false,false)).toBe(false)
  }
})

it('preserves PC history, upserts a completed call once and resumes at the latest cursor',()=>{
  const data:SessionDetail={id:'claude:x',agent:'claude',nativeId:'x',title:'test',updatedAt:'',live:false,
    status:'done',hasMore:true,cursor:105,messages:[
      {id:'o0.0',role:'user',text:'Trước'},
      {id:'o65.0',role:'tool',text:'Read',tool:{name:'Read',status:'pending'}}
    ]}
  expect(watchRequest(data)).toEqual({type:'watch-chat',sessionId:data.id,cursor:105,pendingFrom:65})
  const event={type:'chat',sessionId:data.id,cursor:260,model:'sonnet',messages:[
    {...data.messages[1],tool:{name:'Read',status:'ok'}},{id:'o135.0',role:'assistant',text:'Sau'}
  ]} as const
  const delta={...event,messages:[...event.messages]}
  const next=applyChat(applyChat(data,delta),delta)
  expect(next.messages.map(m=>m.text)).toEqual(['Trước','Read','Sau'])
  expect(watchRequest(next)).toEqual({type:'watch-chat',sessionId:data.id,cursor:260,pendingFrom:undefined})
  expect(next.model).toBe('sonnet')
  expect(applyChat(next,{...delta,cursor:10})).toBe(next)
})
