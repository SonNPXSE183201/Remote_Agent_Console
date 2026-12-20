import type { ApprovalRequest } from '@rac/shared'
import { api } from '../api/client'
import { useAction } from '../state/api'
import { useApp } from '../state/store'
import { agentNames, Button, Icon } from '../ui'

export function Approval({request}:{request:ApprovalRequest}) {
  const {offline,update}=useApp()
  const {pending,run,error}=useAction()
  return <article className="approval">
    <h3 className="row"><Icon name="shield" size={20}/>{agentNames[request.agent]} muốn chạy lệnh</h3>
    <pre>{request.summary}</pre>
    {error&&<p className="red" role="alert">{error}</p>}
    <div className="actions">
      {request.options.map(o=><Button key={o.key} disabled={offline||pending}
        variant={/^(cho phép (1|một) lần|allow once|yes|cho phép)$/i.test(o.label)?'filled':'gray'}
        onClick={()=>run(async()=>{
          await api.resolveApproval(request.id,o.key)
          update({type:'approval-resolved',id:request.id})
        })}>{o.label}</Button>)}
    </div>
  </article>
}
