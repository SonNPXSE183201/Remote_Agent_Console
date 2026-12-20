import { useEffect, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

export function Skeleton({rows=4}: {rows?:number}) {
  return <div className="ui-loading" role="status" aria-label="Đang tải">
    {Array.from({length:rows},(_,i)=><div key={i}><i/><span><i/><i/><i/></span></div>)}
  </div>
}

export function EmptyState({icon='tray',title,description,action}: {
  title:string; description?:ReactNode; action?:ReactNode; icon?:IconName
}) {
  return <div className="ui-empty"><span><Icon name={icon} size={24}/></span>
    <h3>{title}</h3>{description && <p>{description}</p>}{action}</div>
}

export function Banner({tone='accent',icon,children,action}: {
  tone?:'accent'|'success'|'warning'|'danger'; icon?:IconName; children:ReactNode; action?:ReactNode
}) {
  return <div className={'ui-banner tone-'+tone} role={tone==='danger'?'alert':'status'}>
    {icon && <Icon name={icon} size={22}/>}<div>{children}</div>{action}
  </div>
}

/** Mount with a new key for each message. */
export function Toast({children,onClose}: {children:ReactNode; onClose:()=>void}) {
  useEffect(()=>{const timer=setTimeout(onClose,4000);return ()=>clearTimeout(timer)},[onClose])
  return <div role="status" className="ui-toast">{children}<button aria-label="Đóng" onClick={onClose}><Icon name="xmark"/></button></div>
}
