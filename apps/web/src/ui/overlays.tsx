import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button, IconButton } from './controls'
import { Icon } from './Icon'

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
      if(!anchor || (kind==='ui-popover' && window.innerWidth<744)) {
        el.removeAttribute('style')
        return
      }
      const rect=anchor.getBoundingClientRect()
      const viewport=window.visualViewport
      const top=(viewport?.offsetTop??0)+8
      const bottom=top+(viewport?.height??innerHeight)-16
      const below=bottom-rect.bottom-6, above=rect.top-top-6
      const flip=below<Math.min(320,el.scrollHeight)&&above>below
      el.style.setProperty('--trigger-width',rect.width+'px')
      el.style.setProperty('--room',Math.max(44,flip?above:below)+'px')
      el.style.setProperty('--left', Math.max(8,Math.min(innerWidth-el.offsetWidth-8,rect.left))+'px')
      el.style.setProperty('--top', Math.max(top,Math.min(bottom-el.offsetHeight,flip?rect.top-6-el.offsetHeight:rect.bottom+6))+'px')
    }
    place()
    const observer=new ResizeObserver(place)
    if(anchor){observer.observe(anchor);observer.observe(el)}
    window.addEventListener('resize',place)
    window.visualViewport?.addEventListener('resize',place)
    return ()=>{
      window.removeEventListener('resize',place)
      window.visualViewport?.removeEventListener('resize',place)
      observer.disconnect()
      el.close()
      anchor?.focus({preventScroll:true})
    }
  },[open,anchor,kind])
  if (!open) return null
  return createPortal(<dialog ref={ref} aria-labelledby={id} className={`ui-overlay ${kind} ${className}`}
    onCancel={e=>{e.preventDefault();e.stopPropagation();onClose()}} onClick={e=>{if(e.target===e.currentTarget)onClose()}}>
    <div><header hidden={kind==='ui-menu'}><h2 id={id}>{title}</h2><IconButton label="Đóng" icon="xmark" onClick={onClose}/></header>
      {children}
    </div>
  </dialog>,document.body)
}
export function Dialog(props:OverlayProps) {return <Overlay {...props} kind="ui-dialog"/>}
export function Sheet(props:OverlayProps) {return <Overlay {...props} kind="ui-sheet"/>}
/** Pass the trigger element as anchor. Becomes a bottom sheet on mobile. */
export function Popover(props:OverlayProps & {anchor?:HTMLElement|null}) {return <Overlay {...props} kind="ui-popover"/>}

/** Anchored single choice menu, including inside another modal dialog. */
export function Select<T extends string>({label,value,options,onChange,disabled,className=''}:{
  label:string; value:T; options:readonly {value:T;label:string}[]
  onChange:(value:T)=>void; disabled?:boolean; className?:string
}) {
  const [anchor,setAnchor]=useState<HTMLButtonElement|null>(null)
  const selected=options.find(o=>o.value===value)?.label??label
  const list=useRef<HTMLDivElement>(null)
  const close=()=>setAnchor(null)
  useLayoutEffect(()=>{
    if(!anchor)return
    const active=list.current?.querySelector<HTMLButtonElement>('[aria-selected=true]')??list.current?.querySelector('button')
    active?.focus()
  },[anchor])
  return <>
    <Button className={'ui-select '+className} disabled={disabled||!options.length} variant="gray"
      aria-label={label+' · '+selected} aria-expanded={!!anchor} aria-haspopup="dialog"
      onClick={e=>setAnchor(e.currentTarget)} onKeyDown={e=>{
        if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setAnchor(e.currentTarget)}
      }}>
      <span className="truncate">{selected}</span><Icon name="chevron-down" size={14}/>
    </Button>
    <Overlay kind="ui-menu" open={!!anchor} anchor={anchor} title={label} onClose={close}>
      <div role="listbox" aria-label={label} ref={list} onKeyDown={e=>{
        const items=Array.from(e.currentTarget.querySelectorAll('button'))
        const index=items.indexOf(e.target as HTMLButtonElement)
        const next=e.key==='ArrowDown'?index+1:e.key==='ArrowUp'?index-1:e.key==='Home'?0:e.key==='End'?items.length-1:null
        if(next===null)return
        e.preventDefault()
        items[(next+items.length)%items.length]?.focus()
      }}>
        {options.map(o=><button type="button" key={o.value} role="option" aria-selected={o.value===value}
          onClick={()=>{onChange(o.value);close()}}>{o.label}{o.value===value&&<Icon name="checkmark"/>}</button>)}
      </div>
    </Overlay>
  </>
}
