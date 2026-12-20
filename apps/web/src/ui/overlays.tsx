import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IconButton } from './controls'

/** Controlled native modal with Escape, backdrop dismissal and focus restoration. */
export type OverlayProps = {open:boolean; title:string; onClose:()=>void; children:ReactNode; className?:string}
function Overlay({open,title,onClose,children,className='',kind,anchor}: OverlayProps & {
  kind:string; anchor?:HTMLElement|null
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useLayoutEffect(()=>{
    const el = ref.current
    if (!open || !el) return
    el.showModal()
    const place=()=>{
      if(!anchor || window.innerWidth<744) return
      const rect=anchor.getBoundingClientRect()
      el.style.setProperty('--left', Math.max(10,Math.min(innerWidth-el.offsetWidth-10,rect.left))+'px')
      el.style.setProperty('--top', Math.max(10,Math.min(innerHeight-el.offsetHeight-10,rect.bottom+6))+'px')
    }
    place()
    window.addEventListener('resize',place)
    return ()=>{window.removeEventListener('resize',place);el.close()}
  },[open,anchor])
  if (!open) return null
  return createPortal(<dialog ref={ref} aria-labelledby={id} className={`ui-overlay ${kind} ${className}`}
    onCancel={e=>{e.preventDefault();onClose()}} onClick={e=>{if(e.target===e.currentTarget)onClose()}}>
    <div><header><h2 id={id}>{title}</h2><IconButton label="Đóng" icon="xmark" onClick={onClose}/></header>
      {children}
    </div>
  </dialog>,document.body)
}
export function Dialog(props:OverlayProps) {return <Overlay {...props} kind="ui-dialog"/>}
export function Sheet(props:OverlayProps) {return <Overlay {...props} kind="ui-sheet"/>}
/** Pass the trigger element as anchor. Becomes a bottom sheet on mobile. */
export function Popover(props:OverlayProps & {anchor?:HTMLElement|null}) {return <Overlay {...props} kind="ui-popover"/>}
