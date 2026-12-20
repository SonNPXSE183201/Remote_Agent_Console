import { Link } from 'react-router-dom'
import type { SessionSummary } from '@rac/shared'
import { folderName, sessionUrl, useApp } from '../state/store'
import { AgentAvatar, agentNames, StatusPill } from '../ui'

import { elapsed } from './filter'

export function SessionRow({session:s,active}:{session:SessionSummary;active?:boolean}) {
  const {accounts}=useApp()
  const a=accounts.find(a=>a.id===s.accountId)
  return <Link className="session-row" to={sessionUrl(s.id)} aria-current={active?'page':undefined}>
    <AgentAvatar agent={s.agent}/><div className="grow">
      <div className="row"><span className="truncate grow">{s.title||'Phiên chưa đặt tên'}</span><time dateTime={s.updatedAt}>{elapsed(s.updatedAt,true)}</time></div>
      <small className="truncate">{folderName(s.projectPath)} · {a?.label??agentNames[s.agent]}</small>
      <StatusPill status={s.status}/>
    </div>
  </Link>
}
