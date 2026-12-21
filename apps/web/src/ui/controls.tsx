import type { ButtonHTMLAttributes, ReactNode } from 'react'
import type { AgentKind, SessionStatus } from '@rac/shared'
import { agentNames } from './agents'
import { Icon, type IconName } from './Icon'

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  size?: 'sm' | 'md' | 'lg'
  variant?: 'filled' | 'tinted' | 'plain' | 'gray' | 'danger'
  icon?: IconName
}

/** Native button attributes. Defaults to type=button, filled, md. */
export function Button({size='md', variant='filled', icon, className='', children, ...props}: ButtonProps) {
  return <button type="button" className={`ui-btn ${size} ${variant} ${className}`} {...props}>
    {icon && <Icon name={icon} size={16}/>}{children}
  </button>
}

export function IconButton({label, icon, ...props}: ButtonProps & {label: string; icon: IconName}) {
  return <Button variant="plain" size="sm" title={label} aria-label={label} {...props}
    className={'ui-icon-btn '+(props.className ?? '')}><Icon name={icon} size={props.size==='lg'?22:18}/></Button>
}

export function AgentAvatar({agent, size=28}: {agent: AgentKind; size?: number}) {
  return <span className="ui-avatar" aria-label={agentNames[agent]} role="img"
    style={{width:size,height:size, background:`var(--agent-${agent})`, fontSize:size < 24 ? 11 : size < 32 ? 12 : 17}}>
    {{claude:'Cl',codex:'Cx',agy:'Ag'}[agent]}
  </span>
}

export function AgentBadge({agent}: {agent: AgentKind}) {
  return <span className="ui-pill" style={{color:`var(--agent-${agent})`,background:`var(--agent-${agent}-tint)`}}>
    <span className="dot"/>{agentNames[agent]}
  </span>
}

const statuses: Record<SessionStatus,[string, IconName, string]> = {
  running:['Đang chạy','bolt','accent'], approval:['Cần duyệt','clock','warning'],
  waiting:['Chờ bạn','pause','neutral'], done:['Xong','checkmark','success'],
  quota:['Hết hạn mức','clock','danger'], error:['Lỗi','xmark','danger'], idle:['Rảnh','pause','neutral'],
}
export function StatusPill({status}: {status: SessionStatus}) {
  const [label,icon,tone] = statuses[status]
  return <span className={'ui-pill tone-'+tone}><Icon name={icon} size={14}/>{label}</span>
}

/** Controlled search. onChange receives the string, including on clear. */
export function SearchField({value,onChange,placeholder='Tìm kiếm',autoFocus}: {
  value:string; onChange:(value:string)=>void; placeholder?:string; autoFocus?:boolean
}) {
  return <label className="ui-search"><Icon name="search"/>
    <input autoFocus={autoFocus} type="search" aria-label={placeholder} placeholder={placeholder}
      value={value} onChange={e=>onChange(e.target.value)}/>
  </label>
}

/** Store a stable option value independently of its translated label. */
export function SegmentedControl<T extends string>({options,value,onChange,label}: {
  options: readonly {value:T;label:ReactNode}[]; value:T; onChange:(v:T)=>void; label:string
}) {
  return <div className="ui-segments" role="group" aria-label={label} onKeyDown={event=>{
    const buttons=Array.from(event.currentTarget.querySelectorAll('button'))
    const index=buttons.indexOf(event.target as HTMLButtonElement)
    const next=event.key==='ArrowRight'?index+1:event.key==='ArrowLeft'?index-1:
      event.key==='Home'?0:event.key==='End'?buttons.length-1:null
    if(next===null||index<0)return
    event.preventDefault()
    const button=buttons[(next+buttons.length)%buttons.length]
    button.focus()
    button.click()
  }}>
    {options.map(o=><button type="button" key={o.value} aria-pressed={value===o.value} onClick={()=>onChange(o.value)}>{o.label}</button>)}
  </div>
}

export function Toggle({checked,onChange,label}: {checked:boolean;onChange:(checked:boolean)=>void;label:string}) {
  return <button type="button" role="switch" className="ui-toggle" aria-checked={checked} aria-label={label}
    onClick={()=>onChange(!checked)}><span/></button>
}
