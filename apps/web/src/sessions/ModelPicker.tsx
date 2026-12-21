import type { AgentKind } from '@rac/shared'
import { sessionModels } from '../api/client'
import { useApi } from '../state/api'
import { Select } from '../ui'

export function ModelPicker({agent,value='',onChange,disabled}:{
  agent:AgentKind; value?:string; onChange:(id:string)=>void; disabled?:boolean
}){
  const mock=import.meta.env.DEV&&localStorage.getItem('rac.mock')==='1'
  const {data}=useApi(()=>mock?Promise.resolve(['test-codex']):sessionModels(agent),agent,agent==='codex')
  const ids=agent==='claude'?['opus','sonnet','haiku']:data??[]
  const options=[{value:'',label:'Mặc định'},...ids.map(id=>({value:id,label:id}))]
  if(value&&!ids.includes(value))options.push({value,label:value})
  return <Select label="Mô hình" value={value} options={options} disabled={disabled||agent==='agy'}
    onChange={id=>{if(id!==value)onChange(id)}}/>
}
